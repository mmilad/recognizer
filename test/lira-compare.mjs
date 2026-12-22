// Compares role decisions from the TypeScript adapter with decisions built
// from Lira's language-independent IR and facts, on the same catalog cases.
// Usage: npm run compare:lira [-- --cases] [-- --json]
//
// The Lira profile for a case is the one with the same identity as the
// TypeScript target: the same name at the same source position. A case whose
// target Lira does not produce is missing. A case where the identity does not
// single out one profile is ambiguous. Both are counted separately and never
// replaced by a same-name guess.
import { pathToFileURL } from 'node:url'
import { buildCatalog } from '../catalog/build.mjs'
import { analyzeWithLira, roles } from '../src/index.ts'

const overlaps = (a, b) => a.start < b.end && b.start < a.end

// Returns { profile } for one match, or { reason } for a missing or ambiguous target.
export function matchTarget(target, liraResults) {
  const exact = liraResults.filter((r) => r.profile.id === target.id)
  if (exact.length === 1) return { result: exact[0], by: 'id' }
  if (exact.length > 1) return { reason: 'ambiguous', count: exact.length }
  // Same name, overlapping span: Lira may start a span at a different token.
  const near = liraResults.filter((r) => r.profile.name === target.name && overlaps(r.profile.span, target.span))
  if (near.length === 1) return { result: near[0], by: 'span' }
  if (near.length > 1) return { reason: 'ambiguous', count: near.length }
  return { reason: 'missing', count: 0 }
}

export async function compare(catalog = buildCatalog()) {
  const rows = Object.fromEntries(roles.map((r) => [r, { role: r, same: 0, opposite: 0, softer: 0, suggestion: 0, tsSuggestion: 0 }]))
  const counts = { cases: catalog.length, matched: 0, byId: 0, bySpan: 0, missing: 0, ambiguous: 0, unreadable: 0, identical: 0 }
  const details = []
  for (const c of catalog) {
    let results
    try {
      ;({ results } = await analyzeWithLira({ from: 'ts', source: c.source }))
    } catch (error) {
      counts.unreadable++
      details.push(`${c.id}: Lira could not read the source (${error.message})`)
      continue
    }
    const match = matchTarget(c.profile, results)
    if (!match.result) {
      counts[match.reason]++
      details.push(`${c.id}: target ${c.profile.id} ${match.reason}` + (match.count ? ` (${match.count} candidates)` : ''))
      continue
    }
    counts.matched++
    counts[match.by === 'id' ? 'byId' : 'bySpan']++
    const lira = match.result.decisions
    let all = true
    c.decisions.forEach((d, i) => {
      const l = lira[i].verdict, t = d.verdict, row = rows[d.role]
      if (l === t) row.same++
      else if (l === 'undecided' || t === 'undecided') { row.softer++; all = false }
      else { row.opposite++; all = false }
      if (l === c.proposed[d.role]) row.suggestion++
      if (t === c.proposed[d.role]) row.tsSuggestion++
      if (l !== t) details.push(`${c.id} ${d.role}: TypeScript ${t}, Lira ${l}`)
    })
    if (all) counts.identical++
  }
  return { counts, rows: Object.values(rows), details }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { counts, rows, details } = await compare()
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ counts, rows, details }, null, 2))
  } else {
    console.log(`Catalog cases: ${counts.cases}. Target matched by identity: ${counts.matched} ` +
      `(${counts.byId} by ID, ${counts.bySpan} by name and overlapping span).`)
    console.log(`Missing: ${counts.missing}. Ambiguous: ${counts.ambiguous}. Unreadable by Lira: ${counts.unreadable}.`)
    console.log(`Cases where all ten decisions match the TypeScript adapter: ${counts.identical}/${counts.cases}`)
    console.table(rows.map((r) => ({ ...r, suggestion: r.suggestion + '/' + counts.matched, tsSuggestion: r.tsSuggestion + '/' + counts.matched })))
    console.log('same = identical verdict; softer = one side undecided; opposite = Yes against No.')
    console.log('suggestion and tsSuggestion count Lira and TypeScript verdicts equal to the editorial suggestion, on the same cases.')
    if (process.argv.includes('--cases')) for (const d of details) console.log(d)
  }
}
