import { execFile } from 'node:child_process'

/** Runs a system listing command; '' when it fails. */
export function listing(file: string, args: string[]): Promise<string> {
  return new Promise((done) => {
    execFile(file, args, { encoding: 'utf8', timeout: 10_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout) => done(error ? '' : stdout))
  })
}

export const powershell = (script: string) => listing('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script])

/** PowerShell for a process's age as `ps` prints it (`etime`). */
export const WINDOWS_AGE = `((Get-Date) - $_.CreationDate).ToString('d\\-hh\\:mm\\:ss')`

/** `ps`'s elapsed time, `[[days-]hours:]minutes:seconds`, in milliseconds. */
export function ageInMs(elapsed: string): number {
  const [clock = '', days = '0'] = elapsed.split('-').reverse()
  return clock.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000 + Number(days) * 86_400_000
}

/** A running process's parent and when it started (to the second), or null when it isn't there to ask about. */
async function processInfo(pid: number): Promise<{ parent: number; startedAt: number } | null> {
  const output =
    process.platform === 'win32'
      ? await powershell(`Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" | ForEach-Object { '{0} {1}' -f $_.ParentProcessId, ${WINDOWS_AGE} }`)
      : await listing('ps', ['-o', 'ppid=,etime=', '-p', String(pid)])
  const [, parent, elapsed] = /^\s*(\d+)\s+([\d:-]+)\s*$/.exec(output) ?? []
  return parent && elapsed ? { parent: Number(parent), startedAt: Date.now() - ageInMs(elapsed) } : null
}

export const processStartedAt = async (pid: number) => (await processInfo(pid))?.startedAt

/** Whether a process was started by another, directly or through launchers in between; null when the system won't say. */
export async function isStartedBy(pid: number, ancestor: number): Promise<boolean | null> {
  let current = pid
  // Launchers are one or two deep; the bound only guards against a loop of reused PIDs.
  for (let depth = 0; depth < 8; depth++) {
    const info = await processInfo(current)
    if (!info) return depth === 0 ? null : false
    if (info.parent === ancestor) return true
    if (info.parent <= 1) return false
    current = info.parent
  }
  return false
}
