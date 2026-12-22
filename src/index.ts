import { extractProfiles } from './adapter.ts'
import { classifyRoles } from './roles.ts'
export { classifyRoles, roles } from './roles.ts'
export type { Role, RoleDecision, Behavior, Opaque } from './roles.ts'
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

export { profilesFromLira, profilesWithLira } from './lira.ts'
export type { LiraFacts, LiraUnit, LiraSource } from './lira.ts'

// Classify through Lira's language-independent IR. Accepts TypeScript, Python or Lira.
export async function analyzeWithLira(input: import('./lira.ts').LiraSource) {
  const { profilesWithLira } = await import('./lira.ts')
  const { profiles, issues } = await profilesWithLira(input)
  return {
    issues,
    results: profiles.map(profile => {
      const decisions = classifyRoles(profile)
      return { profile, decision: decisions[0], decisions }
    }),
  }
}
