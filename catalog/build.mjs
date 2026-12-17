import { createHash } from 'node:crypto'
import { analyze, roles } from '../src/index.ts'
import { fixtures } from './fixtures.mjs'
import { reviewVersions } from './review-versions.mjs'
import suggestions from './suggestions.json' with { type: 'json' }
import additions from './roles.json' with { type: 'json' }

// Editorial annotations, never inputs to analyze(). Unlisted roles are proposed No.
const originalLabels = {
  capture: 'factory',
  stored: 'selector',
  numeric: 'calculator',
  unresolved: 'delegator ?transformer',
  predicate: 'predicate',
  mapper: 'mapper transformer',
  selector: 'selector',
  factory: 'factory',
  validator: 'validator',
  tax: 'calculator',
  sort: 'calculator',
  forward: 'delegator',
  reader: 'selector',
  url: 'transformer',
  key: 'transformer',
  identity: 'transformer',
  opaque: '?calculator ?transformer',
  json: 'transformer',
  'unknown-method': 'delegator ?transformer',
}
function labels(text) {
  const values = text.split(' ').filter(Boolean)
  for (const name of values)
    if (!roles.includes(name.replace(/^\?/, ''))) throw Error('Unknown label ' + name)
  return Object.fromEntries(
    roles.map((role) => [
      role,
      values.includes(role) ? 'supported' : values.includes('?' + role) ? 'undecided' : 'rejected',
    ]),
  )
}

export function buildCatalog() {
  return [...fixtures, ...additions].map((c) => {
    const source = c.source.replaceAll('\r\n', '\n').trimEnd()
    const matches = analyze(source).filter((r) => r.profile.name === c.target)
    if (matches.length !== 1) throw Error('Ambiguous or missing target ' + c.id)
    const result = matches[0]
    // Keep the original formatter fingerprint independent of new analysis fields.
    const { behavior, ...profile } = result.profile
    const base = { profile, decision: result.decision }
    const fields =
      c.labels === undefined
        ? [source, c.target, c.expected, c.rationale, base]
        : [source, c.target, c.labels, c.note]
    const hash = createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, 20)
    const version = reviewVersions.get(hash) ?? hash
    const legacy = suggestions.find((s) => s.id === c.id && s.version === version)
    const proposed = labels(c.labels ?? originalLabels[c.id] ?? '')
    if (legacy) {
      proposed.formatter = legacy.vote
      if (legacy.vote === 'supported') proposed.transformer = 'supported'
    }
    const suggestion = legacy ?? { id: c.id, version, vote: proposed.formatter, note: c.note }
    if (!legacy && c.labels === undefined) throw Error('Review the changed fixture ' + c.id)
    return {
      ...c,
      source,
      version,
      ...result,
      proposed,
      suggestion,
      expected: c.expected ?? proposed.formatter,
      rationale: c.rationale ?? c.note,
    }
  })
}
