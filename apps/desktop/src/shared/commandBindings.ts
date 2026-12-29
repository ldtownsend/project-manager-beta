/**
 * The shape check main gives stored keyboard shortcuts (Work Item 163): a map
 * of command id to accelerator string or null. Anything else (an array, a
 * number, an empty string) is dropped, so a damaged state file can't leave
 * every window without its shortcuts. Whether an id names a command, and
 * whether a binding is the default, is the renderer's registry's business.
 */
export function storedCommandBindings(value: unknown): Record<string, string | null> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const bindings: Record<string, string | null> = {}
  for (const [id, binding] of Object.entries(value as Record<string, unknown>)) {
    if (binding === null || (typeof binding === 'string' && binding.length > 0)) bindings[id] = binding
  }
  return bindings
}
