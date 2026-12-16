import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

function cli(args, input) {
  return spawnSync(process.execPath, ['analyze.mjs', ...args], { input, encoding: 'utf8' })
}

test('demo and file arguments use the same example', () => {
  const demo = cli([])
  assert.equal(demo.status, 0)
  assert.match(demo.stdout, /Labels.fullName/)
  assert.equal(cli(['examples/labels.ts']).stdout, demo.stdout)
  const source = readFileSync('examples/labels.ts', 'utf8')
  assert.ok(readFileSync('README.md', 'utf8').replaceAll('\r\n', '\n').includes(source.replaceAll('\r\n', '\n')))
})
test('stdin is analyzed as data and JSON output round-trips', () => {
  const result = cli(['-', '--json'], 'throw Error("do not run"); function f(a: number){return a}')
  assert.equal(result.status, 0)
  assert.equal(JSON.parse(result.stdout)[0].decision.verdict, 'rejected')
})
test('syntax errors fail the CLI', () => {
  const result = cli(['-'], 'function broken(')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /offset/)
})
