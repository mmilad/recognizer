// Compares role decisions from the TypeScript adapter with decisions built
// from Lira's language-independent IR and facts, on the same catalog cases.
// Usage: npm run compare:lira [-- --cases]
import { buildCatalog } from '../catalog/build.mjs'
import { analyzeWithLira, roles } from '../src/index.ts'

const catalog = buildCatalog()
const rows = Object.fromEntries(roles.map((r) => [r, { role: r, same: 0, opposite: 0, softer: 0, suggestion: 0, tsSuggestion: 0 }]))
let found = 0, identical = 0
const details = []
for (const c of catalog) {
  const { results } = await analyzeWithLira({ from: 'ts', source: c.source })
  const matches = results.filter((r) => r.profile.name === c.target)
  if (matches.length !== 1) { details.push(c.id + ': target not found through Lira'); continue }
  found++
  const lira = matches[0].decisions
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
  if (all) identical++
}
console.log(`Catalog cases: ${catalog.length}. Target found through Lira: ${found}.`)
console.log(`Cases where all ten decisions match the TypeScript adapter: ${identical}/${catalog.length}`)
console.table(Object.values(rows).map((r) => ({ ...r, suggestion: r.suggestion + '/' + found, tsSuggestion: r.tsSuggestion + '/' + found })))
console.log('same = identical verdict; softer = one side undecided; opposite = Yes against No.')
console.log('suggestion and tsSuggestion count Lira and TypeScript verdicts equal to the editorial suggestion, on the same cases.')
if (process.argv.includes('--cases')) for (const d of details) console.log(d)
