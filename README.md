# Recognizer

**M1 proof of concept** · Local TypeScript function analysis, with a single deterministic formatter rule.

Recognizer distinguishes how a function is declared from how it uses its receiver and parameters. Run it on a single TypeScript file or pass a hand-written profile to the classifier. The analyzer never executes the input. No LLM, server, database or Pointer installation is required.

## Try it

Use Node.js 22.18+ on the 22.x line or Node.js 24+ with native TypeScript stripping enabled. From the repository root run

```sh
npm ci
npm run analyze
npm run report
npm test
```

The default demo reads [examples/labels.ts](examples/labels.ts). The report compares reviewed expectations with observed accesses, source spans and formatter decisions. The tests include type checking, profile-only rules, extraction and CLI checks.

```sh
npm run analyze -- path/to/file.ts
npm run --silent analyze -- path/to/file.ts --json
npm run test:classifier
```

Use `-` as the file argument to read stdin. To try the rule in isolation, import `classify` from `./src/classifier.ts`. That entry point has no runtime imports. To analyze source in a local script use

```js
import { analyze } from './src/index.ts'

const [result] = analyze('const greet = (name: string) => "Hi " + name')
console.log(result.profile.accesses)
console.log(result.decision.verdict) // supported
```

## Review the function catalog

Run `npm ci` and `npm run serve`, then open [http://127.0.0.1:4173](http://127.0.0.1:4173). The review UI has no build step. The server binds to loopback and analyzes all fixtures once at startup. Restart it after editing the analyzer or catalog. Set `PORT` to change the port.

- Pick a case in the left column. The highlighted lines mark the target function. **Show profile** reveals the full observations and decision.
- Compare the proposed human label with the current formatter rule. A diamond marks a disagreement. Use **Mismatches** to review those cases first.
- Each of the original 48 cases has a proposed answer and an editable comment. These are prewritten suggestions. The classifier never reads them. The working definition of formatter here is a function that makes a presentation choice for a reader.
- **Confirm & next** saves the answer and comment and advances to the next open case in the current filter. Choose **Yes**, **No** or **Unsure** to save an answer directly. Changing the suggested answer drops the untouched suggested comment. Edited comments are saved locally as you type. Comments alone leave the case open.
- **Next unreviewed case** skips without accepting. Use **Suggestion vs. expected** to focus on differences from the original catalog labels, or **Unsure suggestions** for cases that need context. Existing reviews take priority. Expand **Suggested answer** to compare.
- Unconfirmed suggestions do not count toward progress and are excluded from exports. A case version change hides its stale suggestion.
- **Export feedback** downloads all current reviews. **Export this case** downloads only the selected review. The JSON includes source snippets, expected and actual decisions, votes and notes. Share it manually or use **Import** in another browser.

Feedback stays in local storage for this browser, host and port. Export before clearing browser data or changing the code or classifier. Imports skip existing local reviews and incompatible case versions. Reviews never change the rule or the fixture expectations.

The catalog combines the 12 regression cases with 36 exploratory examples in [catalog/fixtures.mjs](catalog/fixtures.mjs). The additional labels are hypotheses for discussion. Differences are deliberately visible and do not fail the regression suite. The catalog is too small and selective to estimate accuracy.

## Reading a result

- **supported** means the observed returns compose a string using a parameter or receiver, via a template or a string-typed `+`. This is a formatter candidate. Building a URL or query can have the same shape.
- **rejected** covers counterexamples such as directly returning a field, a constant or numeric addition.
- **undecided** covers insufficient evidence, including missing returns, opaque calls and mixed positive and negative returns.

The profile describes direct syntax. A nested arrow gets its own profile and the enclosing callable records the receiver capture separately. An ordinary nested function has its own receiver. The `receiver` field describes binding, while `accesses` and `receiverCaptures` show actual observed use. IDs and spans refer to the current source, with zero-based UTF-16 offsets and exclusive ends.

**Limits** · Single .ts input, no imported files, standard library resolution or project settings. Syntax errors fail the run. Semantic diagnostics are not validated. Analysis covers explicit returns, direct parameter references and common direct accesses. Local aliases, indirect effects, captured outer parameters, complex destructuring and control-flow reachability are outside this prototype. Absence of a recorded access cannot prove a refactor safe. Utility classification, personalization and planned functions remain future experiments.

See the [development plan](docs/plan.md) for role definitions, developer preferences, evaluation criteria and milestones.

## The first question

Can we tell the difference between a function that **is declared as a method** and one that **needs its instance**?

```ts
type User = { firstName: string, lastName: string }

class Labels {
  constructor(private prefix: string) {}

  fullName(user: User) {
    return `${user.firstName} ${user.lastName}`
  }

  label(user: User) {
    return this.prefix + this.fullName(user)
  }
}
```

| Observation | `fullName` | `label` |
| --- | --- | --- |
| Declaration | Instance method | Instance method |
| Direct receiver use | None | Reads `this.prefix`, calls `this.fullName` |
| Direct parameter use | Reads `firstName` and `lastName` | Forwards `user` |
| Candidate role | Formatter | Formatter |

The lack of direct receiver use makes `fullName` worth inspecting. It does not establish that the method can safely move, that property access is pure, or that a generic utility would be appropriate. An interface or an override could require the current shape. Choosing a file or module belongs to a later design decision that needs project context and the reason for the change.

## Target analysis pipeline

Build and test Recognizer in this repository. Pointer can consume it as a library. The core must run without Pointer, a database, a server or a network connection.

1. **Language adapter** — Start with the TypeScript Compiler API. Resolve declarations, symbols and types where possible. Keep compiler objects inside the adapter.
2. **Feature extraction** — Record observations with evidence, including source ranges and unresolved references. Track each callable separately, including nested callbacks.
3. **Function profile** — Expose serializable, versioned data that tests and other tools can construct directly.
4. **Classification** — Evaluate independent rules against profiles. Return zero or more roles with supporting evidence, counterevidence and missing information.
5. **Design review** — Let consumers compare the results with constraints such as public contracts, intended behavior and project conventions.

### What the profile should capture

| Dimension | Examples |
| --- | --- |
| Structure | Declaration kind, enclosing scope, static modifier, visibility, async and generator flags |
| Parameters | Types, property paths, reads, writes, forwarding, destructuring and escapes |
| State | Receiver, captured bindings, module state, globals and mutations |
| Behavior | Return expressions, branching, object creation, throws, calls and possible I/O |
| Context | Callers, callback registration, inherited contracts and referenced domain types |

Use `true`, `false` and `unknown` for boolean facts. Record the scope of each fact. A direct scan can establish that a body contains no assignments while the effects of a call remain unknown. Preserve the distinction between direct and transitive effects, and between observed facts and declared requirements.

### How roles should work

Start with a formatter rule, then add predicates, mappers and delegators. Allow overlap. A boolean return supports a predicate hypothesis, but a function that writes to storage and returns a success flag needs different treatment.

Treat **utility** as a separate architectural hypothesis. Compare a generic numeric clamp with a tax calculation that embeds a business rate. Both can take primitive inputs and avoid instance state. If the available evidence cannot distinguish them, report uncertainty. Rule scores express how well evidence matches a rule. Reserve probability claims for calibrated models.

## Test strategy

Keep three kinds of tests independent so failures can be traced to a specific step.

- **Source fixtures** pair small programs with expected observations.
- **Profile fixtures** exercise role rules without invoking the compiler.
- **End-to-end cases** check the roles and explanations produced from real code.

| Paired cases | Expected distinction |
| --- | --- |
| Standalone function and identical method body | Declaration changes, receiver use stays absent |
| Arrow capturing outer `this` and nested function with its own `this` | Attribute receiver use to the correct scope |
| Parameter field read and write through a local alias | Separate consumption from mutation |
| Known local write and unresolved external call | Preserve evidence of mutation in one case and uncertainty in the other |
| Generic helper and domain calculation with similar signatures | Avoid assigning utility status from the signature alone |

Track precision, recall and abstentions per role against reviewed examples. Keep related variants in the same split to prevent near-duplicates from inflating benchmark results. A local playground should eventually show the source, profile, rule evidence and expected labels side by side, with a way to save regressions as fixtures.

## Delivery order

1. **Existing functions (M1 prototype available)** — Reproduce the observations above and test one formatter rule on both source and hand-written profiles.
2. **Compare approaches** — Expand the reviewed corpus and role definitions. Compare classifiers on the same fixtures.
3. **Investigate gaps** — Use failures to prioritize deeper behavior analysis or configurable developer preferences. Preserve a reproducible baseline.
4. **Planned functions** — Evaluate structured intent with incomplete evidence and check the eventual implementation.
5. **Integration and experiments** — Evaluate Pointer integration, additional languages and conventional trained classifiers independently.

The [development plan](docs/plan.md) defines the exit criteria for each experiment.

## Project language

Use English for code, comments, examples, tests, documentation and all text in the review UI. Reviewers can write feedback in any language.
