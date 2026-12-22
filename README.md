# Recognizer

**Multi-role prototype** · Local TypeScript analysis with ten independent, deterministic role rules and 156 review cases.

Recognizer distinguishes how a function is declared from how it uses its receiver and parameters. Run it on a single TypeScript file or pass a hand-written profile to the classifier. The analyzer never executes the input. No LLM, server, database or Pointer installation is required.

## Try it

Use Node.js 22.18+ on the 22.x line or Node.js 24+ with native TypeScript stripping enabled. From the repository root run

```sh
npm ci
npm run analyze
npm run report
npm test
```

The default demo reads [examples/labels.ts](examples/labels.ts). The report checks the original 12 formatter fixtures, then summarizes all ten rules against the catalog suggestions. The tests include type checking, profile-only rules, extraction and CLI checks.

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
console.log(result.decisions.filter(d => d.verdict === 'supported').map(d => d.role))
// ['formatter', 'transformer']
```

## Review the function catalog

Run `npm ci` and `npm run serve`, then open [http://127.0.0.1:4173](http://127.0.0.1:4173). The review UI has no build step. The server binds to loopback and analyzes all fixtures once at startup. Restart it after editing the analyzer or catalog. Set `PORT` to change the port.

1. Pick a function. The highlighted lines identify the target even when a snippet includes other functions. **Show profile** reveals all facts and decisions. **Direct observations** lists accesses, writes, calls, throws, branches and awaits.
2. Each row compares a rule with your answer. Select a role name to inspect its evidence. Dashed answers are editorial suggestions, solid answers are saved votes. Suggestions and review notes never enter the classifier.
3. Choose **Yes**, **No** or **Unsure** to save an individual answer. **Confirm profile & next** accepts the remaining suggestions and preserves your edits. **Skip** leaves outstanding answers open. Notes autosave separately.
4. Use **Opposite answers** for direct Yes/No differences. **Rule vs. suggestion** also includes uncertainty. The role filter focuses on cases where the rule, suggestion or your answer is Yes or Unsure. The count at the top tracks fully reviewed profiles.
5. **Export feedback** saves a v2 JSON file. **Export this case** saves one case. Imports accept v1 and v2, adding missing role votes without replacing local decisions or local notes. Export before clearing browser data or switching browsers, hostnames or ports.

Existing formatter votes retain their original case keys. They appear in **Partial reviews** as one of ten decisions. Original notes stay in the review field. Editorial comments appear separately under **Suggested interpretation**.

The original 48 cases are joined by 102 additional examples and six snapshots from Recognizer itself. See [the extended catalog](catalog/roles.json). A leading question mark in a label list means Unsure. Omitted labels are proposed No. The working labels are deliberately debatable. This is a development corpus with related examples, so agreement with suggestions cannot establish accuracy.

## Reading a result

Each callable has a serializable **profile** and a **decisions** array. Each rule returns supported, rejected or undecided with a reason and available evidence spans. The original **decision** field remains the formatter result. Use `classifyRoles(profile)` from `./src/roles.ts` to rerun all ten rules on a saved profile without loading TypeScript.

| Role | Main positive signal | Example limitation |
| --- | --- | --- |
| Formatter | String composition from parameters or receiver data | Cache keys and URLs can look like display text |
| Predicate | Boolean condition without direct writes or throws | A boolean field may be an accessor |
| Validator | A branch throws | Returning errors instead of throwing may be missed |
| Selector | Field or element selection | Indirect lookup contracts may be unknown |
| Mapper | Projection into a new record or a collection map | Loop implementations can be missed |
| Factory | Direct construction of a fresh value or callable | Fresh records may also be mappings |
| Calculator | Arithmetic or a Math call | Numeric reductions can be opaque |
| Delegator | One forwarded call | A wrapper may add implicit behavior |
| Transformer | Mapping, formatting or a recognized conversion on a known standard receiver | Method names alone never count |
| Orchestrator | Multiple coordinated calls | Branches and nested calls require context |

Roles overlap. A formatter can also be a transformer. The original formatter rule is intentionally conservative about unsupported expressions. No direct writes does not establish purity, and the absence of a matching pattern is only a rule result. Architectural placement and developer preferences remain separate from this experiment.

The profile describes direct syntax. A nested arrow gets its own profile and the enclosing callable records the receiver capture separately. An ordinary nested function has its own receiver. The `receiver` field describes binding, while `accesses` and `receiverCaptures` show actual observed use. IDs and spans refer to the current source, with zero-based UTF-16 offsets and exclusive ends.

**Limits** · Single .ts input, no imported files, standard library resolution or project settings. Syntax errors fail the run. Semantic diagnostics are not validated. Analysis covers explicit returns, direct parameter references and common direct accesses. Local aliases, indirect effects, captured outer parameters, complex destructuring and control-flow reachability are outside this prototype. Absence of a recorded access cannot prove a refactor safe. Utility classification, personalization and planned functions remain future experiments.

See the [development plan](docs/plan.md) for role definitions, developer preferences, evaluation criteria and milestones.

## Classify through Lira (experimental)

[Lira](https://github.com/mmilad/lira) reads TypeScript, Python or Lira into one language-independent IR and reports facts about it: reads, writes, calls, forwarded arguments, binding links, expression types and source spans. `src/lira.ts` builds the same profiles from those facts, so the ten role rules work without the TypeScript checker and for any language Lira reads.

```js
import { analyzeWithLira } from './src/index.ts'

const { results } = await analyzeWithLira({ from: 'py', source: 'def full_name(first: str, last: str) -> str:\n    return first + " " + last\n' })
console.log(results[0].decisions.filter(d => d.verdict === 'supported').map(d => d.role))
// ['formatter', 'transformer']
```

Use `from: 'ts'`, `'py'` or `'lira'`. TypeScript input sets Lira's `externals` option by default, so snippets may name types and functions defined elsewhere. `profilesFromLira(unit, facts)` takes Lira's JSON unit and facts documents directly and has no runtime dependency on Lira. Lira is pinned to a commit in package.json.

Both adapters identify a callable as `name@start`, its name and the start offset of its span, so two callables with the same name stay distinct. A lexical arrow's receiver use is recorded in `receiverCaptures` of each enclosing callable up to the nearest ordinary one, in both adapters.

Run `npm run compare:lira` to compare both adapters on the 156 catalog cases. The Lira profile must have the same ID as the TypeScript target, or the same name and an overlapping span. Missing, ambiguous and unreadable targets are counted separately and never replaced by a same-name guess. With these same rules, the old Lira pin `93d908a` located 150/156 targets and agreed on all ten verdicts in 126/156 cases. The new exact `91514bb` pin locates 153/156 and agrees on 132/156, with one direct opposite verdict (delegation through spread forwarding). This measures agreement, not accuracy. Python facts carry no binding links yet, so Python parameters are matched by name. Lira's Python reader models a `def` only when every parameter and the result are annotated and the definition contains no comment. Otherwise the whole definition stays opaque and yields no profile. Member calls such as `svc.test(x)` stay opaque text in Python.

Opaque text appears as `behavior.opaque` with the number of call sites and whether a write or throw cannot be ruled out. String, template and regular expression literals and nested callable bodies are excluded. Opaque parameters are included, since a default value runs on each call. Text that is missing, in an unknown language or cannot be read to its end, such as an unterminated string, is marked `unread` and counts as any number of calls plus a possible write. Implicit effects that the visible profile ignores as well, such as getters, operator overloading and iteration protocols, are not counted. A structured Lira `await` on one direct call returns that call's result, as in the TypeScript adapter. An opaque `await` stays unknown. A predicate becomes undecided when opaque text could hide a write, a delegator when it could hide a second or the forwarded call, and an orchestrator when hidden calls could complete a workflow. A visible write, a second visible call or visible coordination still decides.

Method names count only on a receiver of the matching standard type, known from a literal, a type annotation, a local type alias or a standard namespace that the source does not rebind. `rows.map(f)` on `rows: Row[]` is a collection map. `catalog.map(id)` on a lookup interface, `svc.test(x)` returning text and `svc.map(x)` on an unknown external are ordinary calls. `user.roles.includes(x)` on an unresolved `User` type is therefore no longer a predicate.

See the [whole-file corpus review](docs/corpus-review.md) for real TypeScript and Python files with hand-judged roles. Third-party files are pinned to an upstream commit and git blob hash with their license notices. Run `npm run corpus:verify` to check the copies, `npm run review:corpus` for coverage and verdicts per adapter and language, and `npm run gaps:corpus` for minimal repros of coverage gaps.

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

The first ten rules allow overlap. A boolean return supports a predicate hypothesis, but a function that writes to storage and returns a success flag needs different treatment.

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

Track precision, recall and abstentions per role against reviewed examples. Keep related variants in the same split to prevent near-duplicates from inflating benchmark results. The local review UI shows source, profile, evidence and suggestions side by side. Future work can turn confirmed regressions into fixtures.

## Delivery order

1. **Existing functions (M1 prototype available)** — Reproduce the observations above and test one formatter rule on both source and hand-written profiles.
2. **Compare approaches** — Expand the reviewed corpus and role definitions. Compare classifiers on the same fixtures.
3. **Investigate gaps** — Use failures to prioritize deeper behavior analysis or configurable developer preferences. Preserve a reproducible baseline.
4. **Planned functions** — Evaluate structured intent with incomplete evidence and check the eventual implementation.
5. **Integration and experiments** — Evaluate Pointer integration, additional languages and conventional trained classifiers independently.

The [development plan](docs/plan.md) defines the exit criteria for each experiment.

## Project language

Use English for code, comments, examples, tests, documentation and all text in the review UI. Reviewers can write feedback in any language.
