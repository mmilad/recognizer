export const choices = { supported: 'Yes', rejected: 'No', undecided: 'Unsure' }
export const keyFor = (c) => c.id + '/' + c.version

export function savedVotes(saved) {
  return { ...saved?.votes, ...(saved?.vote ? { formatter: saved.vote } : {}) }
}

export function complete(c, saved) {
  const votes = savedVotes(saved)
  return c.decisions.every((d) => Object.hasOwn(votes, d.role))
}

export function answers(c, saved) {
  return { ...c.proposed, ...savedVotes(saved) }
}

// A draft never enters the review store until the reviewer chooses a role or confirms.
export function record(c, saved, role, value, note) {
  const votes = savedVotes(saved)
  if (role) votes[role] = value
  else Object.assign(votes, answers(c, saved))
  return { votes, vote: votes.formatter ?? null, note, updated: new Date().toISOString() }
}

export function exportData(catalog, reviews) {
  const entries = []
  for (const c of catalog) {
    const review = reviews[keyFor(c)]
    if (review)
      entries.push({
        id: c.id,
        version: c.version,
        target: c.target,
        source: c.source,
        expected: c.expected,
        actual: c.decision.verdict,
        rule: c.decision.rule,
        results: Object.fromEntries(c.decisions.map((d) => [d.role, { rule: d.rule, verdict: d.verdict }])),
        ...review,
      })
  }
  return { format: 'recognizer-feedback/v2', entries }
}

function valid(value) {
  return typeof value === 'string' && Object.hasOwn(choices, value)
}

export function mergeData(catalog, local, data) {
  const legacy = data?.format === 'recognizer-feedback/v1'
  if ((!legacy && data?.format !== 'recognizer-feedback/v2') || !Array.isArray(data.entries)) {
    throw Error('Invalid Recognizer export.')
  }
  const merged = { ...local }
  const known = new Map(catalog.map((c) => [keyFor(c), c]))
  let added = 0
  for (const entry of data.entries) {
    if (
      !entry ||
      typeof entry.id !== 'string' ||
      typeof entry.version !== 'string' ||
      typeof entry.note !== 'string' ||
      typeof entry.updated !== 'string' ||
      (entry.vote !== null && !valid(entry.vote))
    )
      throw Error('Invalid review entry.')
    const key = keyFor(entry)
    const c = known.get(key)
    if (!c) continue
    const { vote, note, updated } = entry
    const incoming = { vote, note, updated }
    if (!legacy && entry.votes !== undefined) {
      const votes = entry.votes
      if (
        !votes ||
        typeof votes !== 'object' ||
        Array.isArray(votes) ||
        Object.entries(votes).some(([role, v]) => !valid(v) || !c.decisions.some((d) => d.role === role)) ||
        (votes.formatter ?? null) !== vote
      )
        throw Error('Invalid role votes.')
      incoming.votes = votes
    }
    const prior = merged[key]
    if (prior) {
      const votes = { ...savedVotes(incoming), ...savedVotes(prior) }
      if (Object.keys(votes).length === Object.keys(savedVotes(prior)).length) continue
      merged[key] = { ...prior, votes, vote: votes.formatter ?? null }
    } else merged[key] = incoming
    added++
  }
  return { merged, added, skipped: data.entries.length - added }
}

export function reviewFields(c, saved) {
  const suggestion = c.suggestion
  return {
    vote: saved?.vote ?? suggestion?.vote,
    note: saved?.note ?? suggestion?.note ?? '',
    pending: !!suggestion && !saved?.vote,
  }
}
