/** The search box above the Settings tree (Work Item 159). Escape clears it. */
export function SettingsSearchBox({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  return (
    <input
      type="search"
      role="searchbox"
      aria-label="Search settings"
      placeholder="Search settings"
      autoComplete="off"
      spellCheck={false}
      className="border-border bg-background mb-2 w-full rounded border px-2 py-1 outline-none"
      value={query}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && query !== '') {
          event.preventDefault()
          event.stopPropagation()
          onChange('')
        }
      }}
    />
  )
}
