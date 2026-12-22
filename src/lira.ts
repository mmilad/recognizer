// Builds Recognizer profiles from Lira's language-independent IR and facts
// instead of the TypeScript compiler. The same role rules then apply to any
// source language Lira reads (TypeScript, Python or Lira itself).
//
// Inputs are the documented Lira exchange formats: the JSON unit ({ ir }) and
// the facts document ({ operations, types, links, spans }). Nothing here
// imports Lira at runtime; analyzeWithLira() loads it on demand.
import type { ReturnFact, Span } from './classifier.ts'
import type { Behavior, Opaque, Output } from './roles.ts'
import type { Profile } from './adapter.ts'
import {
  methodOutput, namespaceReceiver, receiverOfTypeName, receiverOfTypeText, type Receiver,
} from './methods.ts'

// Lira's IR is plain JSON. Read it structurally and never trust a field's presence.
type Node = { [key: string]: any }
export type LiraFacts = {
  operations: { action: string; name: string; at: string; scope: string; external?: boolean }[]
  types?: Record<string, unknown>
  links: { at: string; name: string; binding: string; capture: boolean }[]
  spans: Record<string, Span>
}
export type LiraUnit = { ir: { body: Node[] } }
type Access = Profile['accesses'][number]
// A callable whose receiver a nested lexical arrow may capture.
type Scope = { profile: Profile; receiver: Profile['receiver']; parent: Scope | null }

const CALLABLE = ['function', 'method', 'getter', 'setter', 'constructor']
const TS_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'in', 'of', 'instanceof', 'void', 'await',
  'yield', 'case', 'do', 'else', 'delete', 'throw', 'function', 'keyof', 'as', 'satisfies',
])
const PY_KEYWORDS = new Set([
  'if', 'elif', 'while', 'for', 'in', 'not', 'and', 'or', 'return', 'yield', 'await', 'assert', 'with',
  'except', 'lambda', 'is', 'del', 'raise', 'else', 'from', 'import', 'global', 'nonlocal',
])
// Identifiers as the languages define them: Unicode letters and, in
// TypeScript, `\uXXXX` and `\u{X}` escapes. Use with the `u` flag.
const ESCAPE = String.raw`\\u(?:[0-9a-fA-F]{4}|\{[0-9a-fA-F]+\})`
const ID_START = String.raw`(?:[\p{ID_Start}$_]|${ESCAPE})`
const ID_PART = String.raw`(?:[\p{ID_Continue}$\u200c\u200d]|${ESCAPE})`
const IDENT = `${ID_START}${ID_PART}*`
const IDENT_CHAR = /[\p{ID_Continue}$\u200c\u200d\\]/u
const CALL = new RegExp(String.raw`(${IDENT}|[)\]>])\s*(?:\?\.\s*)?\(`, 'gu')
const DECORATOR = new RegExp(String.raw`(?:^|\n)[ \t]*@${ID_START}`, 'gu')
const BARE_NEW = new RegExp(String.raw`(?<![\p{ID_Continue}$\\])new\s+${IDENT}(?:\s*\.\s*${IDENT})*(?![\p{ID_Continue}$\u200c\u200d\\.]|\s*[(<])`, 'gu')

// Whether the word at `i` follows a member access (`.` or `?.`). A keyword
// there is a property name, as in `obj.if(x)`, not the keyword.
function afterDot(text: string, i: number): boolean {
  let j = i - 1
  while (j >= 0 && /\s/.test(text[j]!)) j--
  return text[j] === '.' && text[j - 1] !== '.'
}

// Thrown when text cannot be read to its end, for example an unterminated
// string or bracket. The scan then reports every effect as possible instead
// of silently assuming that the unread rest has none.
class Unreadable extends Error {}

// Index just past a string, template or regular expression literal at `j`,
// or -1 when no literal starts there.
function literalEnd(text: string, j: number, py: boolean): number {
  const c = text[j]!
  if (c === '"' || c === "'" || (!py && c === '`')) return quoteEnd(text, j)
  if (!py && c === '/' && !'/*'.includes(text[j + 1] ?? '') && regexAllowed(text.slice(0, j))) return regexEnd(text, j)
  return -1
}
// A slash starts a regular expression, not a division, after an operator,
// an opening bracket, a separator or one of these keywords.
function regexAllowed(before: string): boolean {
  const prev = before.trimEnd()
  return !prev || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) ||
    /\b(return|typeof|case|in|of|delete|void|throw|new|await|yield)$/.test(prev)
}
function regexEnd(text: string, i: number): number {
  let inClass = false
  for (let j = i + 1; j < text.length; j++) {
    const c = text[j]!
    if (c === '\\') j++
    else if (c === '\n') throw new Unreadable()
    else if (c === '[') inClass = true
    else if (c === ']') inClass = false
    else if (c === '/' && !inClass) {
      let end = j + 1
      while (/[a-z]/i.test(text[end] ?? '')) end++
      return end
    }
  }
  throw new Unreadable()
}
// Index just past the bracket that closes the one at `i`. Literals are skipped.
function closeAt(text: string, i: number, py: boolean): number {
  let depth = 0
  for (let j = i; j < text.length; j++) {
    const end = literalEnd(text, j, py)
    if (end >= 0) { j = end - 1; continue }
    const c = text[j]!
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c) && --depth === 0) return j + 1
  }
  throw new Unreadable()
}
function quoteEnd(text: string, i: number): number {
  const q = text[i]!
  const triple = (q === '"' || q === "'") && text.startsWith(q.repeat(3), i)
  const close = triple ? q.repeat(3) : q
  for (let j = i + close.length; j < text.length; j++) {
    if (text[j] === '\\') j++
    else if (text.startsWith(close, j)) return j + close.length
  }
  throw new Unreadable()
}
// Index of the end of an expression at bracket depth 0, such as an arrow body.
// The end of the text also ends the expression.
function expressionEnd(text: string, i: number, py: boolean): number {
  let depth = 0
  for (let j = i; j < text.length; j++) {
    const end = literalEnd(text, j, py)
    if (end >= 0) { j = end - 1; continue }
    const c = text[j]!
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) { if (--depth < 0) return j }
    else if (depth === 0 && (c === ',' || c === ';' || c === '\n')) return j
  }
  return text.length
}
// End of a Python `def` at `i`: its header, then a same-line body or the
// following lines indented deeper than the `def` line.
function pyDefEnd(text: string, i: number): number {
  const lineStart = text.lastIndexOf('\n', i - 1) + 1
  const indent = /^[ \t]*/.exec(text.slice(lineStart))![0].length
  let depth = 0, j = i
  for (; j < text.length; j++) {
    const end = literalEnd(text, j, true)
    if (end >= 0) { j = end - 1; continue }
    const c = text[j]!
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === ':' && depth === 0) break
  }
  if (j >= text.length) throw new Unreadable()
  const newline = text.indexOf('\n', j)
  if (newline < 0 || text.slice(j + 1, newline).replace(/#.*/, '').trim()) return newline < 0 ? text.length : newline
  let end = newline
  for (let k = newline + 1; k <= text.length;) {
    const next = text.indexOf('\n', k)
    const line = text.slice(k, next < 0 ? text.length : next)
    if (line.trim() && /^[ \t]*/.exec(line)![0].length <= indent) break
    end = next < 0 ? text.length : next
    if (next < 0) break
    k = next + 1
  }
  return end
}

// Embedded expressions of a template literal (`${...}`) or a Python f-string
// ({...}), with the index just past the closing quote.
function embedded(text: string, i: number, py: boolean): { end: number; parts: string[] } {
  const q = text[i]!
  const triple = q !== '`' && text.startsWith(q.repeat(3), i)
  const close = triple ? q.repeat(3) : q
  const parts: string[] = []
  for (let j = i + close.length; j < text.length; j++) {
    if (text[j] === '\\') j++
    else if (text.startsWith(close, j)) return { end: j + close.length, parts }
    else if (py ? text[j] === '{' && text[j + 1] !== '{' : text.startsWith('${', j)) {
      const open = py ? j : j + 1
      const end = closeAt(text, open, py)
      parts.push(text.slice(open + 1, end - 1))
      j = end - 1
    } else if (py && text.startsWith('{{', j)) j++
  }
  throw new Unreadable()
}

// The text of an unmodeled construct with literal contents and nested callable
// bodies removed. A nested callable has its own scope: its writes and calls are
// not direct effects of the enclosing callable. Expressions embedded in
// template literals and f-strings stay, a tagged template reads as a call.
// Throws Unreadable when the text cannot be read to its end.
function directText(text: string, py: boolean): string {
  let out = ''
  for (let i = 0; i < text.length;) {
    const c = text[i]!
    const word = (w: string) => text.startsWith(w, i) && !IDENT_CHAR.test(text[i - 1] ?? '')
      && !IDENT_CHAR.test(text[i + w.length] ?? '') && !afterDot(text, i)
    const fString = py && /(^|[^\w])[rR]?[fF][rR]?$/.test(text.slice(Math.max(0, i - 3), i))
    if ((!py && c === '`') || (fString && (c === '"' || c === "'"))) {
      const { end, parts } = embedded(text, i, py)
      const inner = parts.map((p) => directText(p, py)).join(' ')
      out += !py && /[\p{ID_Continue}$\u200c\u200d)\]]\s*$/u.test(out) ? '(' + inner + ')' : ' ' + inner + ' '
      i = end
    } else if ((!py && text.startsWith('//', i)) || (py && c === '#')) {
      const end = text.indexOf('\n', i)
      i = end < 0 ? text.length : end
    } else if (!py && text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2)
      if (end < 0) throw new Unreadable()
      i = end + 2
    } else if (literalEnd(text, i, py) >= 0) {
      out += '""'
      i = literalEnd(text, i, py)
    } else if (!py && text.startsWith('=>', i)) {
      let j = i + 2
      while (/\s/.test(text[j] ?? '')) j++
      out += ' '
      i = text[j] === '{' ? closeAt(text, j, py) : expressionEnd(text, j, py)
    } else if (!py && word('function')) {
      const brace = text.indexOf('{', i)
      if (brace < 0) throw new Unreadable()
      out += ' '
      i = closeAt(text, brace, py)
    } else if (py && word('lambda')) {
      const colon = text.indexOf(':', i)
      if (colon < 0) throw new Unreadable()
      out += ' '
      i = expressionEnd(text, colon + 1, py)
    } else if (py && word('def')) {
      out += ' '
      i = pyDefEnd(text, i)
    } else {
      out += c
      i++
    }
  }
  return out
}

export type OpaqueEffects = { calls: number; writes: boolean; unread?: true }

// What an unmodeled construct could do in the current callable, read from its
// source text. A positive answer only means the effect cannot be ruled out.
// Missing text, an unknown language or text that cannot be read to its end is
// `unread`: any number of calls and a write or throw remain possible.
// `binding` reads the text as a parameter or declaration, whose first `=`
// introduces a default or initializer rather than a write.
// Implicit effects that the visible profile ignores too, such as getters,
// operator overloading and iteration protocols, are not counted.
export function opaqueEffects(text: unknown, language: unknown, binding = false): OpaqueEffects {
  const lang = language === 'python' ? 'py' : language
  const unread = { calls: 0, writes: true, unread: true } as const
  if (typeof text !== 'string' || !text.trim() || (lang !== 'ts' && lang !== 'py')) return { ...unread }
  const py = lang === 'py'
  let code: string
  try {
    code = directText(text, py)
  } catch (error) {
    if (error instanceof Unreadable) return { ...unread }
    throw error
  }
  // A declaration initializer binds a new local. It writes no existing state.
  // Python spells a local binding as an assignment to plain names.
  const declaration = binding || (!py && /^\s*(?:export\s+)?(?:const|let|var)\s/.test(code))
  if (py && !binding) code = code.replace(/^(\s*[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s*(?::[^=\n]*)?)=(?!=)/, '$1 ')
  let writes = false
  let depth = 0
  let declaring = declaration
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!
    const before = code[i - 1] ?? ' ', after = code[i + 1] ?? ' '
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === ',' && depth === 0 && declaration) declaring = true
    else if (c === '=' && !'=!<>'.includes(before) && after !== '=' && after !== '>') {
      // Python keyword arguments use = inside brackets. They are not writes.
      if (py && depth > 0 && before !== ':') continue
      if (declaring && depth === 0 && !/[-+*/%&|^?:]/.test(before)) { declaring = false; continue }
      writes = true
    }
  }
  if (py ? /:=|\bdel\b|\braise\b|\bassert\b|\bglobal\b|\bnonlocal\b/.test(code)
    : /\+\+|--|<<=|>>>?=|\bdelete\b|\bthrow\b/.test(code)) writes = true
  const keywords = py ? PY_KEYWORDS : TS_KEYWORDS
  let calls = 0
  for (const m of code.matchAll(CALL)) {
    // `class Name(` declares a class, it does not call. A keyword after `.`
    // or `?.` is a member name, so `obj.if(x)` calls.
    const index = m.index ?? 0
    const declares = /\bclass\s+$/.test(code.slice(Math.max(0, index - 8), index))
    const keyword = keywords.has(m[1]!) && !afterDot(code, index)
    if (!keyword && !declares) calls++
  }
  // A decorator calls its function. `new Name` without parentheses constructs.
  calls += [...code.matchAll(DECORATOR)].length
  if (!py) calls += [...code.matchAll(BARE_NEW)].length
  return { calls, writes }
}

export function profilesFromLira(unit: LiraUnit, facts: LiraFacts): Profile[] {
  const links = new Map(facts.links.map((l) => [l.at, l]))
  const types = facts.types ?? {}
  const linked = facts.links.length > 0
  const profiles: Profile[] = []
  const ids = new Set<string>()
  // Names the source declares itself. A standard type name is only trusted
  // when the source does not declare the same name.
  const declared = new Set<string>()
  ;(function names(n: unknown) {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(names)
    const x = n as Node
    if (x.op === 'define' && typeof x.name === 'string') declared.add(x.name)
    Object.values(x).forEach(names)
  })(unit.ir.body)

  function spanOf(path: string): Span {
    for (let p = path; ; p = p.slice(0, p.lastIndexOf('/'))) {
      const s = facts.spans[p]
      if (s) return { start: s.start, end: s.end }
      if (!p) return { start: 0, end: 0 }
    }
  }
  const nodeAt = (at: string): Node | undefined => {
    let n: any = unit.ir
    for (const k of at.split('/').slice(1)) n = n?.[k]
    return n
  }
  // Identify a callable by its own source position, never by its name alone.
  // Two callables with the same name in one source keep distinct IDs.
  function idOf(name: string, path: string): string {
    const own = facts.spans[path]
    let id = own ? name + '@' + own.start : name + '@' + path
    if (ids.has(id)) id = name + '@' + path
    ids.add(id)
    return id
  }
  // Lira types `unknown + number` as number, but JavaScript and Python make it
  // text when the unknown side is text. Trust + as number only when both sides
  // are typed, and as text only when one side is known text.
  const operandType = (e: Node | undefined, path: string): string | undefined =>
    e?.kind === 'literal' ? e.type : typeof types[path] === 'string' ? types[path] as string : undefined
  const typeOf = (path: string, e?: Node) => {
    const t = types[path]
    if (typeof t !== 'string') return undefined
    if (e?.kind === 'binary' && e.op === '+') {
      const l = operandType(e.left, path + '/left'), r = operandType(e.right, path + '/right')
      if (t === 'number' && !(l && r)) return undefined
      if (t === 'string' && l !== 'string' && r !== 'string') return undefined
    }
    return t
  }
  // The receiver kind a Lira type annotation describes.
  function receiverOfLiraType(t: unknown, depth = 0): Receiver {
    if (depth > 8 || t === undefined || t === null) return 'unknown'
    if (t === 'string' || t === 'str') return 'string'
    if (t === 'number' || t === 'int' || t === 'float') return 'number'
    if (t === 'boolean' || t === 'bool') return 'boolean'
    if (typeof t === 'string') {
      if (/^list\b/.test(t)) return 'array'
      return declared.has(t) ? 'object' : receiverOfTypeName(t)
    }
    const x = t as Node
    if (x.kind === 'list') return 'array'
    if (x.kind === 'nullable') return receiverOfLiraType(x.inner, depth + 1)
    if (x.kind === 'record' || x.kind === 'map' || x.kind === 'function') return 'object'
    if (x.kind === 'opaque' && typeof x.text === 'string') return receiverOfTypeText(x.text, (n) => declared.has(n))
    return 'unknown'
  }
  // The receiver kind of an initializer that can never be reassigned.
  function receiverOfValue(e: Node | undefined): Receiver {
    if (e?.kind === 'list') return 'array'
    if (e?.kind === 'literal') return receiverOfLiraType(e.type)
    if (e?.kind === 'template') return 'string'
    return 'unknown'
  }
  // The class whose instance `this` refers to, from the binding Lira reports.
  function classOf(binding: string | undefined): Node | undefined {
    for (let p = binding; p && p.startsWith('/'); p = p.replace(/\/members\/\d+$/, '')) {
      const n = nodeAt(p)
      if (n?.op === 'define' && n.kind === 'class') return n
      if (!/\/members\/\d+$/.test(p)) return undefined
    }
    return undefined
  }

  // A callable body is everything below its path, minus nested callables.
  function callable(node: Node, path: string, info: {
    name: string; kind: Profile['kind']; owner: string | null; isStatic: boolean
    classField: boolean; parentId: string | null; receiver: Profile['receiver']; scope: Scope | null
  }) {
    const id = idOf(info.name, path)
    const opaque: Opaque[] = []
    const profile: Profile = {
      version: 1, id, name: info.name, span: spanOf(path), kind: info.kind,
      static: info.isStatic, classField: info.classField, parentId: info.parentId, owner: info.owner,
      receiver: info.receiver, accesses: [], receiverCaptures: [], returns: [],
      behavior: {
        async: !!node.modifiers?.async, calls: [], writes: [], throws: [], awaits: [], branches: [], outputs: [], opaque,
      },
    }
    profiles.push(profile)
    const self: Scope = { profile, receiver: info.receiver, parent: info.scope }
    const b: Behavior = profile.behavior
    const params = path + '/params/'
    // An unmodeled parameter can carry a default value that runs on each call.
    ;(node.params as Node[] | undefined)?.forEach((p, i) => {
      if (p?.kind !== 'opaque' && p?.op !== 'opaque') return
      opaque.push({ span: spanOf(params + i), syntax: String(p.syntax ?? 'Parameter'), ...opaqueEffects(p.text, p.language, true) })
    })
    // An input is a parameter of this callable or its receiver.
    // Some readers (Python today) emit no binding links. Then fall back to the
    // parameter names, unless the body rebinds the name locally.
    const paramNames = new Set<string>((node.params ?? []).map((p: Node) => p.name))
    const locals = new Set<string>()
    ;(function collect(n: unknown) {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) return n.forEach(collect)
      const x = n as Node
      if (x.kind === 'lambda' || (x.op === 'define' && x.kind !== 'variable' && x.kind !== 'constant')) return
      if (x.op === 'define' || x.op === 'assign') locals.add(x.name)
      if (x.op === 'for') locals.add(x.name)
      Object.values(x).forEach(collect)
    })(node.body ?? node.expression)
    const rootName = (e: Node | undefined) => e?.kind === 'ref' ? e.name : e?.kind === 'member' ? e.parts?.[0] : undefined
    const byName = (name: string | undefined) => !!name && (name === 'this' || (paramNames.has(name) && !locals.has(name)))
    const isInput = (at: string): boolean => {
      const link = links.get(at)
      if (!link) return !linked && byName(rootName(nodeAt(at)))
      if (link.name === 'this' || link.name === 'super') return true
      return link.binding.startsWith(params)
    }
    function input(e: Node | null | undefined, at: string): boolean {
      if (!e) return false
      if (e.kind === 'ref' || e.kind === 'member') return isInput(at)
      if (e.kind === 'index') return input(e.target, at + '/target')
      return false
    }
    function inputOf(e: Node, at: string): ReturnFact['input'] {
      if (e.kind === 'literal') return false
      if (e.kind === 'ref' || e.kind === 'member') return isInput(at) ? true : 'unknown'
      if (e.kind === 'index') return inputOf(e.target, at + '/target')
      let parts: [Node, string][]
      if (e.kind === 'template') parts = (e.parts as Node[]).map((p, i) => [p, at + '/parts/' + i])
      else if (e.kind === 'binary') parts = [[e.left, at + '/left'], [e.right, at + '/right']]
      else return 'unknown'
      const all = parts.map(([p, a]) => inputOf(p, a))
      return all.includes(true) ? true : all.includes('unknown') ? 'unknown' : false
    }
    // The receiver of `a.b.method(...)`: parts are the member parts before the
    // method, `at` is the path of the callee member node.
    function receiverAt(parts: string[], at: string): Receiver {
      const [root, ...fields] = parts
      if (!root) return 'unknown'
      const link = links.get(at)
      let type: unknown
      if (root === 'this') {
        const cls = classOf(link?.binding)
        const field = fields.shift()
        const member = (cls?.members as Node[] | undefined)?.find((m) => m.op === 'define' && m.name === field &&
          !CALLABLE.includes(m.kind) && m.init?.kind !== 'lambda')
        if (!member) return 'unknown'
        if (member.type === undefined || member.type === null)
          return !fields.length && member.modifiers?.readonly ? receiverOfValue(member.init) : 'unknown'
        type = member.type
      } else if (link) {
        const target = link.binding.startsWith('/') ? nodeAt(link.binding) : undefined
        if (!target) return !fields.length && (link.binding === 'external' || link.binding === 'unresolved')
          ? namespaceReceiver(root) : 'unknown'
        if (target.type !== undefined && target.type !== null) type = target.type
        else if (target.op === 'define' && target.kind === 'constant') {
          const kind = receiverOfValue(target.init)
          return fields.length ? 'unknown' : kind
        } else return 'unknown'
      } else if (!linked) {
        if (paramNames.has(root) && !locals.has(root)) type = (node.params as Node[]).find((p) => p.name === root)?.type
        else if (!declared.has(root) && !fields.length) return namespaceReceiver(root)
        else return 'unknown'
      } else return 'unknown'
      for (const f of fields) {
        const record = type as Node | undefined
        type = record?.kind === 'record' ? (record.fields as Node[]).find((x) => x.name === f)?.type : undefined
        if (type === undefined) return 'unknown'
      }
      return receiverOfLiraType(type)
    }
    function describe(e: Node, at: string): ReturnFact {
      const span = spanOf(at)
      const inp = inputOf(e, at)
      const t = typeOf(at, e)
      if (e.kind === 'literal') return { span, shape: 'constant', input: inp }
      if (e.kind === 'template' || (e.kind === 'binary' && e.op === '+' && t === 'string'))
        return { span, shape: 'string-composition', input: inp }
      if (inp === true && ['ref', 'member', 'index'].includes(e.kind)) return { span, shape: 'projection', input: inp }
      if (t === 'number' || t === 'boolean') return { span, shape: 'other', input: inp }
      return { span, shape: 'unknown', input: inp }
    }
    function calleeOf(c: Node): string {
      const callee = c.callee ?? {}
      if (callee.kind === 'member') return (callee.parts as string[]).join('.')
      if (callee.kind === 'ref') return callee.name
      return '<expression>'
    }
    function output(e: Node, at: string): Output {
      if (e.kind === 'opaque') return 'unknown'
      // A structured await on one direct call returns that call's result, as
      // in the TypeScript adapter. An opaque await stays unknown above.
      if (e.kind === 'await' && e.expr) return output(e.expr, at + '/expr')
      if (e.kind === 'construct') return 'new'
      if (e.kind === 'lambda') return 'function'
      if (e.kind === 'record') {
        const projected = (e.fields as Node[]).some((f, i) =>
          ['member', 'index'].includes(f.value?.kind) && input(f.value, `${at}/fields/${i}/value`))
        return projected ? 'mapped-record' : 'record'
      }
      if (e.kind === 'list') {
        const els = e.elements as Node[]
        if (els.some((x) => x.kind === 'opaque')) return 'unknown'
        if (els.length && els.every((x, i) => x.kind === 'member' && input(x, `${at}/elements/${i}`))) return 'mapped-record'
        return 'array'
      }
      if (e.kind === 'call') {
        // A method name counts only on a receiver of the matching standard type.
        if (e.callee?.kind === 'member') {
          const parts = e.callee.parts as string[]
          const kind = methodOutput(receiverAt(parts.slice(0, -1), at + '/callee'), parts.at(-1) ?? '', e.args?.length ?? 0)
          if (kind) return kind
        }
        return 'call'
      }
      if ((e.kind === 'member' || e.kind === 'index') && input(e, at)) return 'selection'
      if (e.kind === 'literal' && e.type === 'boolean') return 'boolean-literal'
      if (typeOf(at) === 'boolean') return 'boolean'
      if (e.kind === 'unary') return e.op === 'not' ? 'boolean' : 'arithmetic'
      if (e.kind === 'binary') {
        const l = output(e.left, at + '/left'), r = output(e.right, at + '/right')
        if ((e.op === 'and' || e.op === 'or') && l === 'boolean' && r === 'boolean') return 'boolean'
        if (['==', '!=', '<', '>', '<=', '>='].includes(e.op)) return 'boolean'
        if (e.op === '+' && typeOf(at, e) === 'string') return 'string'
        if (['-', '*', '/', '%'].includes(e.op) || (e.op === '+' && typeOf(at, e) === 'number')) return 'arithmetic'
      }
      if (e.kind === 'template') return 'string'
      if (e.kind === 'literal') return 'constant'
      if (e.kind === 'ref' && input(e, at)) return 'identity'
      return 'unknown'
    }
    function addReturn(e: Node, at: string) {
      if (e.kind === 'conditional') {
        addReturn(e.then, at + '/then')
        addReturn(e.else, at + '/else')
      } else b.outputs.push({ kind: output(e, at), span: spanOf(at) })
    }
    const body: Node[] | null = Array.isArray(node.body) ? node.body : null
    const sole = body?.length === 1 && body[0]!.op === 'call' ? path + '/body/0' : undefined
    const nested = { owner: info.owner, isStatic: false, classField: false, parentId: id }

    // Walk statements and expressions. Nested callables get their own profile.
    function visit(n: unknown, at: string, cond: boolean) {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) return n.forEach((x, i) => visit(x, at + '/' + i, cond))
      const x = n as Node
      if (x.kind === 'lambda') {
        callable(x, at, { ...nested, name: '<anonymous>', kind: 'arrow', receiver: 'lexical', scope: self })
        return
      }
      if (x.op === 'define' && x.init?.kind === 'lambda' && (x.kind === 'constant' || x.kind === 'variable')) {
        callable(x.init, at + '/init', { ...nested, name: x.name, kind: 'arrow', receiver: 'lexical', scope: self })
        return
      }
      if (x.op === 'define' && CALLABLE.includes(x.kind)) {
        callable(x, at, { ...nested, name: x.name, kind: x.kind, receiver: 'own', scope: self })
        return
      }
      // A nested class has its own receiver. Its members never capture ours.
      if (x.op === 'define' && x.kind === 'class') {
        walkDeclarations(x.members ?? [], at + '/members', x.name, id)
        return
      }
      if (x.kind === 'opaque' || x.op === 'opaque') {
        const span = spanOf(at)
        if (x.syntax === 'AwaitExpression') b.awaits.push(span)
        if (x.syntax === 'ThrowStatement') b.throws.push(span)
        // A preserved return statement is an unknown output, not no output.
        if (x.syntax === 'ReturnStatement') {
          b.outputs.push({ kind: 'unknown', span })
          profile.returns.push({ span, shape: 'unknown', input: false })
        }
        opaque.push({ span, syntax: String(x.syntax ?? 'unknown'), ...opaqueEffects(x.text, x.language) })
        return
      }
      if (x.kind === 'call' || x.op === 'call') {
        b.calls.push({
          callee: calleeOf(x), span: spanOf(at), soleStatement: at === sole, inCondition: cond,
          forwards: (x.args as Node[]).every((a, i) => input(a, `${at}/args/${i}`)),
        })
      }
      if (x.op === 'throw') b.throws.push(spanOf(at))
      if (x.op === 'await' || x.kind === 'await') b.awaits.push(spanOf(at))
      if (x.op === 'if' || x.kind === 'conditional') b.branches.push(spanOf(at))
      if (x.op === 'assign' || x.op === 'set' || x.op === 'update') b.writes.push(spanOf(at))
      if (x.op === 'return') {
        if (x.value) {
          addReturn(x.value, at + '/value')
          profile.returns.push(describe(x.value, at + '/value'))
        } else b.outputs.push({ kind: 'void', span: spanOf(at) })
      }
      for (const [k, v] of Object.entries(x)) {
        if (k === 'params' || k === 'type' || k === 'returns') continue
        const inCond = cond || ((x.op === 'if' || x.op === 'while') && k === 'condition')
        visit(v, at + '/' + k, inCond)
      }
    }
    if (node.kind === 'lambda' && node.expression) {
      addReturn(node.expression, path + '/expression')
      profile.returns.push(describe(node.expression, path + '/expression'))
      visit(node.expression, path + '/expression', false)
    }
    visit(body, path + '/body', false)

    // Direct observations from facts, limited to this callable's own scope.
    for (const op of facts.operations) {
      if (op.scope !== path || !['read', 'write', 'call', 'forward'].includes(op.action)) continue
      const link = links.get(op.at)
      const root = link?.name ?? (linked ? undefined : op.name.split('.')[0])
      const source: Access['source'] | null = root === 'this' ? 'this'
        : root === 'super' ? 'super'
        : link ? (link.binding.startsWith(params) ? 'parameter' : null)
        : byName(root) ? 'parameter' : null
      if (!source) continue
      profile.accesses.push({ source, path: op.name, action: op.action as Access['action'], span: spanOf(op.at) })
      // As in the TypeScript adapter, an arrow's receiver use is a capture by
      // each enclosing callable up to and including the nearest ordinary one.
      if (source !== 'parameter' && info.receiver === 'lexical') {
        for (let s = info.scope; s; s = s.parent) {
          s.profile.receiverCaptures.push(spanOf(op.at))
          if (s.receiver !== 'lexical') break
        }
      }
    }
  }

  function walkDeclarations(nodes: Node[], base: string, owner: string | null, parentId: string | null) {
    nodes.forEach((n, i) => {
      const at = `${base}/${i}`
      if (n.op !== 'define') return
      const isStatic = !!n.modifiers?.static
      if (n.kind === 'class') return walkDeclarations(n.members ?? [], at + '/members', n.name, parentId)
      if (CALLABLE.includes(n.kind) && Array.isArray(n.body)) {
        return callable(n, at, {
          name: n.kind === 'constructor' ? 'constructor' : n.name, kind: n.kind, owner, isStatic,
          classField: false, parentId, receiver: 'own', scope: null,
        })
      }
      if (n.init?.kind === 'lambda') {
        callable(n.init, at + '/init', {
          name: n.name, kind: 'arrow', owner, isStatic, classField: n.kind === 'property',
          parentId, receiver: 'lexical', scope: null,
        })
      }
    })
  }
  walkDeclarations(unit.ir.body, '/body', null, null)
  return profiles
}

export type LiraSource = { from: 'ts' | 'py' | 'lira'; source: string; externals?: boolean }

// Convert source through Lira, then profile it. Requires the @mmilad/lira package.
export async function profilesWithLira(input: LiraSource) {
  const entry = input.from === 'ts' ? '@mmilad/lira/typescript' : input.from === 'py' ? '@mmilad/lira/python' : '@mmilad/lira'
  const lira = await import(entry)
  const request = input.from === 'ts'
    ? { from: 'ts', source: input.source, externals: input.externals ?? true }
    : { from: input.from, source: input.source }
  const result = lira.convert(request, { target: ['json', 'facts'] })
  const unitFile = result.files.find((f: { name: string }) => f.name.endsWith('.json') && !f.name.endsWith('.facts.json'))
  const factsFile = result.files.find((f: { name: string }) => f.name.endsWith('.facts.json'))
  if (!unitFile || !factsFile) {
    const reason = result.issues.map((i: { message: string }) => i.message).join('; ')
    throw new Error('Lira could not read the source: ' + reason)
  }
  return {
    profiles: profilesFromLira(JSON.parse(unitFile.code), JSON.parse(factsFile.code)),
    issues: result.issues as { message: string; blocking: boolean; keyword?: string }[],
  }
}
