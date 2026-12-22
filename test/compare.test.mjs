import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchTarget } from './lira-compare.mjs'

const result = (id, name, start, end) => ({ profile: { id, name, span: { start, end } } })
const target = { id: 'run@40', name: 'run', span: { start: 40, end: 70 } }

test('catalog comparison matches by identity, never by name alone', () => {
  const other = result('run@0', 'run', 0, 30)
  assert.equal(matchTarget(target, [other, result('run@40', 'run', 40, 70)]).by, 'id')
  // A same-name callable elsewhere in the source is not the target.
  assert.deepEqual(matchTarget(target, [other]), { reason: 'missing', count: 0 })
  assert.deepEqual(matchTarget(target, []), { reason: 'missing', count: 0 })
  // A span that starts at a different token still identifies one profile.
  assert.equal(matchTarget(target, [other, result('run@42', 'run', 42, 70)]).by, 'span')
  const twins = [result('run@41', 'run', 41, 60), result('run@45', 'run', 45, 69)]
  assert.deepEqual(matchTarget(target, twins), { reason: 'ambiguous', count: 2 })
})
