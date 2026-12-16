# Recognizer

**Design proposal · Planning only**

Recognizer will analyze functions locally and explain which roles they may play. The first target is existing TypeScript code. Later, the same classifier should help evaluate proposed functions before anyone writes their bodies.

The analysis must work without an LLM. Start with deterministic rules. Evaluate a conventional classifier only once a labeled corpus makes comparison possible.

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

## Independent analysis pipeline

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

1. **Existing functions** — Reproduce the observations above and test one formatter rule on both source and hand-written profiles.
2. **Compare approaches** — Expand the reviewed corpus and role definitions. Compare classifiers on the same fixtures.
3. **Investigate gaps** — Use failures to prioritize deeper behavior analysis or configurable developer preferences. Preserve a reproducible baseline.
4. **Planned functions** — Evaluate structured intent with incomplete evidence and check the eventual implementation.
5. **Integration and experiments** — Evaluate Pointer integration, additional languages and conventional trained classifiers independently.

The [development plan](docs/plan.md) defines the exit criteria for each experiment.
