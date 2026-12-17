# Recognizer development plan

**Status** · M1 is complete. M2 now includes ten deterministic role rules, 156 review cases, the multi-role UI and a report. Human review and comparison against alternative approaches are pending. Run `npm run report` to inspect the original paired examples and current role counts. This document defines the first experiment and the conditions for changing course. The README gives the overview.

## What we want to learn

Can a local analyzer distinguish how a function is declared, what it depends on and which roles it plausibly serves? Can two developers interpret the same function differently while agreeing on the underlying observations?

Start with existing TypeScript functions. Reuse the resulting evidence model later for structured design requests. Keep placement, automated edits and judgments about code quality outside the first experiment. Recognizer has no runtime dependency on Pointer, a database, a server or an LLM.

## Decisions for the first experiment

| Decision | Initial choice | Revisit when |
| --- | --- | --- |
| Source analysis | Node.js, TypeScript Compiler API, in-memory fixtures | An adapter misses a required fact or dominates measured costs |
| Classification | Deterministic rules, multiple roles, explicit abstention | Error analysis identifies conflicting signals that weighting might resolve |
| Developer preferences | One published baseline with versioned definitions | Reviewers disagree on the same evidence in repeatable ways |
| Evaluation | Paired examples and a small local runner | A second approach needs a fair comparison or the corpus grows |
| User interface | Fixture reports first, local playground after the first end-to-end run | Reviewing failures by hand slows iteration |

Keep the source cases, review history and evaluation protocol independent of the algorithm. Profiles can evolve. Version their schema and regenerate derived observations from source when semantics change. Preserve old run manifests. Mark incompatible comparisons explicitly. Avoid a general plugin framework until a second implementation exposes a real boundary.

## Boundaries and evidence

- **Adapter** maps source to callable identities and observations. Compiler objects stay inside the adapter. Use source spans and a fixture-local identifier to connect evidence to the code.
- **Profile** stores declaration form, enclosing scope, receiver access, parameter paths, reads, writes, forwarding and unresolved operations. Distinguish direct use, nested capture and effects reached through calls. Each fact carries scope and origin.
- **Classifier** consumes serializable profiles. For each supported role, return supported, rejected or undecided with rule ID, evidence references, counterevidence and missing prerequisites. Unsupported roles remain unevaluated. Multiple roles may coexist.
- **Review** consumes classifications plus design constraints. A method without a direct receiver read can still implement an interface. No role by itself justifies a refactor.

A negative observation requires complete coverage of the stated scope. For an unresolved call, record the call and leave its effects unknown. A callback capturing an instance creates a dependency even if the outer function never reads a field directly. Distinguish capturing the receiver from executing the callback.

## First role definitions

These are deliberately narrow operational definitions. Each rule needs a positive case, a counterexample and a case with insufficient evidence.

| Role | Supporting evidence | Counterexample or limit |
| --- | --- | --- |
| Formatter | Constructs a display string from input values and literal text | Returning a stored string alone is insufficient |
| Predicate | Returns a boolean condition over inputs | A recorded write followed by a success flag conflicts with this definition |
| Mapper | Constructs a new record by projecting fields from an input | Returning the original record unchanged offers no projection evidence |
| Delegator | Forwards arguments to one call and returns its result unchanged | Postprocessing the result conflicts with direct delegation |
| Utility candidate | Independent inputs and evidence of use across unrelated contexts | Primitive types and absence of direct receiver use alone leave this undecided |

Start with formatter. Add the next three after the first end-to-end test. Use utility as a test of uncertainty until context is available. Record unexplained failures before adding features. A score measures rule agreement unless separately calibrated.

## Developer preferences

The baseline itself reflects design choices. Publish and version them. Later, evaluate a named developer profile alongside the baseline on the same observations. Start with explicit settings, such as allowed evidence for a role or a minimum score for a weighted rule. Defaults apply to omitted settings. Reject invalid settings and unknown rule IDs. Keep personal profiles local unless explicitly shared.

For example, consider a function that converts a domain record to a display label and has no receiver dependency. One developer may reserve “utility” for cross-domain helpers. Another may accept a domain-specific helper with demonstrated reuse within a single feature. Both may classify it as a formatter. Report which criterion changed the utility decision and show the unchanged evidence.

- Preferences may change a role decision or its ranking. They cannot change observed writes, invent missing evidence or turn unknown effects into proven purity.
- Keep a separate preference for advice such as favoring standalone functions. Choosing a coding style should never relabel the declaration.
- Store reviewer disagreements as individual judgments with rationale. Later, opt-in feedback may suggest profile adjustments. Require review before activating them and keep the previous version reproducible.
- Acceptance test: run baseline, personal profile, then baseline again. Observations must match across runs. Only configured decisions may differ. Both baseline results must match exactly apart from timing metadata.

## Milestones and exit criteria

### M1 · A complete small experiment

1. Write paired source fixtures for the README example, a standalone equivalent, a static method, an arrow capturing the receiver and a nested function with its own receiver. Include a negative formatter case and an unresolved return value.
2. Define the smallest profile that can explain these examples. Write the formatter rule against hand-authored profiles before connecting the compiler.
3. Extract direct observations and lexical captures. Connect the rule to the adapter. Emit a local report with expected and actual decisions and the relevant source spans.

**Exit** — Reproduce the README observations, distinguish receiver binding from declaration form, and show positive, negative and undecided formatter cases. Run classifier tests without loading the compiler or Pointer. Repeat the run with identical semantic results. No general data-flow engine is required.

### M2 · Compare approaches

Grow toward 30–50 reviewed examples across the five roles. Include renamed variants, misleading names, side effects, out-of-scope calls and conflicting roles. Add a lightweight playground for inspecting and saving cases. Compare deterministic and weighted rules on identical profiles if the error analysis justifies it.

**Exit** — Publish per-role counts, representative errors and a decision to retain, revise or replace the baseline. This small corpus is for finding failure modes. It cannot establish general accuracy.

### M3 · Resolve specific gaps

Choose the next experiment from M2 failures. Options include alias tracking for parameter writes, call summaries for indirect effects, recursion with conservative unknowns, or developer profiles for disagreements over definitions. Add paired regression cases before each change. Explore filter and projection patterns across loops and method chains without assuming behavioral equivalence.

**Exit** — Demonstrate which previously unexplained cases changed and inspect regressions. Keep only changes with a documented benefit relative to their cost.

### M4 · Evaluate proposed functions

Accept structured requirements such as intended role, inputs, return type and forbidden effects. Keep requirements separate from observations. A requested formatter label must never count as evidence for itself. Report compatible choices, conflicts and missing information. Compare the implementation with the original requirements once source exists.

**Exit** — For a planned formatter with forbidden writes, show that an absent body leaves compliance unknown, a detected write violates the constraint and a fully covered write-free case satisfies it within the reported scope.

### Later experiments

Pointer may consume results or supply compatible profiles. Consider project conventions, other languages, new code units and classical supervised models separately. Add a trained classifier only with sufficient reviewed data and a held-out evaluation. File placement requires the reason for the change and belongs to a later consumer decision.

## Evaluation protocol

1. Assign stable case IDs, family IDs and target callables. Keep source observations, role judgments and personal expectations separate. Mark roles required, forbidden, optional or unreviewed. Preserve disputes without forcing consensus.
2. Test extraction against reviewed facts, classification against hand-authored profiles and the whole pipeline against source. This distinguishes bad observations from bad rules.
3. For each role, count supported required cases as true positives, supported forbidden cases as false positives and required cases rejected or undecided as missed positives. Report precision, recall, undecided counts and decision coverage on required and forbidden labels. Show undefined ratios as unavailable. Exclude optional, disputed and unreviewed labels from baseline scoring and report their counts.
4. Keep related variants in one split. Use development examples for tuning. Once a held-out set exists, freeze it before comparison and record any exposure. Compare personalized results against the relevant reviewer separately.
5. Record corpus revision, split, compiler options, tool versions, profile schema, classifier and preference versions, and any random seed. Measure extraction and classification separately under the same conditions. Compare alternative representations end-to-end on the same source cases.

## Planning review

The initial roadmap put deep behavior analysis before any role could be tested. M1 now tests a single role immediately. The first benchmark only needs a fixture runner. The playground and additional algorithms can follow measured needs. A shared profile enables controlled comparisons while source fixtures allow a future representation change.

Budget M1 provisionally at 3–5 developer days for in-memory TypeScript examples and a local report. The earlier 2–4 week MVP estimate includes M1 and a limited M2. Re-estimate after M1 using actual fixture review time and unresolved cases. Deep interprocedural analysis, personalization and training are outside that estimate.

No choice about training, preference storage format, project conventions or placement blocks M1. Before M2 scoring, review the first disputed examples and freeze the role definitions for that run. Before personalization, decide which disagreements should become configurable and which belong solely to design advice.
