import { readFileSync } from 'node:fs'

const labels = readFileSync(new URL('../examples/labels.ts', import.meta.url), 'utf8')
const standalone = 'function fullName(user: User) { return `${user.firstName} ${user.lastName}` }'
const staticMethod = 'class Label { static fullName(user: User) { return `${user.firstName} ${user.lastName}` } }'
const callbacks = `
class Labels {
  prefix = '>'
  outer() {
    const lexical = (x: string) => this.prefix + x
    function own(this: Labels, x: string) { return this.prefix + x }
    return [lexical, own]
  }
}`
const fields = ['parameter read user.firstName', 'parameter read user.lastName']
const prefix = ['this read this.prefix', 'parameter read x']

// Each case names one callable in the source. Accesses are in source order.
export const cases = [
  { id: 'method', source: labels, target: 'fullName', kind: 'method', accesses: fields, verdict: 'supported' },
  { id: 'dependent', source: labels, target: 'label', kind: 'method',
    accesses: ['this read this.prefix', 'this call this.fullName', 'parameter forward user'], verdict: 'supported' },
  { id: 'standalone', source: standalone, target: 'fullName', kind: 'function', accesses: fields, verdict: 'supported' },
  { id: 'static', source: staticMethod, target: 'fullName', kind: 'method', static: true, accesses: fields, verdict: 'supported' },
  { id: 'capture', source: callbacks, target: 'outer', kind: 'method', captures: 1, accesses: [], verdict: 'undecided' },
  { id: 'lexical', source: callbacks, target: 'lexical', kind: 'arrow', accesses: prefix, verdict: 'supported' },
  { id: 'own', source: callbacks, target: 'own', kind: 'function', accesses: prefix, verdict: 'supported' },
  { id: 'stored', source: 'const format = (u: User) => u.name', target: 'format', kind: 'arrow',
    accesses: ['parameter read u.name'], verdict: 'rejected' },
  { id: 'numeric', source: 'function sum(x: number, y: number) { return x + y }', target: 'sum', kind: 'function',
    accesses: ['parameter read x', 'parameter read y'], verdict: 'rejected' },
  { id: 'unresolved', source: 'function f(x: string) { return externalLibrary.format(x) }', target: 'f', kind: 'function',
    accesses: ['parameter forward x'], verdict: 'undecided' },
  { id: 'mixed', source: 'const choose = (x: string) => { if (!x) return ""; return ">" + x }', target: 'choose',
    kind: 'arrow', accesses: ['parameter read x', 'parameter read x'], verdict: 'undecided' },
  { id: 'constant', source: 'const fixed = () => "always"', target: 'fixed', kind: 'arrow',
    accesses: [], verdict: 'rejected' },
]

export function observed({ profile, decision }) {
  return {
    kind: profile.kind, static: profile.static, captures: profile.receiverCaptures.length,
    accesses: profile.accesses.map(a => [a.source, a.action, a.path].join(' ')),
    verdict: decision.verdict,
  }
}

export function expected(c) {
  return { kind: c.kind, static: c.static ?? false, captures: c.captures ?? 0, accesses: c.accesses, verdict: c.verdict }
}
