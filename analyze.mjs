import { readFileSync } from 'node:fs'
import { analyze } from './src/index.ts'

const args = process.argv.slice(2)
const files = args.filter((arg) => arg !== '--json')
try {
  if (files.length > 1 || files[0]?.startsWith('--'))
    throw new Error('Usage: npm run analyze -- [file.ts|-] [--json]')
  const path = files[0] ?? new URL('./examples/labels.ts', import.meta.url)
  const source = readFileSync(path === '-' ? 0 : path, 'utf8')
  const results = analyze(source)
  if (args.includes('--json')) console.log(JSON.stringify(results, null, 2))
  else {
    if (!results.length) console.log('No functions with bodies found.')
    for (const { profile: p, decisions } of results) {
      const owner = p.owner ? p.owner + '.' : ''
      const kind = (p.static ? 'static ' : '') + p.kind + (p.classField ? ' field' : '')
      console.log('\n' + owner + p.id + ' (' + kind + ', ' + p.receiver + ' receiver)')
      if (!p.accesses.some((a) => a.source !== 'parameter'))
        console.log('  no direct receiver access observed')
      for (const a of p.accesses) console.log('  ' + a.action + ' ' + a.path + ' [' + a.source + ']')
      if (p.receiverCaptures.length) console.log('  receiver captured by nested arrow')
      console.log(
        '  direct calls ' +
          p.behavior.calls.length +
          ', writes ' +
          p.behavior.writes.length +
          ', throws ' +
          p.behavior.throws.length,
      )
      for (const d of decisions) {
        console.log('  ' + d.role + ' ' + d.verdict + ' — ' + d.reason)
        for (const { start, end } of [...d.evidence, ...d.counterevidence]) {
          console.log('    [' + start + ',' + end + ') ' + source.slice(start, end))
        }
      }
    }
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
