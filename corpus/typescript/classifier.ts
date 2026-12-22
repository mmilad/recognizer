// Offsets are UTF-16 code units in the original source, end exclusive.
export type Span = { start: number; end: number }
export type ReturnShape = 'string-composition' | 'projection' | 'constant' | 'other' | 'unknown'
export type ReturnFact = {
  span: Span
  shape: ReturnShape
  input: boolean | 'unknown'
}
export type FormatterInput = {
  version: 1
  returns: ReturnFact[]
}
export type Decision = {
  role: 'formatter'
  rule: 'formatter/v1'
  verdict: 'supported' | 'rejected' | 'undecided'
  evidence: Span[]
  counterevidence: Span[]
  missing: string[]
  reason: string
}

// This rule considers explicit return expressions only. It never uses names.
export function classify(profile: FormatterInput): Decision {
  if (profile.version !== 1) throw new Error('Unsupported profile version')
  const evidence: Span[] = []
  const counterevidence: Span[] = []
  const missing: string[] = []
  if (!profile.returns.length) missing.push('No observed return expression')
  for (const { span, shape, input } of profile.returns) {
    if (shape === 'unknown') missing.push('Unresolved return at offset ' + span.start)
    else if (shape !== 'string-composition' || input === false) counterevidence.push(span)
    else if (input === 'unknown') missing.push('Unresolved input at offset ' + span.start)
    else evidence.push(span)
  }
  const common = { role: 'formatter', rule: 'formatter/v1', evidence, counterevidence, missing } as const
  if (missing.length || (evidence.length && counterevidence.length)) {
    return { ...common, verdict: 'undecided', reason: missing.length
      ? 'Return evidence is incomplete' : 'Return expressions disagree' }
  }
  return evidence.length
    ? { ...common, verdict: 'supported', reason: 'Builds a string from input or receiver data' }
    : { ...common, verdict: 'rejected', reason: 'No observed input-based string composition' }
}
