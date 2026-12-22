// Checks that each pinned corpus file is byte-identical to its upstream file.
// corpus/manifest.json records, for every third-party source and notice, the
// repository, the immutable commit, the path and the git blob hash at that
// commit. The git blob hash is SHA-1 over "blob <size>\0" followed by the
// bytes, the same value `git hash-object` and the GitHub contents API report.
//
// Usage:
//   npm run corpus:verify            offline: hash the local copies
//   npm run corpus:fetch             download each pinned file from
//                                    raw.githubusercontent.com, keep it only if
//                                    its blob hash matches, then overwrite the
//                                    local copy
// The files are treated as data. Nothing is imported, evaluated or executed.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = new URL('../corpus/', import.meta.url)
const commit = /^[0-9a-f]{40}$/

export function gitBlob(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

// A Windows checkout may convert LF to CRLF. All pinned upstream files use LF.
function normalized(bytes) {
  return Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')
}

// One entry per pinned file: the corpus source itself and each notice file.
export function pinnedFiles(manifest) {
  const files = []
  for (const s of manifest.sources) {
    if (!s.upstream) continue
    const { repository, revision } = s.upstream
    files.push({ file: s.file, repository, revision, path: s.upstream.path, blob: s.upstream.blob, size: s.upstream.size })
    for (const n of [...(s.notices ?? []), ...(s.companions ?? [])]) files.push({ file: n.file, repository, revision, path: n.path, blob: n.blob, size: n.size })
  }
  return files
}

export function verifyLocal(manifest) {
  return pinnedFiles(manifest).map((p) => {
    if (!commit.test(p.revision)) return { ...p, ok: false, reason: 'revision is not a full commit hash' }
    let bytes
    try { bytes = normalized(readFileSync(new URL(p.file, root))) } catch (error) { return { ...p, ok: false, reason: error.code ?? error.message } }
    const blob = gitBlob(bytes)
    const ok = blob === p.blob && bytes.length === p.size
    return { ...p, ok, actual: { blob, size: bytes.length }, reason: ok ? '' : 'local copy differs from the pinned upstream blob' }
  })
}

export async function fetchPinned(manifest) {
  const out = []
  for (const p of pinnedFiles(manifest)) {
    if (!commit.test(p.revision)) { out.push({ ...p, ok: false, reason: 'revision is not a full commit hash' }); continue }
    const url = `https://raw.githubusercontent.com/${p.repository}/${p.revision}/${p.path}`
    const response = await fetch(url)
    if (!response.ok) { out.push({ ...p, ok: false, reason: `HTTP ${response.status} for ${url}` }); continue }
    const bytes = Buffer.from(await response.arrayBuffer())
    const blob = gitBlob(bytes)
    if (blob !== p.blob) { out.push({ ...p, ok: false, actual: { blob, size: bytes.length }, reason: `downloaded blob differs, nothing written (${url})` }); continue }
    const target = fileURLToPath(new URL(p.file, root))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, bytes)
    out.push({ ...p, ok: true, reason: 'written from ' + url })
  }
  return out
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'))
  const results = process.argv.includes('--fetch') ? await fetchPinned(manifest) : verifyLocal(manifest)
  for (const r of results) {
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.file}  ${r.repository}@${r.revision.slice(0, 12)}:${r.path}  blob ${r.blob}` +
      (r.ok ? '' : `\n     ${r.reason}` + (r.actual ? ` (actual blob ${r.actual.blob}, ${r.actual.size} bytes; expected ${r.size} bytes)` : '')))
  }
  if (results.some((r) => !r.ok)) process.exitCode = 1
}
