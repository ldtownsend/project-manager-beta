// Writes an Azure DevOps Work Item's long fields as Markdown, which `az boards
// work-item create/update` can't (it sends them as HTML): one JSON Patch request
// through `az rest`. For agents. Two commands run it: the app plugin's, for any
// Workspace (adoWorkItemCli.ts), and this repo's scripts/ado-work-item.mjs.
// Each says where the organization, project and area path come from. Plain
// JavaScript, so the repo's script needs no build.
//
//   create --type <type> --title <title> [--parent <id>]
//          [--description-file <file>] [--ac-file <file>] [--repro-file <file>]
//          [--field-file <ref>=<file>]...
//   update --id <id> [--title <title>] [--parent <id>]
//          [--description-file <file> | --append-description-file <file>]
//          [--ac-file <file>] [--repro-file <file>] [--field-file <ref>=<file>]...
//
// Each file replaces its field; `--append-description-file` adds to the Description.
// `--field-file` writes any long field by its reference name, such as a Custom
// field (`Custom.Notes=notes.md`), and can be given more than once.

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, posix, resolve, win32 } from 'node:path'
import { parseArgs } from 'node:util'
import { decodeAdoMarkdown } from '../shared/adoMarkdown.mjs'
import { adoOrgProblem, adoOrgUrl } from '../shared/adoOrg.mjs'

/** Azure DevOps's application ID in Microsoft Entra: what a token for it is asked for. */
const ADO_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798'

const DESCRIPTION = 'System.Description'
const FILE_FIELDS = {
  'description-file': DESCRIPTION,
  'ac-file': 'Microsoft.VSTS.Common.AcceptanceCriteria',
  'repro-file': 'Microsoft.VSTS.TCM.ReproSteps',
}

const usageOf = (name, extra) => `Usage:
  node ${name} create --type <type> --title <title> [--parent <id>] [--description-file <file>] [--ac-file <file>] [--repro-file <file>] [--field-file <ref>=<file>]...
  node ${name} update --id <id> [--title <title>] [--parent <id>] [--description-file <file> | --append-description-file <file>] [--ac-file <file>] [--repro-file <file>] [--field-file <ref>=<file>]...
Each file is written as Markdown. --field-file writes the field with that reference name, such as Custom.Notes=notes.md, and can be repeated.
${extra}`.trimEnd()

const text = { type: 'string' }
const SHARED = {
  org: text, project: text, title: text, parent: text, 'description-file': text, 'ac-file': text, 'repro-file': text,
  'field-file': { type: 'string', multiple: true },
}

/** A field's reference name, such as `Custom.Notes` or `Microsoft.VSTS.Common.AcceptanceCriteria`: parts joined by dots. */
const REFERENCE_NAME = /^[A-Za-z_][\w-]*(\.[A-Za-z_][\w-]*)+$/

/** A `--field-file <ref>=<file>` value as its field and file, split at the first `=`. */
function fieldFile(value, usage) {
  const at = value.indexOf('=')
  const [ref, file] = at < 0 ? [value, ''] : [value.slice(0, at), value.slice(at + 1)]
  if (!REFERENCE_NAME.test(ref) || !file) {
    throw new Error(`--field-file takes a field's reference name and a file, such as Custom.Notes=notes.md, not ${JSON.stringify(value)}.\n${usage}`)
  }
  return { ref, file }
}
const OPTIONS = {
  create: { ...SHARED, type: text, area: text },
  update: { ...SHARED, id: text, 'append-description-file': text },
}

/**
 * How to start the `az` at `azPath` without a shell, as apps/desktop/src/main/azRunner.ts
 * does. On Windows it is `az.cmd`, which only cmd.exe runs, and cmd.exe rewrites
 * quotes, `%` and `&`: so run the Python the script runs.
 */
export function azCommand(azPath, args, platform = process.platform, has = existsSync) {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(azPath)) return { file: azPath, args }
  const paths = azPath.includes('\\') ? win32 : posix
  const folder = paths.dirname(azPath)
  // The installer keeps Python one level up from `wbin\az.cmd`; a pip install, beside `Scripts\az.bat`.
  const python = [paths.join(folder, '..', 'python.exe'), paths.join(folder, 'python.exe')].find((file) => has(file))
  if (!python) throw new Error(`Found ${azPath}, but not the Python it runs. Reinstall the Azure CLI: winget install Microsoft.AzureCLI`)
  return { file: python, args: ['-X', 'utf8', '-IBm', 'azure.cli', ...args] }
}

function findAz() {
  const names = process.platform === 'win32' ? ['az.exe', 'az.cmd', 'az.bat'] : ['az']
  for (const folder of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const found = names.map((name) => join(folder, name)).find((file) => existsSync(file))
    if (found) return found
  }
  throw new Error('az was not found on PATH. Install the Azure CLI.')
}

/** Runs the installed `az <args>`, answering what it printed and how it ended. */
function runAz(args) {
  const command = azCommand(findAz(), args)
  return new Promise((done, failed) => {
    const child = spawn(command.file, command.args, {
      env: { ...process.env, AZURE_CORE_NO_COLOR: 'true' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 90_000,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
    child.on('error', failed)
    child.on('close', (exitCode) => done({ exitCode, stdout, stderr }))
  })
}

/** One request to Azure DevOps through `az rest`; a body goes in a file, out of reach of any quoting. */
async function send({ az, tempDir }, method, url, body) {
  const folder = body ? mkdtempSync(join(tempDir, 'pm-ado-')) : null
  try {
    const file = folder && join(folder, 'body.json')
    if (file) writeFileSync(file, JSON.stringify(body))
    const { exitCode, stdout, stderr } = await az([
      ...['rest', '--method', method, '--url', url, '--resource', ADO_RESOURCE],
      // The first is what a personal organization needs to accept the token; the second turns a sign-in page into a 401.
      ...['--headers', 'X-VSS-ForceMsaPassThrough=true', 'X-TFS-FedAuthRedirect=Suppress'],
      ...(file ? ['Content-Type=application/json-patch+json', '--body', `@${file}`] : []),
      ...['--output', 'json', '--only-show-errors'],
    ])
    if (exitCode !== 0) throw new Error(stderr.trim() || `az ended with ${exitCode ?? 'no exit code: it took too long'}`)
    try {
      return JSON.parse(stdout)
    } catch {
      throw new Error(`Azure DevOps answered with something other than JSON. Check \`az login\`.\n${stdout.slice(0, 500)}`)
    }
  } finally {
    if (folder) rmSync(folder, { recursive: true, force: true })
  }
}

function positiveId(value, flag, usage) {
  if (!/^[1-9]\d*$/.test(value ?? '')) throw new Error(`${flag} needs a Work Item ID.\n${usage}`)
  return Number(value)
}

/** `bytes` as UTF-8, its byte-order mark dropped; null when they aren't UTF-8 text. */
function utf8(bytes) {
  // UTF-16 with no byte-order mark is mostly zero bytes, which are valid UTF-8 and never text.
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function bodyOf(file) {
  const bytes = readFileSync(resolve(file))
  // What `>` writes in Windows PowerShell 5.1; read as UTF-8 it would be stored garbled.
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
    throw new Error(`${file} is UTF-16. Save it as UTF-8 (PowerShell: Set-Content -Encoding utf8).`)
  }
  const read = utf8(bytes)
  if (read === null) throw new Error(`${file} isn’t UTF-8 text. Save it as UTF-8 (PowerShell: Set-Content -Encoding utf8).`)
  if (!read.trim()) throw new Error(`${file} is empty, and would clear the field.`)
  return read
}

const unexpected = (answer) => new Error(`Azure DevOps gave an unexpected answer: ${JSON.stringify(answer).slice(0, 300)}`)

/** Refuses an answer that isn't the Work Item asked for (any, for a new one): a request can exit 0 having done nothing. */
function checked(item, id) {
  if (!Number.isInteger(item?.id) || item.id <= 0 || (id !== null && item.id !== id)) throw unexpected(item)
  return item
}

/**
 * Runs one command, answering the line to print. `scope` says which organization,
 * project and (for a create) area path it is for, from the flags given; `name`
 * and `usage` are the caller's, for the usage text; `flags` are the string flags
 * it takes besides the shared ones. `az` and `tempDir` are replaced in tests.
 */
export async function main(argv, { scope, name, usage: more = '', flags = [], az = runAz, tempDir = tmpdir() }) {
  const usage = usageOf(name, more)
  const [command, ...rest] = argv
  if (command !== 'create' && command !== 'update') throw new Error(usage)
  const extra = Object.fromEntries(flags.map((flag) => [flag, text]))
  const { values } = parseArgs({ args: rest, options: { ...OPTIONS[command], ...extra } })

  const id = command === 'update' ? positiveId(values.id, '--id', usage) : null
  if (command === 'create' && !values.type) throw new Error(`create needs --type.\n${usage}`)
  if (command === 'create' && !values.title) throw new Error(`create needs --title.\n${usage}`)

  const fields = {}
  if (values.title) fields['System.Title'] = values.title
  // Its value comes with the scope, below; named here to keep its place after the title.
  if (command === 'create') fields['System.AreaPath'] = null
  const markdown = []
  for (const [flag, field] of Object.entries(FILE_FIELDS)) {
    if (!values[flag]) continue
    fields[field] = bodyOf(values[flag])
    markdown.push(field)
  }
  const given = (ref) => Object.keys(fields).find((name) => name.toLowerCase() === ref.toLowerCase())
  const fieldFiles = (values['field-file'] ?? []).map((value) => fieldFile(value, usage))
  for (const { ref } of fieldFiles) {
    const twice = given(ref) ?? (values['append-description-file'] && ref.toLowerCase() === DESCRIPTION.toLowerCase() ? DESCRIPTION : undefined)
    if (twice) throw new Error(`${twice} is given twice.`)
    fields[ref] = null
  }
  for (const { ref, file } of fieldFiles) {
    fields[ref] = bodyOf(file)
    markdown.push(ref)
  }
  const parent = values.parent === undefined ? null : positiveId(values.parent, '--parent', usage)
  const appended = values['append-description-file']
  if (appended && markdown.includes(DESCRIPTION)) throw new Error('Give --description-file or --append-description-file, not both.')
  const addition = appended ? bodyOf(appended) : null
  if (command === 'update' && !Object.keys(fields).length && !addition && parent === null) throw new Error(`There is nothing to change.\n${usage}`)

  const { org, project, area } = await scope(command, values)
  if (command === 'create') fields['System.AreaPath'] = area
  const orgUrl = adoOrgUrl(org)
  if (!orgUrl) throw new Error(adoOrgProblem(org))
  const api = `${orgUrl}/${encodeURIComponent(project)}/_apis/wit/workitems`
  const request = { az, tempDir }
  const patch = []
  if (addition) {
    const current = checked(await send(request, 'get', `${api}/${id}?api-version=7.1`), id)
    if (!Number.isInteger(current.rev) || !current.fields) throw unexpected(current)
    const before = (current.fields[DESCRIPTION] ?? '').trimEnd()
    // A field with no format of its own is HTML, and marking it Markdown would convert it.
    if (before && current.multilineFieldsFormat?.[DESCRIPTION]?.toLowerCase() !== 'markdown') {
      throw new Error(`#${id}'s Description is stored as HTML, so nothing was written. Edit it in Azure DevOps, or replace it all with --description-file.`)
    }
    // Azure DevOps stores Markdown encoded, and would encode it again on the way back.
    fields[DESCRIPTION] = before ? `${decodeAdoMarkdown(before)}\n\n${addition}` : addition
    markdown.unshift(DESCRIPTION)
    // Refused if someone changed the Work Item since it was read.
    patch.push({ op: 'test', path: '/rev', value: current.rev })
  }
  patch.push(
    ...Object.entries(fields).map(([name, value]) => ({ op: 'add', path: `/fields/${name}`, value })),
    ...markdown.map((name) => ({ op: 'add', path: `/multilineFieldsFormat/${name}`, value: 'Markdown' })),
  )
  if (parent !== null) {
    patch.push({ op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Hierarchy-Reverse', url: `${orgUrl}/_apis/wit/workItems/${parent}` } })
  }

  const written = checked(
    command === 'create'
      ? await send(request, 'post', `${api}/$${encodeURIComponent(values.type)}?api-version=7.1`, patch)
      : await send(request, 'patch', `${api}/${id}?api-version=7.1`, patch),
    id,
  )
  return `${command === 'create' ? 'Created' : 'Updated'} #${written.id} ${orgUrl}/${encodeURIComponent(project)}/_workitems/edit/${written.id}`
}
