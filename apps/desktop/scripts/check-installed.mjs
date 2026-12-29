// Run before `pnpm dev`: stops when a dependency in package.json isn't
// installed, as after pulling main without `pnpm install`. Vite's dependency
// scan fails on the missing import, so it bundles each dependency the first
// time the window loads it, mid-session; the second copy of React that brings
// blanked the whole window while Claude drew a Canvas (Work Item 128).

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const declared = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
const missing = declared.filter((name) => !existsSync(join(root, 'node_modules', name, 'package.json')))

if (missing.length > 0) {
  console.error(`Not installed: ${missing.join(', ')}.\nRun \`pnpm install\` (or \`pnpm run setup\`) first, then \`pnpm dev\` again.`)
  process.exit(1)
}
