// Types of `adoWorkItem.mjs`.

export interface AzRun {
  exitCode: number | null
  stdout: string
  stderr: string
}

export function azCommand(azPath: string, args: string[], platform?: NodeJS.Platform, has?: (path: string) => boolean): { file: string; args: string[] }

/** Where a command writes: `area` is used by a create only. */
export interface Scope {
  org: string
  project: string
  area?: string
}

export interface Options {
  /** The organization, project and area path the command is for, from the flags given. */
  scope: (command: 'create' | 'update', values: Partial<Record<string, string>>) => Scope | Promise<Scope>
  /** How the usage text names the command, and what it says besides. */
  name: string
  usage?: string
  /** The string flags taken besides the shared ones. */
  flags?: string[]
  az?: (args: string[]) => Promise<AzRun>
  tempDir?: string
}

export function main(argv: string[], options: Options): Promise<string>
