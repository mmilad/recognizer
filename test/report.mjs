import { isDeepStrictEqual } from 'node:util'
import { analyze } from '../src/index.ts'
import { cases, expected, observed } from './cases.mjs'

let passed = 0
for (const c of cases) {
  const match = analyze(c.source).find(r => r.profile.name === c.target)
  const actual = match && observed(match)
  const ok = isDeepStrictEqual(actual, expected(c))
  if (ok) passed++
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + c.id + '  expected ' + c.verdict + '  actual ' + (actual?.verdict ?? 'missing'))
  if (!ok) console.log({ expected: expected(c), actual })
  if (!match) continue
  const p = match.profile
  for (const entry of [...p.accesses, ...p.returns]) {
    const { start, end } = entry.span
    console.log('  [' + start + ',' + end + ') ' + (entry.action ?? entry.shape) + '  ' + c.source.slice(start, end))
  }
  for (const span of p.receiverCaptures) console.log('  capture at offset ' + span.start)
  console.log('  ' + match.decision.reason)
}
console.log(passed + '/' + cases.length + ' cases passed')
if (passed !== cases.length) process.exitCode = 1
