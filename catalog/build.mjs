import { reviewVersions } from './review-versions.mjs'
import { createHash } from 'node:crypto'
import { analyze } from '../src/index.ts'
import { fixtures } from './fixtures.mjs'
import suggestions from './suggestions.json' with { type: 'json' }

export function buildCatalog() {
  return fixtures.map(c => {
    const source = c.source.replaceAll('\r\n', '\n').trimEnd()
    const matches = analyze(source).filter(r => r.profile.name === c.target)
    if (matches.length !== 1) throw Error('Ambiguous or missing target ' + c.id)
    const result = matches[0]
    const hash = createHash('sha256')
      .update(JSON.stringify([source, c.target, c.expected, c.rationale, result]))
      .digest('hex').slice(0, 20)
    const version = reviewVersions.get(hash) ?? hash
    // Attach editorial suggestions only after analysis. Stale versions stay hidden.
    const suggestion = suggestions.find(s => s.id === c.id && s.version === version)
    return { ...c, source, version, ...result, suggestion }
  })
}
