import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, analyzeWithLira, classifyRoles, profilesFromLira } from '@mmilad/recognizer'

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
  const outer = results.find((r) => r.profile.name === 'outer')
  assert.equal(inner.profile.receiver, 'lexical')
  assert.equal(inner.profile.parentId, outer.profile.id)
  // As in the TypeScript adapter, the enclosing method records the capture.
  assert.equal(outer.profile.receiverCaptures.length, 1)
  assert.deepEqual(inner.profile.receiverCaptures, [])
  assert.ok(inner.profile.accesses.some((a) => a.source === 'this'))
})

const byId = (results) => Object.fromEntries(results.map((r) => [r.profile.id, r.profile]))

test('callable IDs follow source position, not the name, and match the TypeScript adapter', async () => {
  const source = [
    'function first() {\n  const run = (x: number) => x + 1\n  return run\n}',
    'function second() {\n  const run = (s: string) => s + "!"\n  return run\n}',
    'class A { run() { return 1 } }',
    'class B { run() { return 2 } }',
  ].join('\n')
  const { results } = await analyzeWithLira({ from: 'ts', source })
  const ids = results.map((r) => r.profile.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(results.filter((r) => r.profile.name === 'run').length, 4)
  assert.deepEqual(ids.toSorted(), analyze(source).map((r) => r.profile.id).toSorted())
  const lira = byId(results), direct = byId(analyze(source))
  for (const id of ids) assert.equal(lira[id].parentId, direct[id].parentId, id)
})

const sameCaptures = (lira, direct) => {
  for (const r of lira) {
    const twin = direct[r.profile.id]
    assert.ok(twin, 'TypeScript has ' + r.profile.id)
    assert.deepEqual(r.profile.receiverCaptures.map((s) => s.start), twin.receiverCaptures.map((s) => s.start), r.profile.id)
  }
}

test('lexical receiver captures land on the same callables as in the TypeScript adapter', async () => {
  const sources = [
    "class Labels {\n  prefix = '>'\n  outer() {\n    const lexical = (x: string) => this.prefix + x\n    return [lexical]\n  }\n}",
    'class K {\n  p = 1\n  m() {\n    const a = () => {\n      const b = () => this.p\n      return b\n    }\n    return a\n  }\n}',
  ]
  for (const source of sources) {
    const direct = byId(analyze(source))
    const { results } = await analyzeWithLira({ from: 'ts', source })
    // Every callable is modeled here, so every profile has a twin.
    assert.equal(results.length, Object.keys(direct).length, source)
    sameCaptures(results, direct)
    assert.ok(results.some((r) => r.profile.receiverCaptures.length), source)
  }
})

test('an ordinary nested function stops capture, whether Lira models it or keeps it opaque', async () => {
  const source = 'class C {\n  outer() {\n    function inner() { return () => this.a }\n    return inner\n  }\n}'
  const direct = byId(analyze(source))
  const { results } = await analyzeWithLira({ from: 'ts', source })
  const outer = results.find((r) => r.profile.name === 'outer')
  assert.ok(outer)
  assert.deepEqual(outer.profile.receiverCaptures, [])
  if (results.some((r) => r.profile.name === 'inner')) {
    // A reader that models nested functions must match the TypeScript adapter.
    assert.equal(results.length, Object.keys(direct).length)
    sameCaptures(results, direct)
  } else {
    // Lira keeps the declaration opaque. Its body is a nested scope, so the
    // opaque text adds no direct call or write to outer.
    const start = source.indexOf('function inner')
    const kept = outer.profile.behavior.opaque.find((o) => o.span.start === start)
    assert.ok(kept, 'the nested declaration is recorded as opaque')
    assert.deepEqual([kept.calls, kept.writes, kept.unread], [0, false, undefined])
    sameCaptures([outer], direct)
  }
})

test('modeled nested function IR: the arrow captures the nested function, never the method', () => {
  // class C { outer() { function inner() { return () => this.a } } }
  const method = '/body/0/members/0', inner = method + '/body/0', arrow = inner + '/body/0/value'
  const unit = { ir: { body: [{ op: 'define', kind: 'class', name: 'C', modifiers: {}, members: [{
    op: 'define', kind: 'method', name: 'outer', modifiers: {}, params: [], body: [{
      op: 'define', kind: 'function', name: 'inner', modifiers: {}, params: [], body: [{
        op: 'return', value: { kind: 'lambda', receiver: 'lexical', params: [], expression: { kind: 'member', parts: ['this', 'a'] } },
      }],
    }],
  }] }] } }
  const facts = {
    operations: [{ action: 'read', name: 'this.a', at: arrow + '/expression', scope: arrow }],
    links: [{ at: arrow + '/expression', name: 'this', binding: inner, capture: true }],
    spans: { '/body/0': { start: 0, end: 70 }, [method]: { start: 10, end: 68 }, [inner]: { start: 21, end: 64 },
      [arrow]: { start: 43, end: 61 }, [arrow + '/expression']: { start: 49, end: 55 } },
  }
  const [o, i, a] = profilesFromLira(unit, facts)
  assert.deepEqual([o.name, i.name, a.name], ['outer', 'inner', '<anonymous>'])
  assert.deepEqual([i.parentId, a.parentId], [o.id, i.id])
  assert.deepEqual(o.receiverCaptures, [])
  assert.deepEqual(i.receiverCaptures, [{ start: 49, end: 55 }])
  assert.deepEqual(a.receiverCaptures, [])
  assert.ok(a.accesses.some((x) => x.source === 'this'))
})

// Hand-judged misleading names. A role must never rest on a method name alone.
const misleading = [
  {
    id: 'numeric catalog lookup named map',
    source: 'interface PriceCatalog { map(sku: string): number }\nconst priceOf = (catalog: PriceCatalog, sku: string) => catalog.map(sku)',
    target: 'priceOf', not: ['mapper', 'transformer', 'calculator'], yes: ['delegator'],
  },
  {
    id: 'text-returning service method named test',
    source: 'interface Probe { test(input: string): string }\nconst runProbe = (svc: Probe, input: string) => svc.test(input)',
    target: 'runProbe', not: ['predicate', 'validator'], yes: ['delegator'],
  },
  {
    id: 'unknown external named map',
    source: 'const project = (item: Item) => svc.map(item)',
    target: 'project', not: ['mapper', 'transformer'], yes: ['delegator'],
  },
  {
    id: 'genuine array map',
    source: 'const skus = (items: Item[]) => items.map((item) => item.sku)',
    target: 'skus', not: ['delegator', 'predicate'], yes: ['mapper', 'transformer'],
  },
]
for (const c of misleading) {
  test('both adapters: ' + c.id, async () => {
    const { results } = await analyzeWithLira({ from: 'ts', source: c.source })
    for (const [adapter, all] of [['TypeScript', analyze(c.source)], ['Lira', results]]) {
      const [r, ...rest] = all.filter((x) => x.profile.name === c.target)
      assert.ok(r && !rest.length, adapter + ' finds one ' + c.target)
      const v = verdicts(r)
      for (const role of c.not) assert.notEqual(v[role], 'supported', `${adapter} ${role}`)
      for (const role of c.yes) assert.equal(v[role], 'supported', `${adapter} ${role}`)
    }
  })
}

test('Python: a method call named test is no predicate', async () => {
  // Lira's Python reader models a def only with annotated parameters and
  // result, and keeps member calls as opaque text.
  const source = 'def run_probe(svc: Probe, text: str) -> str:\n    return svc.test(text)\n'
  const { results } = await analyzeWithLira({ from: 'py', source })
  const r = results.find((x) => x.profile.name === 'run_probe')
  assert.ok(r, 'the annotated def is profiled')
  assert.deepEqual(r.profile.behavior.outputs.map((o) => o.kind), ['unknown'])
  assert.deepEqual(r.profile.behavior.opaque.map((o) => [o.calls, o.writes, o.unread]), [[1, false, undefined]])
  assert.equal(verdicts(r).predicate, 'undecided')
})

// The same member call in IR without binding links, as Python facts are today.
function unlinkedCall(type) {
  const fn = { op: 'define', kind: 'function', name: 'run', modifiers: {},
    params: [{ name: 'svc', type }, { name: 'text', type: 'string' }], returns: null,
    body: [{ op: 'return', value: { kind: 'call', callee: { kind: 'member', parts: ['svc', 'test'] }, args: [{ kind: 'ref', name: 'text' }] } }] }
  return profilesFromLira({ ir: { body: [fn] } }, { operations: [], links: [], spans: { '/body/0': { start: 0, end: 40 } } })[0]
}

test('without binding links, a method name still needs the receiver type', () => {
  for (const type of ['Probe', { kind: 'opaque', language: 'py', syntax: 'Annotation', text: 're.Pattern' }, null]) {
    const p = unlinkedCall(type)
    assert.deepEqual(p.behavior.outputs.map((o) => o.kind), ['call'], JSON.stringify(type))
    assert.notEqual(classifyRoles(p)[1].verdict, 'supported')
  }
  const regexp = unlinkedCall('RegExp')
  assert.deepEqual(regexp.behavior.outputs.map((o) => o.kind), ['boolean'])
  assert.equal(classifyRoles(regexp)[1].verdict, 'supported')
})

test('a forwarded await is delegation when structured and undecided when opaque', async () => {
  const source = 'async function fetchOne(id: string) {\n  return await repository.get(id)\n}'
  const [direct] = analyze(source)
  assert.equal(verdicts(direct).delegator, 'supported')
  const { results } = await analyzeWithLira({ from: 'ts', source })
  const r = results.find((x) => x.profile.name === 'fetchOne')
  assert.equal(r.profile.behavior.awaits.length, 1)
  const opaqueAwait = r.profile.behavior.opaque.some((o) => o.syntax === 'AwaitExpression')
  if (opaqueAwait) {
    assert.equal(verdicts(r).delegator, 'undecided')
    assert.deepEqual(r.decisions.find((d) => d.role === 'delegator').missing, ['An unmodeled construct could hide the forwarded call.'])
  } else {
    // Lira models `await` on one direct call: the same result as TypeScript.
    assert.deepEqual(r.profile.behavior.calls.map((c) => [c.callee, c.forwards]), [['repository.get', true]])
    assert.deepEqual(verdicts(r), verdicts(direct))
  }
})

const hiddenSecond = (name, call) => [
  'declare function forward(x: number): number',
  name,
  `function run(x: number): number { switch(x) { case 0: ${call}(x); break; } return forward(x); }`,
].join('\n')

for (const [label, source] of [
  ['a Unicode name', hiddenSecond('declare function 処理(x: number): void', '処理')],
  ['an escaped name', hiddenSecond('declare function 処理(x: number): void', String.raw`\u51e6\u7406`)],
  ...['if', 'for', 'switch', 'return'].map((k) => [`a member named ${k}`,
    hiddenSecond(`declare const obj: { ${k}(x: number): void }`, `obj.${k}`)]),
]) test(`a hidden second call through ${label} keeps delegation from being supported`, async () => {
  const direct = analyze(source).find((x) => x.profile.name === 'run')
  assert.equal(verdicts(direct).delegator, 'rejected')
  const { results } = await analyzeWithLira({ from: 'ts', source })
  const r = results.find((x) => x.profile.name === 'run')
  assert.notEqual(verdicts(r).delegator, 'supported')
  const opaque = r.profile.behavior.opaque ?? []
  if (opaque.length > 0) {
    // The installed Lira keeps `switch` opaque: its call is read from the text.
    assert.deepEqual(opaque.map((o) => o.calls), [1])
    assert.equal(verdicts(r).delegator, 'undecided')
    assert.ok(r.decisions.find((d) => d.role === 'delegator').missing
      .includes('An unmodeled construct could hide a second call.'))
  } else {
    assert.equal(r.profile.behavior.calls.length, 2)
    assert.equal(verdicts(r).delegator, 'rejected')
  }
})

function awaitUnit(value) {
  const fn = { op: 'define', kind: 'function', name: 'fetchOne', modifiers: { async: true },
    params: [{ name: 'id', type: 'string' }], returns: null, body: [{ op: 'return', value }] }
  const arg = '/body/0/body/0/value/expr/args/0'
  return profilesFromLira({ ir: { body: [fn] } }, {
    operations: [{ action: 'forward', name: 'id', at: arg, scope: '/body/0' }],
    links: [{ at: arg, name: 'id', binding: '/body/0/params/0', capture: false }],
    spans: { '/body/0': { start: 0, end: 70 }, '/body/0/body/0/value': { start: 46, end: 68 } },
  })[0]
}
const get = { kind: 'call', callee: { kind: 'member', parts: ['repository', 'get'] }, args: [{ kind: 'ref', name: 'id' }] }

test('structured await IR forwards its call like the TypeScript adapter', () => {
  const p = awaitUnit({ kind: 'await', expr: get })
  assert.deepEqual(p.behavior.outputs.map((o) => o.kind), ['call'])
  assert.equal(p.behavior.awaits.length, 1)
  assert.deepEqual(p.behavior.opaque, [])
  assert.equal(classifyRoles(p).find((d) => d.role === 'delegator').verdict, 'supported')
})

test('opaque await IR leaves delegation undecided, never rejected or supported', () => {
  const p = awaitUnit({ kind: 'opaque', language: 'ts', syntax: 'AwaitExpression', text: 'await repository.get(id)' })
  assert.deepEqual(p.behavior.outputs.map((o) => o.kind), ['unknown'])
  assert.equal(p.behavior.awaits.length, 1)
  assert.deepEqual(p.behavior.opaque.map((o) => o.calls), [1])
  assert.equal(classifyRoles(p).find((d) => d.role === 'delegator').verdict, 'undecided')
})

// Hand-written IR, independent of the Lira version: an unmodeled statement
// between a visible test and the return could hide a write.
function unitWith(statement, value) {
  const fn = { op: 'define', kind: 'function', name: 'check', modifiers: {},
    params: [{ name: 'row', type: 'Row' }], returns: 'boolean', body: [statement, { op: 'return', value }] }
  const facts = {
    operations: [{ action: 'read', name: 'row.n', at: '/body/0/body/1/value/left', scope: '/body/0' }],
    types: { '/body/0/body/1/value': 'boolean' },
    links: [{ at: '/body/0/body/1/value/left', name: 'row', binding: '/body/0/params/0', capture: false }],
    spans: { '/body/0': { start: 0, end: 80 }, '/body/0/body/0': { start: 20, end: 40 }, '/body/0/body/1/value': { start: 50, end: 60 } },
  }
  return [{ ir: { body: [fn] } }, facts]
}
const positive = { kind: 'binary', op: '>', left: { kind: 'member', parts: ['row', 'n'] }, right: { kind: 'literal', type: 'number', value: 0 } }
const opaque = (text) => ({ op: 'opaque', language: 'ts', syntax: 'ExpressionStatement', text })

test('an opaque statement that could write leaves a visible predicate undecided', () => {
  const [p] = profilesFromLira(...unitWith(opaque('row.seen ||= true'), positive))
  const [, predicate] = classifyRoles(p)
  assert.equal(predicate.verdict, 'undecided')
  assert.match(predicate.missing[0], /could hide a write/)
  assert.deepEqual(p.behavior.opaque.map((o) => o.writes), [true])
})

test('an opaque declaration or a nested callable body is not a direct write', () => {
  for (const text of ['const { n, m } = row', 'rows.forEach((r) => { r.seen = true })']) {
    const [p] = profilesFromLira(...unitWith({ ...opaque(text), syntax: 'VariableStatement' }, positive))
    assert.equal(p.behavior.opaque[0].writes, false, text)
    assert.equal(classifyRoles(p)[1].verdict, 'supported', text)
  }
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
