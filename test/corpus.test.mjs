import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { analyze, analyzeWithLira } from '@mmilad/recognizer'
import { manifest, labels, readSource, lineStart, locate } from './corpus-review.mjs'
import { verifyLocal } from './corpus-verify.mjs'
import { repros } from './corpus-gaps.mjs'

const escape = (name) => name.replace(/[$]/g, '\\$')
const hex40 = /^[0-9a-f]{40}$/
const lineOf = (source, offset) => source.slice(0, offset).split('\n').length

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
      const n = escape(c.name)
      const declares = new RegExp(`\\b(def|function)\\s+${n}\\b|\\b(const|let|var)\\s+${n}\\s*=|` +
        `^\\s*(?:(?:get|set|static|async|public|private|protected)\\s+)*${n}\\s*[<(]`)
      assert.match(line, declares, `${s.file}:${c.line}`)
    }
  }
})

test('third-party corpus files pin an immutable upstream blob and ship their license notices', () => {
  const pinned = manifest.sources.filter((s) => s.upstream)
  for (const s of pinned) {
    const u = s.upstream
    assert.ok(u.repository && u.path && u.tag, s.file)
    assert.match(u.revision, hex40, s.file + ' revision must be a full commit hash')
    assert.match(u.blob, hex40, s.file)
    assert.ok(Number.isInteger(u.size) && u.size > 0, s.file)
    for (const n of s.notices ?? []) {
      assert.match(n.blob, hex40, n.file)
      assert.ok(existsSync(new URL('../corpus/' + n.file, import.meta.url)), n.file)
    }
  }
  // Several unrelated upstream repositories per language.
  for (const from of ['ts', 'py']) {
    const repositories = new Set(pinned.filter((s) => s.from === from).map((s) => s.upstream.repository))
    assert.ok(repositories.size >= 3, `${from} repositories: ${[...repositories]}`)
  }
})

test('every pinned corpus file is byte-identical to its upstream blob', () => {
  const failed = verifyLocal(manifest).filter((r) => !r.ok)
  assert.deepEqual(failed.map((r) => `${r.file}: ${r.reason}` + (r.actual ? ` (blob ${r.actual.blob}, ${r.actual.size} bytes)` : '')), [],
    'Run npm run corpus:fetch to restore the upstream bytes')
})

test('the TypeScript adapter locates every judged TypeScript callable exactly once', () => {
  for (const s of manifest.sources.filter((x) => x.from === 'ts')) {
    const source = readSource(s.file)
    const results = analyze(source)
    for (const c of s.callables) assert.ok(locate(results, source, c).result, `${s.file} ${c.name}`)
  }
})

test('every named TypeScript callable in a pinned file is judged', () => {
  for (const s of manifest.sources.filter((x) => x.from === 'ts' && x.upstream)) {
    const source = readSource(s.file)
    const found = analyze(source).filter((r) => r.profile.name !== '<anonymous>')
      .map((r) => `${r.profile.name}@${lineOf(source, r.profile.span.start)}`).sort()
    const judged = s.callables.map((c) => `${c.name}@${c.line}`).sort()
    assert.deepEqual(found, judged, s.file)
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

test('a Python constructor may be reported as __init__ or constructor, but only on its own line', () => {
  const source = 'class C:\n    def __init__(self):\n        pass\n'
  const profile = (name, start) => ({ profile: { name, span: { start, end: start + 1 } } })
  const c = { name: '__init__', line: 2 }
  assert.ok(locate([profile('constructor', 13)], source, c).result)
  assert.ok(locate([profile('__init__', 13)], source, c).result)
  assert.equal(locate([profile('constructor', 0)], source, c).reason, 'missing')
  assert.equal(locate([profile('__init__', 13), profile('constructor', 14)], source, c).reason, 'ambiguous')
})

test('gap repros name their target on the given line, and the TypeScript adapter locates the TypeScript ones', () => {
  for (const r of repros) {
    const line = r.source.slice(lineStart(r.source, r.line), lineStart(r.source, r.line + 1))
    assert.ok(line.includes(r.name), r.id)
    if (r.from === 'ts') assert.ok(locate(analyze(r.source), r.source, r).result, r.id)
  }
})

test('newly located colorsys returns preserve calls but do not guess supported roles', async () => {
  const entry = manifest.sources.find((s) => s.file === 'python/colorsys.py')
  const source = readSource(entry.file)
  const { results } = await analyzeWithLira({ from: 'py', source })
  for (const name of ['yiq_to_rgb', 'rgb_to_hls', 'hls_to_rgb', 'rgb_to_hsv', 'hsv_to_rgb']) {
    const { result } = locate(results, source, entry.callables.find((c) => c.name === name))
    assert.ok(result, name)
    const verdicts = Object.fromEntries(result.decisions.map((d) => [d.role, d.verdict]))
    assert.equal(verdicts.calculator, 'undecided', name)
    assert.equal(verdicts.transformer, 'undecided', name)
    assert.ok(!result.decisions.some((d) => d.verdict === 'supported'), name)
    if (name === 'rgb_to_hls' || name === 'rgb_to_hsv') {
      assert.deepEqual(result.profile.behavior.calls.map((c) => c.callee), ['max', 'min'])
      assert.equal(verdicts.orchestrator, 'undecided', name)
      assert.ok(result.profile.behavior.outputs.some((o) => o.kind === 'unknown'), name)
    }
  }
})
