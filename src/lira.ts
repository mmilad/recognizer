// Builds Recognizer profiles from Lira's language-independent IR and facts
// instead of the TypeScript compiler. The same role rules then apply to any
// source language Lira reads (TypeScript, Python or Lira itself).
//
// Inputs are the documented Lira exchange formats: the JSON unit ({ ir }) and
// the facts document ({ operations, types, links, spans }). Nothing here
// imports Lira at runtime; analyzeWithLira() loads it on demand.
import type { ReturnFact, Span } from './classifier.ts'
import type { Behavior, Output } from './roles.ts'
import type { Profile } from './adapter.ts'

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

const TRANSFORM = /^(trim|trimStart|trimEnd|replace|replaceAll|toLowerCase|toUpperCase|slice|split|filter|flat|flatMap|reverse|join|normalize)$/
const BOOLEAN = /^(every|some|includes|test|has|isArray|isFinite|isInteger)$/
const SELECT = /^(find|at|findLast)$/

export function profilesFromLira(unit: LiraUnit, facts: LiraFacts): Profile[] {
  const links = new Map(facts.links.map((l) => [l.at, l]))
  const types = facts.types ?? {}
  const profiles: Profile[] = []

  function spanOf(path: string): Span {
    for (let p = path; ; p = p.slice(0, p.lastIndexOf('/'))) {
      const s = facts.spans[p]
      if (s) return { start: s.start, end: s.end }
      if (!p) return { start: 0, end: 0 }
    }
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

  // A callable body is everything below its path, minus nested callables.
  function callable(node: Node, path: string, info: {
    name: string; kind: Profile['kind']; owner: string | null; isStatic: boolean
    classField: boolean; parentId: string | null; receiver: Profile['receiver']
  }) {
    const id = info.owner ? info.owner + '.' + info.name : info.name
    const profile: Profile = {
      version: 1, id, name: info.name, span: spanOf(path), kind: info.kind,
      static: info.isStatic, classField: info.classField, parentId: info.parentId, owner: info.owner,
      receiver: info.receiver, accesses: [], receiverCaptures: [], returns: [],
      behavior: {
        async: !!node.modifiers?.async, calls: [], writes: [], throws: [], awaits: [], branches: [], outputs: [],
      },
    }
    profiles.push(profile)
    const b: Behavior = profile.behavior
    const params = path + '/params/'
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
    const linked = facts.links.length > 0
    const rootName = (e: Node | undefined) => e?.kind === 'ref' ? e.name : e?.kind === 'member' ? e.parts?.[0] : undefined
    const byName = (name: string | undefined) => !!name && (name === 'this' || (paramNames.has(name) && !locals.has(name)))
    const nodeAt = (at: string): Node | undefined => {
      let n: any = unit.ir
      for (const k of at.split('/').slice(1)) n = n?.[k]
      return n
    }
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
        const name = calleeOf(e)
        const method = name.split('.').at(-1) ?? ''
        if (name === 'Object.fromEntries') return 'map'
        if (name === 'JSON.parse' || name === 'JSON.stringify') return 'transform'
        if (e.callee?.kind === 'member') {
          if (method === 'map' && e.args.length) return 'map'
          if (TRANSFORM.test(method)) return 'transform'
          if (BOOLEAN.test(method)) return 'boolean'
          if (SELECT.test(method)) return 'selection'
          if (name.startsWith('Math.')) return 'arithmetic'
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

    // Walk statements and expressions. Nested callables get their own profile.
    function visit(n: unknown, at: string, cond: boolean) {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) return n.forEach((x, i) => visit(x, at + '/' + i, cond))
      const x = n as Node
      if (x.kind === 'lambda') {
        callable(x, at, {
          name: '<anonymous>', kind: 'arrow', owner: info.owner, isStatic: false,
          classField: false, parentId: id, receiver: 'lexical',
        })
        return
      }
      if (x.op === 'define' && x.init?.kind === 'lambda' && (x.kind === 'constant' || x.kind === 'variable')) {
        callable(x.init, at + '/init', {
          name: x.name, kind: 'arrow', owner: info.owner, isStatic: false,
          classField: false, parentId: id, receiver: 'lexical',
        })
        return
      }
      if (x.op === 'define' && ['function', 'method', 'getter', 'setter', 'constructor'].includes(x.kind)) {
        callable(x, at, {
          name: x.name, kind: x.kind, owner: info.owner, isStatic: false,
          classField: false, parentId: id, receiver: 'own',
        })
        return
      }
      if (x.kind === 'opaque' || x.op === 'opaque') {
        if (x.syntax === 'AwaitExpression') b.awaits.push(spanOf(at))
        if (x.syntax === 'ThrowStatement') b.throws.push(spanOf(at))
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
      if (source !== 'parameter' && info.receiver === 'lexical') profile.receiverCaptures.push(spanOf(op.at))
      profile.accesses.push({ source, path: op.name, action: op.action as Access['action'], span: spanOf(op.at) })
    }
  }

  function walkDeclarations(nodes: Node[], base: string, owner: string | null) {
    nodes.forEach((n, i) => {
      const at = `${base}/${i}`
      if (n.op !== 'define') return
      const isStatic = !!n.modifiers?.static
      if (n.kind === 'class') return walkDeclarations(n.members ?? [], at + '/members', n.name)
      if (['function', 'method', 'constructor', 'getter', 'setter'].includes(n.kind) && Array.isArray(n.body)) {
        return callable(n, at, {
          name: n.kind === 'constructor' ? 'constructor' : n.name, kind: n.kind, owner, isStatic,
          classField: false, parentId: null, receiver: 'own',
        })
      }
      if (n.init?.kind === 'lambda') {
        callable(n.init, at + '/init', {
          name: n.name, kind: 'arrow', owner, isStatic, classField: n.kind === 'property',
          parentId: null, receiver: 'lexical',
        })
      }
    })
  }
  walkDeclarations(unit.ir.body, '/body', null)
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
