import { classify, type Decision, type Span, type FormatterInput } from './classifier.ts'

export type Output =
  | 'boolean'
  | 'boolean-literal'
  | 'arithmetic'
  | 'string'
  | 'map'
  | 'mapped-record'
  | 'record'
  | 'array'
  | 'new'
  | 'selection'
  | 'identity'
  | 'transform'
  | 'function'
  | 'constant'
  | 'call'
  | 'void'
  | 'unknown'
// A construct an adapter kept without modeling it, such as Lira's opaque IR.
// `calls` counts call sites that cannot be ruled out and `writes` whether a
// write or throw cannot be ruled out, both outside nested callables.
// `unread` means the construct could not be read at all: any number of calls
// and a write or throw stay possible, whatever `calls` says.
export type Opaque = { span: Span; syntax: string; calls: number; writes: boolean; unread?: true }
export type Behavior = {
  async: boolean
  calls: { callee: string; span: Span; forwards: boolean; soleStatement: boolean; inCondition: boolean }[]
  writes: Span[]
  throws: Span[]
  awaits: Span[]
  branches: Span[]
  outputs: { kind: Output; span: Span }[]
  // Omitted when the adapter modeled every construct of the callable.
  opaque?: Opaque[]
}
export const roles = [
  'formatter',
  'predicate',
  'validator',
  'selector',
  'mapper',
  'factory',
  'calculator',
  'delegator',
  'transformer',
  'orchestrator',
] as const
export type Role = (typeof roles)[number]
export type RoleDecision = Omit<Decision, 'role' | 'rule'> & { role: Role; rule: string }

export function classifyRoles(
  profile: FormatterInput & { behavior: Behavior },
): [Decision, ...RoleDecision[]] {
  const formatter = classify(profile)
  const { outputs, calls, throws, writes, branches, awaits, opaque = [] } = profile.behavior
  const within = (outer: Span, inner: Span) => outer.start <= inner.start && outer.end >= inner.end
  const all = (...kinds: Output[]) => outputs.length > 0 && outputs.every((o) => kinds.includes(o.kind))
  const any = (...kinds: Output[]) => outputs.some((o) => kinds.includes(o.kind))
  const uncertain = any('call', 'unknown')
  const ranges = outputs.map((o) => o.span)
  const plain = !writes.length && !throws.length
  const boolean = all('boolean', 'boolean-literal') && (any('boolean') || branches.length > 0)
  const mapping = all('mapped-record', 'map')
  const forwards =
    calls.length === 1 &&
    calls[0]!.forwards &&
    (all('call') || calls[0]!.soleStatement) &&
    plain &&
    !branches.length
  const steps = calls.filter(
    (c) => !c.inCondition && !throws.some((t) => t.start <= c.span.start && t.end >= c.span.end),
  )
  // Unmodeled constructs may hide effects. Visible evidence still decides:
  // a visible write rejects a predicate whatever the opaque parts contain.
  const hiddenWrite = opaque.some((o) => o.writes || o.unread)
  const steering = opaque.filter((o) => !throws.some((t) => within(t, o.span)))
  // An unread construct may hide any number of calls.
  const hiddenCalls = steering.some((o) => o.unread)
    ? Number.POSITIVE_INFINITY
    : steering.reduce((n, o) => n + o.calls, 0)
  const passThrough = outputs.every((o) => ['call', 'unknown', 'void'].includes(o.kind))
  const mayDelegate =
    hiddenCalls > 0 && plain && !branches.length && (forwards || (!calls.length && passThrough))
  const coordinating =
    steps.length >= 2 &&
    (awaits.length >= 2 ||
      branches.length > 0 ||
      steps.some((c) => c.callee === 'Promise.all') ||
      (new Set(steps.map((c) => c.callee)).size > 1 &&
        steps.every(
          (c) =>
            !steps.some(
              (parent) => parent !== c && parent.span.start <= c.span.start && parent.span.end >= c.span.end,
            ),
        )))
  // Explicit async coordination is evidence even when its return is opaque.
  // Mere calls plus a branch are weaker: their result may be one calculation.
  const opaqueReturn = opaque.some((o) => o.syntax === 'ReturnStatement')
  const explicitCoordination = awaits.length >= 2 || steps.some((c) => c.callee === 'Promise.all')
  const ambiguousCoordination = coordinating && opaqueReturn && !explicitCoordination
  function decide(
    role: Role,
    match: boolean,
    reason: string,
    against: string,
    spans = ranges,
    unknown = uncertain,
    why = 'More information about the returned value or call contract is needed.',
  ): RoleDecision {
    const verdict = match ? 'supported' : unknown ? 'undecided' : 'rejected'
    const missing = verdict === 'undecided' ? [why] : []
    return {
      role,
      rule: role + '/v1',
      verdict,
      reason: match ? reason : (missing[0] ?? against),
      evidence: match ? spans : [],
      counterevidence: verdict === 'rejected' ? spans : [],
      missing,
    }
  }
  return [
    formatter,
    decide(
      'predicate',
      boolean && plain && !hiddenWrite,
      'Returns a boolean condition without a visible write or throw.',
      'No consistent boolean test, or a write or throw was observed.',
      ranges,
      plain && (uncertain || (boolean && hiddenWrite)),
      boolean && plain && hiddenWrite && !uncertain
        ? 'An unmodeled construct could hide a write or throw.'
        : undefined,
    ),
    decide(
      'validator',
      throws.some((t) => branches.some((b) => b.start <= t.start && b.end >= t.end)),
      'A branch throws an exception. Check whether it enforces a precondition.',
      'No conditional throw was found.',
      [...branches, ...throws],
      boolean && plain,
    ),
    decide(
      'selector',
      all('selection'),
      'Reads a field or element without rebuilding it.',
      'Does not consistently return an existing field or element.',
    ),
    decide(
      'mapper',
      mapping,
      'Projects fields into a new record or maps a collection.',
      'No consistent field projection or collection map.',
    ),
    decide(
      'factory',
      all('new', 'record', 'function', 'array'),
      'Constructs a fresh value or callable.',
      'No direct construction of a fresh value outside field mapping.',
    ),
    decide(
      'calculator',
      all('arithmetic'),
      'Returns the result of arithmetic or a Math operation.',
      'No consistent numeric computation.',
    ),
    decide(
      'delegator',
      forwards && !hiddenCalls,
      'Forwards a single call without an observed transformation.',
      'No single unchanged forwarding call.',
      calls.map((c) => c.span),
      mayDelegate,
      forwards ? 'An unmodeled construct could hide a second call.' : 'An unmodeled construct could hide the forwarded call.',
    ),
    decide(
      'transformer',
      mapping || all('transform') || formatter.verdict === 'supported',
      'Changes the representation of input data.',
      'No recognized representation change.',
      ranges,
      uncertain || any('string', 'map', 'transform', 'mapped-record'),
    ),
    decide(
      'orchestrator',
      coordinating && !ambiguousCoordination,
      'Coordinates multiple calls across steps, branches or awaits.',
      'No evidence of multiple coordinated operations.',
      steps.map((c) => c.span),
      steps.length >= 2 || (hiddenCalls > 0 && steps.length + hiddenCalls >= 2),
      ambiguousCoordination
        ? 'An unmodeled return could change how these calls contribute to the result.'
        : steps.length >= 2 ? undefined : 'An unmodeled construct could hide coordinated calls.',
    ),
  ]
}
