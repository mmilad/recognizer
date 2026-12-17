import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, classifyRoles, roles } from '@mmilad/recognizer'
import { buildCatalog } from '../catalog/build.mjs'
import { keyFor, record, complete, answers, savedVotes, exportData, mergeData } from '../web/reviews.js'

const catalog = buildCatalog()
const pick = (id) => catalog.find((c) => c.id === id)
const verdict = (id, role) => pick(id).decisions.find((d) => d.role === role).verdict

for (const [role, yes, no] of [
  ['formatter', 'method', 'stored'],
  ['predicate', 'within', 'mutating-predicate'],
  ['validator', 'assert-session', 'fail'],
  ['selector', 'pluck', 'to-card'],
  ['mapper', 'to-options', 'empty-cart'],
  ['factory', 'make-adder', 'reader'],
  ['calculator', 'area', 'standalone'],
  ['delegator', 'read-async', 'double-result'],
  ['transformer', 'trim', 'reader'],
  ['orchestrator', 'checkout', 'check-range'],
]) {
  test(role + ' has positive and counterexample cases', () => {
    assert.equal(verdict(yes, role), 'supported')
    assert.equal(verdict(no, role), 'rejected')
  })
}

test('all catalog entries have a reproducible decision and draft for every role', () => {
  assert.ok(catalog.length >= 150)
  assert.equal(roles.length, 10)
  assert.equal(new Set(catalog.map((c) => c.source)).size >= 145, true)
  for (const c of catalog) {
    assert.deepEqual(
      c.decisions.map((d) => d.role),
      roles,
    )
    assert.deepEqual(Object.keys(c.proposed), roles)
    assert.deepEqual(classifyRoles(structuredClone(c.profile)), c.decisions)
    assert.equal(c.decision.verdict, c.decisions[0].verdict)
    for (const d of c.decisions) {
      assert.ok(d.reason.length)
      if (d.verdict === 'supported') assert.ok(d.evidence.length, c.id + ' ' + d.role)
      for (const s of [...d.evidence, ...d.counterevidence]) {
        assert.ok(s.start >= c.profile.span.start && s.end <= c.profile.span.end && s.start < s.end)
      }
    }
  }
})

test('roles overlap and do not depend on callable names', () => {
  for (const id of ['mapper', 'to-card']) {
    assert.equal(verdict(id, 'mapper'), 'supported')
    assert.equal(verdict(id, 'transformer'), 'supported')
  }
  assert.equal(verdict('guarded-name', 'validator'), 'supported')
  assert.equal(verdict('guarded-name', 'formatter'), 'supported')
  const labels = (name) =>
    analyze('function ' + name + '(x: number){return x*2}')[0].decisions.map((d) => d.verdict)
  assert.deepEqual(labels('format'), labels('isValid'))
})

test('callable boundaries separate calls, writes, branches and throws', () => {
  const [outer, inner] = analyze(
    'function f(){ return (x:number)=>{ if(x) throw Error(); log(x); x++; return x } }',
  )
  assert.equal(outer.profile.behavior.calls.length, 0)
  assert.equal(outer.profile.behavior.throws.length, 0)
  assert.equal(inner.profile.behavior.writes.length, 1)
  assert.equal(inner.profile.behavior.branches.length, 1)
  assert.equal(inner.profile.behavior.calls.length, 2)
  assert.equal(verdict('parse-age', 'orchestrator'), 'rejected')
  assert.equal(verdict('opaque', 'calculator'), 'undecided')
  assert.equal(verdict('emit', 'delegator'), 'supported')
  assert.equal(pick('checkout').profile.behavior.async, true)
  assert.equal(pick('checkout').profile.behavior.awaits.length, 2)
})

test('v1 answers remain partial, and confirmation preserves overrides and comments', () => {
  const c = catalog[0],
    k = keyFor(c)
  const prior = { vote: 'rejected', updated: 'then', note: 'old note' }
  const imported = mergeData(
    catalog,
    {},
    { format: 'recognizer-feedback/v1', entries: [{ ...prior, id: c.id, version: c.version }] },
  )
  const partial = imported.merged[k]
  assert.deepEqual(savedVotes(partial), { formatter: 'rejected' })
  assert.equal(complete(c, partial), false)
  const edit = record(c, partial, 'mapper', 'undecided', partial.note)
  assert.equal(complete(c, edit), false)
  assert.equal(answers(c, edit).mapper, 'undecided')
  assert.equal(Object.keys(exportData(catalog, { [k]: edit }).entries[0].votes).length, 2)
  const full = record(c, edit, null, null, edit.note)
  assert.equal(complete(c, full), true)
  assert.equal(full.votes.formatter, 'rejected')
  assert.equal(full.votes.mapper, 'undecided')
  assert.equal(full.note, 'old note')
  const data = exportData(catalog, { [k]: full })
  assert.deepEqual(mergeData(catalog, {}, data).merged[k], full)
  const local = { ...prior, vote: 'supported', note: 'local' }
  const merged = mergeData(catalog, { [k]: local }, data).merged[k]
  assert.equal(merged.votes.formatter, 'supported')
  assert.equal(merged.note, 'local')
  assert.ok(complete(c, merged))
  data.entries[0].votes.invalid = 'rejected'
  assert.throws(() => mergeData(catalog, {}, data))
})

test('loop condition helpers do not count as coordinated workflow steps', () => {
  assert.equal(verdict('repo-unwrap','orchestrator'),'rejected')
})
