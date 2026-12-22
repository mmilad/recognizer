import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, classifyRoles } from '@mmilad/recognizer'
import { opaqueEffects } from '../src/lira.ts'

const at = (start, end = start + 5) => ({ start, end })
function profile(behavior) {
  return {
    version: 1,
    returns: [{ span: at(50), shape: 'other', input: true }],
    behavior: { async: false, calls: [], writes: [], throws: [], awaits: [], branches: [], outputs: [], ...behavior },
  }
}
const decision = (p, role) => classifyRoles(p).find((d) => d.role === role)
const hidden = (calls, writes, span = at(20)) => ({ span, syntax: 'ExpressionStatement', calls, writes })
const forward = { callee: 'repo.get', span: at(30), forwards: true, soleStatement: false, inCondition: false }
const step = (callee, start) => ({ ...forward, callee, span: at(start) })

test('predicate: a hidden write makes it undecided, a visible write still rejects', () => {
  const boolean = { outputs: [{ kind: 'boolean', span: at(50) }] }
  assert.equal(decision(profile(boolean), 'predicate').verdict, 'supported')
  const p = profile({ ...boolean, opaque: [hidden(0, true)] })
  assert.equal(decision(p, 'predicate').verdict, 'undecided')
  assert.deepEqual(decision(p, 'predicate').missing, ['An unmodeled construct could hide a write or throw.'])
  assert.equal(decision(profile({ ...boolean, opaque: [hidden(3, false)] }), 'predicate').verdict, 'supported')
  const written = profile({ ...boolean, writes: [at(10)], opaque: [hidden(0, true)] })
  assert.equal(decision(written, 'predicate').verdict, 'rejected')
  const text = profile({ outputs: [{ kind: 'string', span: at(50) }], opaque: [hidden(0, true)] })
  assert.equal(decision(text, 'predicate').verdict, 'rejected')
})

test('delegator: a hidden call could be a second call or the forwarded one', () => {
  const single = { calls: [forward], outputs: [{ kind: 'call', span: at(30) }] }
  assert.equal(decision(profile(single), 'delegator').verdict, 'supported')
  const second = decision(profile({ ...single, opaque: [hidden(1, false)] }), 'delegator')
  assert.equal(second.verdict, 'undecided')
  assert.deepEqual(second.missing, ['An unmodeled construct could hide a second call.'])
  const only = decision(profile({ outputs: [{ kind: 'unknown', span: at(20) }], opaque: [hidden(1, false)] }), 'delegator')
  assert.equal(only.verdict, 'undecided')
  assert.deepEqual(only.missing, ['An unmodeled construct could hide the forwarded call.'])
  // Visible counterevidence still rejects.
  const two = { calls: [step('a', 30), step('b', 40)], outputs: [{ kind: 'call', span: at(40) }] }
  assert.equal(decision(profile({ ...two, opaque: [hidden(1, false)] }), 'delegator').verdict, 'rejected')
  assert.equal(decision(profile({ ...single, writes: [at(5)], opaque: [hidden(1, false)] }), 'delegator').verdict, 'rejected')
  assert.equal(decision(profile({ ...single, opaque: [hidden(0, true)] }), 'delegator').verdict, 'supported')
})

test('orchestrator: hidden calls can complete a workflow but never prove one', () => {
  const one = { calls: [step('load', 30)], outputs: [{ kind: 'void', span: at(60) }] }
  assert.equal(decision(profile(one), 'orchestrator').verdict, 'rejected')
  const p = decision(profile({ ...one, opaque: [hidden(1, false)] }), 'orchestrator')
  assert.equal(p.verdict, 'undecided')
  assert.deepEqual(p.missing, ['An unmodeled construct could hide coordinated calls.'])
  assert.equal(decision(profile({ ...one, opaque: [hidden(0, false)] }), 'orchestrator').verdict, 'rejected')
  // A call inside a throw is not a workflow step, hidden or visible.
  const thrown = { ...one, throws: [at(18, 30)], opaque: [hidden(1, true, at(20))] }
  assert.equal(decision(profile(thrown), 'orchestrator').verdict, 'rejected')
  const visible = { calls: [step('load', 30), step('save', 40)], awaits: [at(30), at(40)], outputs: [] }
  assert.equal(decision(profile({ ...visible, opaque: [hidden(2, true)] }), 'orchestrator').verdict, 'supported')
})

test('profiles without opaque parts classify as before', () => {
  const base = profile({ calls: [forward], outputs: [{ kind: 'call', span: at(30) }] })
  assert.deepEqual(classifyRoles(base), classifyRoles(profile({ ...base.behavior, opaque: [] })))
})

test('opaque text: effects outside nested callables, strings and declarations', () => {
  const cases = [
    ['ts', 'const { a, b } = row', 0, false],
    ['ts', 'let [x, y] = pair, z = 1', 0, false],
    ['ts', 'row.count **= 2', 0, true],
    ['ts', 'row.seen ||= true', 0, true],
    ['ts', 'delete cache[key]', 0, true],
    ['ts', 'total++', 0, true],
    ['ts', 'await repo.get(id)', 1, false],
    ['ts', 'items.forEach((x) => { x.seen = true; log(x) })', 1, false],
    ['ts', 'items.forEach(function (x) { x.seen = true })', 1, false],
    ['ts', 'if (a === b && c !== d && e <= f) log("x = y()")', 1, false],
    ['ts', '`${a} and ${f(b)}`', 1, false],
    ['ts', 'html`<b>${name}</b>`', 1, false],
    ['ts', 'run<T>(input)', 1, false],
    ['py', 'a, b = pair', 0, false],
    ['py', 'n: int = 0', 0, false],
    ['py', 'self.count += 1', 0, true],
    ['py', 'items[i] = value', 0, true],
    ['py', 'sorted(xs, key=lambda x: x.n, reverse=True)', 1, false],
    ['py', 'f"{name!r} has {len(items)} items"', 1, false],
    ['py', 'if (n := size()) > 0: pass', 1, true],
    ['py', 'raise ValueError("bad")', 1, true],
  ]
  for (const [language, text, calls, writes] of cases)
    assert.deepEqual(opaqueEffects(text, language), { calls, writes }, language + ': ' + text)
})

test('opaque text: literals that look like comments or quotes do not hide later code', () => {
  const cases = [
    ['ts', 's.replace(/\\/\\//g, "x"); save(s)', 2, false],
    ['ts', 'ok = /"/.test(a) && save(b)', 2, true],
    ['ts', 'total = (a + b) / 2 / count(c)', 1, true],
    ['ts', 'const when = new Date', 1, false],
    ['ts', '@track\nclass Box {}', 1, false],
    ['py', 'def helper(x):\n    x.y = 1\nresult = helper(v)', 1, false],
    ['py', '@cache\ndef f(): pass', 1, false],
    ['py', 'assert n > 0', 0, true],
  ]
  for (const [language, text, calls, writes] of cases)
    assert.deepEqual(opaqueEffects(text, language), { calls, writes }, language + ': ' + text)
})

test('opaque text: Unicode and escaped names call, keywords after a dot are member names', () => {
  const cases = [
    ['ts', 'switch(x) { case 0: 処理(x); break; }', 1, false],
    ['ts', String.raw`switch(x) { case 0: \u51e6\u7406(x); break; }`, 1, false],
    ['ts', String.raw`\u{51e6}理(x)`, 1, false],
    ['ts', 'if (x) ünterschrift?.(x)', 1, false],
    ['ts', '処理`label`', 1, false],
    ['ts', 'const v = new 処理', 1, false],
    ['ts', '@処理\nclass Box {}', 1, false],
    ['ts', 'obj.if(x)', 1, false],
    ['ts', 'obj.for(x)', 1, false],
    ['ts', 'obj.switch(x)', 1, false],
    ['ts', 'obj.return(x)', 1, false],
    ['ts', 'obj?.if(x)', 1, false],
    ['ts', 'obj\n  .for (x)', 1, false],
    ['ts', 'obj.function(x); save(x)', 2, false],
    ['ts', 'if (x) { return (y) }', 0, false],
    ['py', '処理(x)', 1, false],
    ['py', 'if 処理(x): pass', 1, false],
  ]
  for (const [language, text, calls, writes] of cases)
    assert.deepEqual(opaqueEffects(text, language), { calls, writes }, language + ': ' + text)
})

test('opaque text that cannot be read is never read as free of effects', () => {
  const unread = { calls: 0, writes: true, unread: true }
  for (const [text, language] of [
    [undefined, 'ts'], ['', 'ts'], ['   ', 'py'], ['save(x)', 'rb'], ['save(x)', undefined],
    ['log("unterminated); save(x)', 'ts'], ['run(() => { save(x)', 'ts'], ['/* open comment save(x)', 'ts'],
    ['`${save(x)', 'ts'], ['items.forEach(function', 'ts'], ['f(lambda', 'py'], ['def g(x', 'py'],
    ['ok = /unterminated\nsave(x)', 'ts'],
  ]) assert.deepEqual(opaqueEffects(text, language), unread, String(text))
})

test('a parameter default is an initializer, not a write', () => {
  assert.deepEqual(opaqueEffects('limit = compute()', 'ts', true), { calls: 1, writes: false })
  assert.deepEqual(opaqueEffects('limit = compute()', 'ts'), { calls: 1, writes: true })
  assert.deepEqual(opaqueEffects('this: Labels', 'ts', true), { calls: 0, writes: false })
})

test('an unread opaque construct leaves predicate, delegator and orchestrator undecided', () => {
  const unread = { span: at(20), syntax: 'ExpressionStatement', calls: 0, writes: true, unread: true }
  const boolean = profile({ outputs: [{ kind: 'boolean', span: at(50) }], opaque: [unread] })
  assert.equal(decision(boolean, 'predicate').verdict, 'undecided')
  const single = profile({ calls: [forward], outputs: [{ kind: 'call', span: at(30) }], opaque: [unread] })
  assert.equal(decision(single, 'delegator').verdict, 'undecided')
  const none = profile({ outputs: [{ kind: 'void', span: at(60) }], opaque: [{ ...unread, writes: false }] })
  assert.equal(decision(none, 'orchestrator').verdict, 'undecided')
  // Visible counterevidence still decides.
  assert.equal(decision(profile({ ...boolean.behavior, writes: [at(5)] }), 'predicate').verdict, 'rejected')
})

// Hand-judged misleading names in the TypeScript adapter alone. The Lira test
// runs the same sources through both adapters.
const supported = (source, name) =>
  analyze(source).find((r) => r.profile.name === name).decisions.filter((d) => d.verdict === 'supported').map((d) => d.role)

test('the TypeScript adapter never derives a role from a method name alone', () => {
  const lookup = 'interface PriceCatalog { map(sku: string): number }\nconst priceOf = (catalog: PriceCatalog, sku: string) => catalog.map(sku)'
  assert.deepEqual(supported(lookup, 'priceOf'), ['delegator'])
  const probe = 'interface Probe { test(input: string): string }\nconst runProbe = (svc: Probe, input: string) => svc.test(input)'
  assert.deepEqual(supported(probe, 'runProbe'), ['delegator'])
  assert.deepEqual(supported('const project = (item: Item) => svc.map(item)', 'project'), ['delegator'])
  assert.deepEqual(supported('const skus = (items: Item[]) => items.map((item) => item.sku)', 'skus'), ['mapper', 'transformer'])
  // A local name that shadows a standard namespace is not that namespace.
  assert.deepEqual(supported('const JSON = { parse: (s: string) => s.length }\nconst size = (s: string) => JSON.parse(s)', 'size'), ['delegator'])
  // Standard receivers known from annotations, literals and aliases.
  assert.ok(supported('const valid = (s: string) => /^[a-z]+$/.test(s)', 'valid').includes('predicate'))
  assert.ok(supported('function has(ids: ReadonlySet<string>, k: string) { return ids.has(k) }', 'has').includes('predicate'))
  assert.ok(supported('type Rows = readonly Row[]\nconst ids = (rows: Rows) => rows.map((r) => r.id)', 'ids').includes('mapper'))
  assert.ok(supported('const lower = (s: string) => s.trim().toLowerCase()', 'lower').includes('transformer'))
  assert.ok(!supported('class Bag { has(x: string) { return x } }\nconst probe = (b: Bag, x: string) => b.has(x)', 'probe').includes('predicate'))
})

test('opaque return weakens branch-only orchestration, not explicit async coordination', () => {
  const calls = [step('first', 10), step('second', 30)]
  const branches = [at(20)]
  const output = { kind: 'identity', span: at(65) }
  const opaque = [{ ...hidden(0, false, at(65)), syntax: 'ReturnStatement' }]
  assert.equal(decision(profile({ calls, branches, outputs: [output] }), 'orchestrator').verdict, 'supported')
  const partial = { calls, branches, opaque, outputs: [{ ...output, kind: 'unknown' }] }
  assert.equal(decision(profile(partial), 'orchestrator').verdict, 'undecided')
  const asyncControl = profile({ ...partial, awaits: [at(10), at(30)] })
  assert.equal(decision(asyncControl, 'orchestrator').verdict, 'supported')
  assert.deepEqual(decision(asyncControl, 'orchestrator').evidence, calls.map((c) => c.span))
})
