// The app plugin's PreToolUse hook on Write, Edit and MultiEdit (#46). Claude Code
// runs it as a process before each of those tool calls, with the call on stdin.
// Work Items live in Azure DevOps or Local SQLite (ADR 0011), never in
// `work-items/*.md` files, so a write to a Work Item file is blocked before it
// happens, with exit code 2 pointing Claude at the right tool (`az boards` or
// `create_work_item`/`update_work_item`). A write through Bash isn't seen here;
// the plugin's skill steers Claude away from that.

import { readWorkItemsSettings } from '../main/repos'
import { resolveRepoWorkItems } from '../shared/workItemsBackend'
import { workItemRepoOf, type CheckedWorkItem } from '../shared/workItems'
import { readStdin, workItemPathOf, workspaceRoot } from './pluginProcess'

/** What Claude Code sends a PreToolUse hook, as far as this hook reads it. */
interface HookInput {
  cwd?: string
  tool_name?: string
  tool_input?: { file_path?: string }
}

type Outcome = { status: 'ignored' } | { status: 'invalid'; report: string }

async function checkBeforeWrite(input: HookInput): Promise<Outcome> {
  const filePath = input.tool_input?.file_path
  if (!filePath) return { status: 'ignored' }
  const root = await workspaceRoot(input.cwd)
  const path = await workItemPathOf(root, filePath)
  if (!path) return { status: 'ignored' }
  const repo = workItemRepoOf(path) ?? ''
  const target = repo || 'The home repo'
  const backend = resolveRepoWorkItems(await readWorkItemsSettings(root), repo)
  const problems =
    backend.backend === 'ado'
      ? [`${target} keeps its Work Items in Azure DevOps, and the app doesn't read Work Item files: use az boards instead.`]
      : [`${target} keeps its Work Items in Local storage, and the app doesn't read Work Item files: use create_work_item or update_work_item instead.`]
  return { status: 'invalid', report: report(path, [{ status: 'invalid', path, repo, problems }]) }
}

type Invalid = Extract<CheckedWorkItem, { status: 'invalid' }>

function report(path: string, broken: Invalid[]): string {
  const lines = [`Blocked writing ${path}: Work Items aren't kept in files.`]
  for (const item of broken.sort((a, b) => Number(b.path === path) - Number(a.path === path))) {
    lines.push(`${item.path}:`, ...item.problems.map((problem) => `  - ${problem}`))
  }
  return lines.join('\n') + '\n'
}

async function main() {
  const input = JSON.parse(await readStdin()) as HookInput
  const outcome = await checkBeforeWrite(input)
  if (outcome.status === 'invalid') {
    process.stderr.write(outcome.report)
    process.exitCode = 2
  }
}

main().catch((error: unknown) => {
  // A broken hook must not block Claude: report it without failing the tool call.
  process.stderr.write(`Work Item check could not run: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
