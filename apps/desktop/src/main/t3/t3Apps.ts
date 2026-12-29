import { ageInMs, listing, powershell, WINDOWS_AGE } from './processes'

/** A running T3 desktop app (its main process) and how long it has run. */
export interface T3App {
  pid: number
  ageMs: number
}

/**
 * The T3 apps running now. The app's `t3 serve` has to know when one launches:
 * it can't start its own server while another holds the T3 home, and quits
 * after about 10 s, so no record of its own ever appears to go by.
 */
export async function listT3Apps(): Promise<T3App[]> {
  // A listing that fails reads as no T3 app: the next one is moments away.
  return parseProcessList(process.platform === 'win32' ? await powershell(WINDOWS_LISTING) : await listing('ps', ['-axww', '-o', 'pid=,etime=,command=']))
}

/** The same columns as `ps`: PID, `[days-]hh:mm:ss` and the command line, whose program Windows may have quoted. */
const WINDOWS_LISTING = `Get-CimInstance Win32_Process -Filter "Name LIKE 'T3 Code%'" | ForEach-Object {
  '{0} {1} {2}' -f $_.ProcessId, ${WINDOWS_AGE}, $_.CommandLine
}`

const PROGRAM = /^"?(?:\/.*\/T3 Code[^/]*\.app\/Contents\/MacOS\/T3 Code|[a-z]:\\.*\\T3 Code[^\\]*\.exe)/i
/** The app's helpers, and its program run as Node: its own server, and the `t3` command (ours included). */
const NOT_THE_APP = /\/Contents\/Frameworks\/|\s--type=|[\\/]app\.asar[\\/]/

export function parseProcessList(output: string): T3App[] {
  const apps: T3App[] = []
  for (const line of output.split('\n')) {
    const [, pid, elapsed, command] = /^\s*(\d+)\s+([\d:-]+)\s+(.*)$/.exec(line) ?? []
    if (!elapsed || !command || !PROGRAM.test(command) || NOT_THE_APP.test(command)) continue
    apps.push({ pid: Number(pid), ageMs: ageInMs(elapsed) })
  }
  return apps
}
