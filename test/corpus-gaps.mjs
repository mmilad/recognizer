import { resolveProject } from '@mmilad/lira/typescript'
// Minimal source repros for corpus callables that an adapter did not locate.
// Each repro isolates one syntactic shape that occurs in a missing corpus
// callable and pairs it with a control that differs only in that shape. The
// script measures whether each adapter yields exactly one profile for the
// target; it does not assume an outcome. Record the printed table, the Lira
// commit and the Node version in docs/corpus-review.md.
// Usage: npm run gaps:corpus [-- --json]
// The repros are parsed, never imported or executed.
import { pathToFileURL } from 'node:url'
import { analyze, analyzeWithLira } from '../src/index.ts'
import { locate, readSource } from './corpus-review.mjs'

// `seen` names corpus callables that contain the shape.
export const repros = [
  { id: 'py-control', from: 'py', name: 'f', line: 1, source: 'def f(a):\n    return a\n', seen: 'control' },
  { id: 'py-paren-tuple', from: 'py', name: 'f', line: 1, source: 'def f(a, b):\n    return (a, b)\n', seen: 'rgb_to_yiq (located)' },
  { id: 'py-bare-tuple', from: 'py', name: 'f', line: 1, source: 'def f(a, b):\n    return a, b\n', seen: 'hls_to_rgb, rgb_to_hls, rgb_to_hsv, hsv_to_rgb' },
  { id: 'py-line-comment', from: 'py', name: 'f', line: 1, source: 'def f(a):\n    # note\n    return a\n', seen: 'yiq_to_rgb, __setitem__, __eq__, LookupDict.__getitem__' },
  { id: 'py-trailing-comment', from: 'py', name: 'f', line: 1, source: 'def f(a):\n    return a  # note\n', seen: 'rgb_to_hls, hsv_to_rgb' },
  { id: 'py-comment-after-body', from: 'py', name: 'f', line: 1, source: 'def f(a):\n    return a\n    # note\n', seen: 'hsv_to_rgb' },
  { id: 'py-comment-before-def', from: 'py', name: 'f', line: 2, source: '# note\ndef f(a):\n    return a\n', seen: 'copy' },
  { id: 'py-if-else', from: 'py', name: 'f', line: 1, source: 'def f(a):\n    if a:\n        b = 1\n    else:\n        b = 2\n    return b\n', seen: 'hls_to_rgb, rgb_to_hls, rgb_to_hsv' },
  { id: 'py-if-elif', from: 'py', name: 'f', line: 1, source: 'def f(a):\n    if a:\n        b = 1\n    elif a is None:\n        b = 2\n    return b\n', seen: 'rgb_to_hls, rgb_to_hsv' },
  { id: 'py-docstring', from: 'py', name: 'f', line: 1, source: 'def f(a):\n    """Doc."""\n    return a\n', seen: 'base64_encode, base64_decode, lower_items' },
  { id: 'py-try-raise-from', from: 'py', name: 'f', line: 1, source: 'def f(a):\n    try:\n        return g(a)\n    except ValueError as e:\n        raise TypeError("bad") from e\n', seen: 'base64_decode' },
  { id: 'py-union-annotation', from: 'py', name: 'f', line: 1, source: 'def f(s: str | bytes) -> bytes:\n    return s\n', seen: 'want_bytes, base64_encode, base64_decode' },
  { id: 'py-multiline-signature', from: 'py', name: 'f', line: 1, source: 'def f(\n    a: int, b: int = 1\n) -> int:\n    return a\n', seen: 'want_bytes' },
  { id: 'py-kwargs', from: 'py', name: 'f', line: 1, source: 'def f(a=None, **kwargs):\n    return a\n', seen: 'CaseInsensitiveDict.__init__' },
  { id: 'py-method', from: 'py', name: 'm', line: 2, source: 'class C:\n    def m(self, a):\n        return a\n', seen: 'all requests methods' },
  { id: 'py-generator-expression', from: 'py', name: 'f', line: 1, source: 'def f(a):\n    return (x for x in a)\n', seen: '__iter__, lower_items' },
  { id: 'ts-control', from: 'ts', name: 'f', line: 1, source: 'function f(a: number) {\n  return a\n}\n', seen: 'control' },
  { id: 'ts-nested-function', from: 'ts', name: 'inner', line: 2, source: 'function outer(a: number) {\n  function inner(b: number) {\n    return b\n  }\n  return inner(a)\n}\n', seen: 'inputOf' },
  { id: 'ts-overload', from: 'ts', name: 'f', line: 2, source: 'export function f(a: number): number\nexport function f(a: any): any {\n  return a\n}\n', seen: 'original, each, freeze' },
  { id: 'ts-generic-arrow', from: 'ts', name: 'f', line: 1, source: 'export const f = <T>(...xs: T[]): T[] => xs\n', seen: 'deepMerge' },
  { id: 'ts-getter', from: 'ts', name: 'value', line: 3, source: 'class C {\n  private v = 0\n  get value(): number {\n    return this.v\n  }\n}\n', seen: 'MovingAverage.value, SlidingWindowAverage.value' },
  { id: 'ts-constructor', from: 'ts', name: 'constructor', line: 3, source: 'class C {\n  private v: number[] = []\n  constructor(size: number) {\n    this.v = new Array(size)\n  }\n}\n', seen: 'SlidingWindowAverage constructor' },
]

async function outcome(run, repro) {
  try {
    const found = locate(await run(), repro.source, repro)
    return found.result ? (found.result.profile.behavior.opaque?.length ? 'located, opaque text' : 'located') : found.reason
  } catch (error) {
    return 'unreadable: ' + error.message
  }
}

export async function probe() {
  const rows = []
  for (const r of repros) {
    const row = { id: r.id, lira: await outcome(async () => (await analyzeWithLira({ from: r.from, source: r.source })).results, r) }
    if (r.from === 'ts') row.typescript = await outcome(async () => analyze(r.source), r)
    rows.push({ ...row, seen: r.seen })
  }
  return rows
}

export function probeProjects() {
  const entry = 'source/utils/merge.ts'
  const merge = readSource('typescript/ky/merge.ts')
  const sibling = readSource('typescript/ky/is.ts')
  return [
    { id: 'ky-without-sibling', files: { [entry]: merge } },
    { id: 'ky-with-pinned-sibling', files: { [entry]: merge, 'source/utils/is.ts': sibling } },
  ].map(({ id, files }) => {
    const project = resolveProject({ files, entry })
    return { id, files: Object.keys(files), links: project.links.length, issues: project.issues.map((i) => i.code) }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const callables = await probe()
  const projects = probeProjects()
  if (process.argv.includes('--json')) console.log(JSON.stringify({ callables, projects }, null, 2))
  else {
    console.table(callables)
    console.table(projects)
  }
}
