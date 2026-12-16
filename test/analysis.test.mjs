import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, extractProfiles, classify } from '@mmilad/recognizer'
import { cases, expected, observed } from './cases.mjs'

for (const c of cases) {
  test(c.id, () => {
    const results = analyze(c.source)
    const result = results.find(r => r.profile.name === c.target)
    assert.ok(result)
    assert.deepEqual(observed(result), expected(c))
    for (const a of result.profile.accesses) {
      assert.equal(c.source.slice(a.span.start, a.span.end), a.path)
    }
    const copy = JSON.parse(JSON.stringify(result.profile))
    assert.deepEqual(classify(copy), result.decision)
    assert.deepEqual(analyze(c.source), results)
  })
}

test('outer method and lexical child keep distinct scopes', () => {
  const [outer, lexical, own] = extractProfiles(cases.find(c => c.id === 'capture').source)
  assert.equal(outer.owner, 'Labels')
  assert.equal(lexical.parentId, outer.id)
  assert.equal(own.parentId, outer.id)
  assert.equal(lexical.receiver, 'lexical')
  assert.equal(own.receiver, 'own')
  assert.equal(outer.receiverCaptures[0].start, lexical.accesses[0].span.start)
  assert.equal(outer.returns.length, 1)
})
test('an ordinary nested function stops receiver capture', () => {
  const [outer, inner, arrow] = extractProfiles('class C { outer() { function inner() { return () => this.a } } }')
  assert.deepEqual(outer.receiverCaptures, [])
  assert.equal(inner.receiverCaptures.length, 1)
  assert.equal(arrow.parentId, inner.id)
})
test('same spelling does not imply a reference to the parameter', () => {
  const [p] = extractProfiles('function f(x: string) { { const x = "inner"; log(x) } return { x, other: other.x } }')
  assert.deepEqual(p.accesses.map(a => a.path), ['x'])
})
test('separates writes, updates and forwarding', () => {
  const [p] = extractProfiles('function f(x: User) { x.name = "abc"; x.age++; save(x) }')
  assert.deepEqual(p.accesses.map(a => a.action), ['write', 'read-write', 'forward'])
})
test('overloads and type signatures are skipped', () => {
  const ps = extractProfiles('interface I { foo(): string } function f(): string; function f(){ return "abc" }')
  assert.equal(ps.length, 1)
})
test('invalid syntax fails, missing type information stays unknown', () => {
  assert.throws(() => analyze('function incomplete('), SyntaxError)
  assert.equal(analyze('const f = (a,b) => a+b')[0].decision.verdict, 'undecided')
})
test('UTF-16 evidence points to the exact expression', () => {
  const source = '/* 🐝 */ const f = (x:string) => "hey " + x'
  const [r] = analyze(source)
  const [span] = r.decision.evidence
  assert.equal(source.slice(span.start, span.end), '"hey " + x')
})
test('class fields preserve ownership without turning arrows into methods', () => {
  const [a, b] = extractProfiles('class C { static f = (s: string) => this.name + s; g = () => this.x }')
  for (const p of [a, b]) {
    assert.equal(p.owner, 'C')
    assert.equal(p.classField, true)
    assert.equal(p.receiver, 'lexical')
    assert.equal(p.kind, 'arrow')
  }
  assert.equal(a.static, true)
  assert.equal(b.static, false)
})
