import test from 'node:test'
import assert from 'node:assert/strict'
import { classify } from '@mmilad/recognizer/classifier'

const span = { start: 5, end: 15 }
const yes = { span, shape: 'string-composition', input: true }
const no = { span: { start: 24, end: 27 }, shape: 'projection', input: true }
const run = (...returns) => classify({ version: 1, returns })

test('classifier works on plain data without a language adapter', () => {
  assert.equal(run(yes).verdict, 'supported')
  assert.deepEqual(run(yes).evidence, [span])
  assert.equal(run(no).verdict, 'rejected')
  assert.deepEqual(run(no).counterevidence, [no.span])
  assert.equal(run({ ...yes, input: false }).verdict, 'rejected')
})
test('missing evidence and conflicting returns preserve uncertainty', () => {
  for (const sample of [run(), run({ ...yes, input: 'unknown' }), run({ ...yes, shape: 'unknown' })]) {
    assert.equal(sample.verdict, 'undecided')
    assert.ok(sample.missing.length)
  }
  const mixed = run(yes, no)
  assert.equal(mixed.verdict, 'undecided')
  assert.deepEqual(mixed.evidence, [span])
  assert.deepEqual(mixed.counterevidence, [no.span])
})
test('unsupported schema fails explicitly', () => {
  assert.throws(() => classify({ version: 2, returns: [] }), /version/)
})
