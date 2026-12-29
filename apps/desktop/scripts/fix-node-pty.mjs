// node-pty 1.1.0's npm tarball ships the macOS spawn-helper without its execute
// bit, so every spawn fails with "posix_spawnp failed" (#15). Restore it.
import { chmodSync, existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const prebuilds = join(dirname(createRequire(import.meta.url).resolve('node-pty/package.json')), 'prebuilds')
if (existsSync(prebuilds)) {
  for (const platform of readdirSync(prebuilds).filter((name) => name.startsWith('darwin-'))) {
    const helper = join(prebuilds, platform, 'spawn-helper')
    if (existsSync(helper)) chmodSync(helper, 0o755)
  }
}
