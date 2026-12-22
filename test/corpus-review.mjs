// Runs both adapters on the whole-file corpus in corpus/ and compares each
// role decision with the hand-judged labels in corpus/manifest.json.
// The sources are parsed, never imported or executed.
// Usage: npm run review:corpus [-- --cases] [-- --json]
//
// Coverage is counted per adapter and source language. A judged callable is
// located when exactly one profile has its name and starts on its line,
// missing when none does, ambiguous when several do, and unreadable when the
// adapter rejects the whole file. A located Lira profile is partial when it
// keeps some text opaque, and unread when some of that text could not be read
// to its end. Missing, ambiguous and unreadable callables get no verdicts.
// Verdicts are compared with one reviewer's labels: agreement on this small
// corpus is not accuracy.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { analyze, analyzeWithLira, roles } from '../src/index.ts'

const root = new URL('../corpus/', import.meta.url)
export const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'))

// Same label syntax as the catalog: name = Yes, ?name = Unsure, omitted = No.
export function labels(text) {
  const values = text.split(' ').filter(Boolean)
  for (const v of values) if (!roles.includes(v.replace(/^\?/, ''))) throw Error('Unknown label ' + v)
  return Object.fromEntries(roles.map((role) => [role,
    values.includes(role) ? 'supported' : values.includes('?' + role) ? 'undecided' : 'rejected']))
}

export function readSource(file) {
  return readFileSync(new URL(file, root), 'utf8').replaceAll('\r\n', '\n')
}

// Offset of the first character of a one-based line.
export function lineStart(source, line) {
  let offset = 0
  for (let i = 1; i < line; i++) {
    const next = source.indexOf('\n', offset)
    if (next < 0) return source.length
    offset = next + 1
  }
  return offset
}

// Both adapters name a TypeScript constructor `constructor`. A Python
// constructor is judged as `__init__`; an adapter may report either name.
// The line must still match, so this never picks a different callable.
const aliases = { __init__: ['__init__', 'constructor'] }

// The callable with this name whose span starts on the given line.
export function locate(results, source, c) {
  const start = lineStart(source, c.line), end = lineStart(source, c.line + 1)
  const names = Object.hasOwn(aliases, c.name) ? aliases[c.name] : [c.name]
  const found = results.filter((r) => names.includes(r.profile.name) && r.profile.span.start >= start && r.profile.span.start < end)
  return found.length === 1 ? { result: found[0] } : { reason: found.length ? 'ambiguous' : 'missing' }
}

async function adapters(entry, source) {
  const out = {}
  if (entry.from === 'ts') {
    try { out.typescript = analyze(source) } catch (error) { out.typescript = error }
  }
  try { out.lira = (await analyzeWithLira({ from: entry.from, source })).results } catch (error) { out.lira = error }
  return out
}

function tally() {
  return {
    callables: 0, located: 0, partial: 0, unread: 0, missing: 0, ambiguous: 0, unreadable: 0,
    roles: Object.fromEntries(roles.map((r) => [r, {
      role: r, same: 0, softer: 0, opposite: 0, handYes: 0, ruleYes: 0, bothYes: 0,
    }])),
  }
}

export async function review() {
  const tallies = {}
  const details = []
  const sources = []
  for (const entry of manifest.sources) {
    const source = readSource(entry.file)
    const sha256 = createHash('sha256').update(source).digest('hex')
    sources.push({ file: entry.file, from: entry.from, sha256, origin: entry.origin })
    for (const [adapter, results] of Object.entries(await adapters(entry, source))) {
      const t = (tallies[`${adapter}/${entry.from}`] ??= tally())
      for (const c of entry.callables) {
        t.callables++
        const at = `${adapter} ${entry.file}:${c.line} ${c.name}`
        if (results instanceof Error) {
          t.unreadable++
          details.push(`${at}: unreadable (${results.message})`)
          continue
        }
        const found = locate(results, source, c)
        if (!found.result) {
          t[found.reason]++
          details.push(`${at}: ${found.reason}`)
          continue
        }
        t.located++
        const opaque = found.result.profile.behavior.opaque ?? []
        if (opaque.length) {
          t.partial++
          const unread = opaque.some((o) => o.unread)
          if (unread) t.unread++
          details.push(`${at}: ${unread ? 'unread' : 'partial'} (${opaque.map((o) => o.syntax + (o.unread ? ' unread' : '')).join(', ')})`)
        }
        const judged = labels(c.labels)
        for (const d of found.result.decisions) {
          const row = t.roles[d.role], hand = judged[d.role]
          if (d.verdict === hand) row.same++
          else if (d.verdict === 'undecided' || hand === 'undecided') row.softer++
          else row.opposite++
          if (hand === 'supported') row.handYes++
          if (d.verdict === 'supported') row.ruleYes++
          if (hand === 'supported' && d.verdict === 'supported') row.bothYes++
          if (d.verdict !== hand) details.push(`${at} ${d.role}: hand ${hand}, rule ${d.verdict}`)
        }
      }
    }
  }
  return { sources, tallies, details }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await review()
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2))
  else {
    for (const s of result.sources) console.log(`${s.file}  sha256 ${s.sha256}\n  ${s.origin}`)
    for (const [key, t] of Object.entries(result.tallies)) {
      console.log(`\n${key}: ${t.located}/${t.callables} judged callables located ` +
        `(${t.partial} with opaque text, ${t.unread} of them unread), ` +
        `${t.missing} missing, ${t.ambiguous} ambiguous, ${t.unreadable} unreadable.`)
      console.table(Object.values(t.roles))
    }
    console.log('same = rule verdict equals the hand label; softer = one side Unsure; opposite = Yes against No.')
    console.log('handYes, ruleYes, bothYes count supported verdicts on located callables. Agreement is not accuracy.')
    if (process.argv.includes('--cases')) for (const d of result.details) console.log(d)
  }
}
