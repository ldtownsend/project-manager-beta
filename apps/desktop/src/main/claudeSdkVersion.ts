import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The Claude Code version the installed Agent SDK was built against (its package.json `claudeCodeVersion`). */
export function sdkClaudeCodeVersion(): string {
  // The SDK's exports don't include its package.json, so find it beside the entry point.
  const entry = require.resolve('@anthropic-ai/claude-agent-sdk')
  const pkg = JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8')) as { claudeCodeVersion?: string }
  return pkg.claudeCodeVersion ?? '0.0.0'
}
