export const choices = { supported: 'Ja', rejected: 'Nein', undecided: 'Unklar' }
export const keyFor = c => c.id + '/' + c.version

export function exportData(catalog, reviews) {
  const entries = []
  for (const c of catalog) {
    const review = reviews[keyFor(c)]
    if (review) entries.push({
      id: c.id, version: c.version, target: c.target, source: c.source,
      expected: c.expected, actual: c.decision.verdict, rule: c.decision.rule, ...review,
    })
  }
  return { format: 'recognizer-feedback/v1', entries }
}

// Import adds missing reviews only. Never overwrite local work or silently
// transfer a vote to a modified snippet or a different classifier result.
export function mergeData(catalog, local, data) {
  if (data?.format !== 'recognizer-feedback/v1' || !Array.isArray(data.entries)) {
    throw Error('Kein gültiger Recognizer-Export.')
  }
  const merged = { ...local }
  const known = new Set(catalog.map(keyFor))
  let added = 0
  for (const entry of data.entries) {
    if (!entry || typeof entry.id !== 'string' || typeof entry.version !== 'string' ||
      typeof entry.note !== 'string' || typeof entry.updated !== 'string' ||
      (entry.vote !== null && !Object.hasOwn(choices, entry.vote)) ||
      (entry.vote !== null && typeof entry.vote !== 'string')) throw Error('Ungültiger Eintrag.')
    const key = keyFor(entry)
    if (!known.has(key) || merged[key]) continue
    const { vote, note, updated } = entry
    merged[key] = { vote, note, updated }
    added++
  }
  return { merged, added, skipped: data.entries.length - added }
}
