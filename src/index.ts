import { extractProfiles } from './adapter.ts'
import { classify } from './classifier.ts'

export { extractProfiles, classify }
export type { Profile } from './adapter.ts'
export type { FormatterInput, ReturnFact, Decision, Span } from './classifier.ts'

export function analyze(source: string) {
  return extractProfiles(source).map(profile => ({ profile, decision: classify(profile) }))
}
