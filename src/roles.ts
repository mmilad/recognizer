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
export type Behavior = {
  async: boolean
  calls: { callee: string; span: Span; forwards: boolean; soleStatement: boolean; inCondition: boolean }[]
  writes: Span[]
  throws: Span[]
  awaits: Span[]
  branches: Span[]
  outputs: { kind: Output; span: Span }[]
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
  const { outputs, calls, throws, writes, branches, awaits } = profile.behavior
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
  function decide(
    role: Role,
    match: boolean,
    reason: string,
    against: string,
    spans = ranges,
    unknown = uncertain,
  ): RoleDecision {
    const verdict = match ? 'supported' : unknown ? 'undecided' : 'rejected'
    const missing =
      verdict === 'undecided' ? ['More information about the returned value or call contract is needed.'] : []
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
      boolean && plain,
      'Returns a boolean condition without a visible write or throw.',
      'No consistent boolean test, or a write or throw was observed.',
      ranges,
      uncertain && plain,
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
      forwards,
      'Forwards a single call without an observed transformation.',
      'No single unchanged forwarding call.',
      calls.map((c) => c.span),
      false,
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
      coordinating,
      'Coordinates multiple calls across steps, branches or awaits.',
      'No evidence of multiple coordinated operations.',
      steps.map((c) => c.span),
      steps.length >= 2,
    ),
  ]
}
