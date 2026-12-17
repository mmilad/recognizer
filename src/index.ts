import { extractProfiles } from './adapter.ts'
import { classifyRoles } from './roles.ts'
export { classifyRoles, roles } from './roles.ts'
export type { Role, RoleDecision, Behavior } from './roles.ts'
export { classify } from './classifier.ts'
export { extractProfiles }
export type { Profile } from './adapter.ts'
export type { FormatterInput, ReturnFact, Decision, Span } from './classifier.ts'

export function analyze(source: string) {
  return extractProfiles(source).map(profile => {
    const decisions = classifyRoles(profile)
    return { profile, decision: decisions[0], decisions }
  })
}
