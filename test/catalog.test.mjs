import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCatalog } from '../catalog/build.mjs'
import { choices, reviewFields, exportData, keyFor, mergeData } from '../web/reviews.js'

const catalog = buildCatalog()

test('catalog has stable, unique, individually addressable cases and explanations', () => {
  assert.ok(catalog.length >= 48)
  assert.equal(new Set(catalog.map(c => c.id)).size, catalog.length)
  assert.deepEqual(buildCatalog(), catalog)
  for (const c of catalog) {
    assert.match(c.id, /^[a-z0-9-]+$/)
    assert.ok(c.rationale && c.group)
    assert.equal(c.target, c.profile.name)
    assert.ok(Object.hasOwn(choices, c.expected))
    assert.ok(Object.hasOwn(choices, c.decision.verdict))
    assert.ok(c.source.slice(c.profile.span.start, c.profile.span.end))
  }
})

const vote = { vote: 'rejected', note: 'Technical ID', updated: '2026-12-16T00:00:00Z' }
const note = { ...vote, vote: null, note: 'Just a note' }
const [first, second] = catalog
const reviews = { [keyFor(first)]: vote, [keyFor(second)]: note }

test('export and import preserve votes and open notes without changing the baseline', () => {
  const data = JSON.parse(JSON.stringify(exportData(catalog, reviews)))
  assert.equal(data.entries.length, 2)
  assert.equal(data.entries[0].actual, first.decision.verdict)
  assert.equal(data.entries[0].expected, first.expected)
  assert.deepEqual(mergeData(catalog, {}, data), { merged: reviews, added: 2, skipped: 0 })
  assert.equal(exportData([second], reviews).entries.length, 1)
})
test('changed cases and local edits win over imported feedback', () => {
  const data = exportData(catalog, reviews)
  const local = { [keyFor(second)]: vote }
  data.entries[0].version = 'old'
  assert.deepEqual(mergeData(catalog, local, data), { merged: local, added: 0, skipped: 2 })
})
test('invalid imports leave local data intact', () => {
  const data = exportData(catalog, reviews)
  data.entries[1].vote = 'constructor'
  const local = {}
  assert.throws(() => mergeData(catalog, local, data))
  assert.throws(() => mergeData(catalog, local, {}))
  assert.deepEqual(local, {})
})

test('the original review export still matches translated cases', () => {
  const prior = {
    format: 'recognizer-feedback/v1',
    entries: [
      { id: 'method', version: 'e3f960160e79742efb0f', ...note },
      { id: 'greeting', version: '7c298d4a07de48bbc3f6', ...vote },
    ],
  }
  const { merged, added } = mergeData(catalog, {}, prior)
  assert.equal(added, 2)
  assert.deepEqual(merged[keyFor(first)], note)
  assert.deepEqual(merged[keyFor(catalog.find(c => c.id === 'greeting'))], vote)
})

test('all original cases have independent draft votes and comments', () => {
  for (const c of catalog.slice(0, 48)) {
    assert.equal(c.suggestion.id, c.id)
    assert.equal(c.suggestion.version, c.version)
    const draft = reviewFields(c)
    assert.equal(draft.pending, true)
    assert.ok(Object.hasOwn(choices, draft.vote))
    assert.ok(draft.note.trim())
    assert.notEqual(draft.note, c.rationale)
  }
  assert.equal(exportData(catalog, {}).entries.length, 0)
  assert.equal(catalog.find(c => c.id === 'capture').suggestion.vote, 'rejected')
  assert.equal(catalog.find(c => c.id === 'capture').expected, 'undecided')
})
test('saved answers and notes take precedence, including an intentionally empty comment', () => {
  const saved = { vote: 'rejected', note: '' }
  assert.deepEqual(reviewFields(first, saved), { ...saved, pending: false })
  assert.deepEqual(reviewFields(first, note), { vote: first.suggestion.vote, note: note.note, pending: true })
  assert.deepEqual(reviewFields({}), { vote: undefined, note: '', pending: false })
})
