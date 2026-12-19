import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, analyzeWithLira, profilesFromLira } from '@mmilad/recognizer'

const verdicts = (r) => Object.fromEntries(r.decisions.map((d) => [d.role, d.verdict]))
const supported = (r) => r.decisions.filter((d) => d.verdict === 'supported').map((d) => d.role)

test('TypeScript through Lira matches the TypeScript adapter on a formatter', async () => {
  const source = 'const greet = (name: string) => "Hi " + name'
  const [direct] = analyze(source)
  const { results: [viaLira] } = await analyzeWithLira({ from: 'ts', source })
  assert.deepEqual(verdicts(viaLira), verdicts(direct))
  assert.deepEqual(supported(viaLira), ['formatter', 'transformer'])
  const [span] = viaLira.decision.evidence
  assert.equal(source.slice(span.start, span.end), '"Hi " + name')
})

test('Python is classified with the same rules', async () => {
  const source = 'def full_name(first: str, last: str) -> str:\n    return first + " " + last\n'
  const { results: [r] } = await analyzeWithLira({ from: 'py', source })
  assert.equal(r.profile.name, 'full_name')
  assert.deepEqual(supported(r), ['formatter', 'transformer'])
  assert.deepEqual(r.profile.accesses.map((a) => a.path), ['first', 'last'])
})

test('Lira source is classified directly', async () => {
  const source = 'module m\ndefine function isAdult(age: number) -> boolean\n  return age >= 18'
  const { results: [r] } = await analyzeWithLira({ from: 'lira', source })
  assert.deepEqual(supported(r), ['predicate'])
})

test('receiver use, writes, throws and branches come from Lira facts', async () => {
  const source = `class Counter {
  count = 0
  bump(by: number) {
    if (by < 0) throw Error("negative")
    this.count += by
    return this.count
  }
}`
  const { results } = await analyzeWithLira({ from: 'ts', source })
  const bump = results.find((r) => r.profile.name === 'bump')
  assert.equal(bump.profile.owner, 'Counter')
  assert.equal(bump.profile.behavior.throws.length, 1)
  assert.equal(bump.profile.behavior.writes.length, 1)
  assert.equal(bump.profile.behavior.branches.length, 1)
  assert.ok(bump.profile.accesses.some((a) => a.source === 'this' && a.path === 'this.count'))
  assert.equal(verdicts(bump).validator, 'supported')
})

test('nested lambdas get their own lexical profile', async () => {
  const source = 'class L { p = ">"; outer() { const inner = (x: string) => this.p + x; return inner } }'
  const { results } = await analyzeWithLira({ from: 'ts', source })
  const inner = results.find((r) => r.profile.name === 'inner')
  assert.equal(inner.profile.receiver, 'lexical')
  assert.equal(inner.profile.parentId, 'L.outer')
  assert.equal(inner.profile.receiverCaptures.length, 1)
})

test('constructs Lira keeps opaque stay undecided instead of guessed', async () => {
  const { results: [r] } = await analyzeWithLira({ from: 'ts', source: 'const squared = (x: number) => x ** 2' })
  assert.equal(r.decision.verdict, 'undecided')
  assert.equal(verdicts(r).calculator, 'undecided')
})

test('profilesFromLira needs only the JSON exchange formats', () => {
  const unit = { ir: { body: [{ op: 'define', kind: 'function', name: 'id', modifiers: {},
    params: [{ name: 'x', type: 'string' }], returns: 'string',
    body: [{ op: 'return', value: { kind: 'ref', name: 'x' } }] }] } }
  const facts = { operations: [{ action: 'read', name: 'x', at: '/body/0/body/0/value', scope: '/body/0' }],
    types: { '/body/0/body/0/value': 'string' },
    links: [{ at: '/body/0/body/0/value', name: 'x', binding: '/body/0/params/0', capture: false }],
    spans: { '/body/0': { start: 0, end: 10 } } }
  const [p] = profilesFromLira(unit, facts)
  assert.equal(p.returns[0].shape, 'projection')
  assert.deepEqual(p.behavior.outputs.map((o) => o.kind), ['identity'])
})

test('an unresolved operand never turns + into arithmetic', async () => {
  const source = 'class Title {\n  static prefix = "Chapter "\n  static heading = (n: number) => this.prefix + n\n}'
  const { results } = await analyzeWithLira({ from: 'ts', source })
  const heading = results.find((r) => r.profile.name === 'heading')
  assert.notEqual(verdicts(heading).calculator, 'supported')
})
