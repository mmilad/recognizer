import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, analyzeWithLira } from '@mmilad/recognizer'
import { manifest, labels, readSource, lineStart, locate } from './corpus-review.mjs'

test('the corpus manifest names whole files with provenance and valid hand labels', () => {
  assert.equal(manifest.format, 'recognizer-corpus/v1')
  assert.ok(manifest.sources.some((s) => s.from === 'ts') && manifest.sources.some((s) => s.from === 'py'))
  for (const s of manifest.sources) {
    assert.ok(s.origin && s.license, s.file)
    const source = readSource(s.file)
    for (const c of s.callables) {
      labels(c.labels)
      assert.ok(c.evidence && c.uncertainty, c.name)
      // The judged line declares the named callable. Checked as text only.
      const line = source.slice(lineStart(source, c.line), lineStart(source, c.line + 1))
      assert.match(line, new RegExp(`\\b(def|function)\\s+${c.name.replace('$', '\\$')}\\b`), `${s.file}:${c.line}`)
    }
  }
})

test('the TypeScript adapter locates every judged TypeScript callable exactly once', () => {
  for (const s of manifest.sources.filter((x) => x.from === 'ts')) {
    const source = readSource(s.file)
    const results = analyze(source)
    for (const c of s.callables) assert.ok(locate(results, source, c).result, `${s.file} ${c.name}`)
  }
})

test('unannotated CPython functions gain profiles without inferred calculator roles', async () => {
  const entry = manifest.sources.find((s) => s.file === 'python/colorsys.py')
  assert.ok(entry)
  const source = readSource(entry.file)
  const { results } = await analyzeWithLira({ from: 'py', source })
  for (const name of ['rgb_to_yiq', '_v']) {
    const callable = entry.callables.find((c) => c.name === name)
    const { result } = locate(results, source, callable)
    assert.ok(result, name + ' has a uniquely located source profile')
    assert.equal(result.decisions.find((d) => d.role === 'calculator').verdict, 'undecided', name)
    assert.ok(result.decisions.every((d) => d.verdict !== 'supported'), name + ' must not guess a role')
  }
})
