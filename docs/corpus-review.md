# Whole-file corpus review

**Status** · Corpus, hand labels and runner exist. Adapter results are not yet recorded. Run `npm run review:corpus -- --cases` and add the output below with the Lira commit and Node version.

The catalog contains short snippets written for the rules. This corpus checks the adapters on whole real files that were not written for Recognizer. It is deliberately small: 13 callables in three files. It can show failure modes. It cannot establish accuracy.

## Provenance

| File | Origin | License | Callables judged |
| --- | --- | --- | --- |
| [corpus/python/colorsys.py](../corpus/python/colorsys.py) | CPython 3.12.9 `Lib/colorsys.py`, copied from a local 3.12.9 installation | PSF License Version 2 with the BeOpen, CNRI and CWI terms, see [LICENSE](../corpus/python/LICENSE) and [NOTICE](../corpus/python/NOTICE) | 7 |
| [corpus/typescript/returns.ts](../corpus/typescript/returns.ts) | This repository, `src/returns.ts` at `5f0d9f08601e1e4acbedaf6ab42d8890fef202de` | First-party, same terms as the repository | 5 |
| [corpus/typescript/classifier.ts](../corpus/typescript/classifier.ts) | This repository, `src/classifier.ts` at the same commit | First-party, same terms as the repository | 1 |

**Licensing** · The PSF License requires that the PSF license agreement and its copyright notice stay with any copy. CPython ships the PSF terms together with the older BeOpen, CNRI and CWI agreements, and `colorsys.py` predates the PSF. `corpus/python/LICENSE` therefore holds section B of the CPython 3.12.9 `LICENSE.txt` verbatim, and `NOTICE` holds the copyright notice and the summary of changes the license asks for (none). The repository itself has no license file. Before publishing the repository, its owner should confirm that bundling a PSF-licensed file is acceptable, or replace it with a download step pinned to the upstream tag. The copy was not compared byte for byte with the upstream URL. The runner's SHA-256 allows that check.

Each file is copied without changes. The runner prints a SHA-256 of each file after normalizing CRLF to LF, so a later run can confirm it reviewed the same text. The TypeScript copies are frozen: later edits to `src/` do not change the corpus. Recognizer only parses these files. Nothing imports or executes them.

## Protocol

1. One reviewer read each file and wrote the labels, evidence and uncertainty in [corpus/manifest.json](../corpus/manifest.json) before running any adapter on it. The labels use the catalog syntax: a role name is Yes, `?role` is Unsure, an omitted role is No.
2. `npm run review:corpus` runs the TypeScript adapter on the TypeScript files and Lira on all three. Each judged callable is located by name and the line on which its span starts. A callable that is not found is counted as missing, more than one match as ambiguous, and a file Lira cannot read as unreadable.
3. Each of the ten decisions is compared with the hand label: same, softer (one side Unsure or undecided) or opposite (Yes against No).

## Hand-judged evidence

| Callable | Labels | Main evidence | Main uncertainty |
| --- | --- | --- | --- |
| `rgb_to_yiq` | calculator, transformer | Arithmetic into locals, returns `(y, i, q)` | The return names locals only. Local aliases are outside the profile. |
| `yiq_to_rgb` | calculator, transformer | Linear combination, six clamps, tuple return | Local reassignments may read as writes. |
| `rgb_to_hls` | calculator, transformer | `max`, `min`, division, branches | Two calls plus branches fit the orchestrator rule's structure. A Yes would be a false positive. |
| `hls_to_rgb` | calculator, transformer | Tuple of three `_v` calls | One computation, not orchestration or delegation. |
| `_v` | calculator | Piecewise interpolation | Two branches return a parameter unchanged, so "every return is arithmetic" fails. |
| `rgb_to_hsv` | calculator, transformer | As `rgb_to_hls` | Same orchestrator risk. |
| `hsv_to_rgb` | calculator, transformer | `int`, sector selection, six tuples | Falls off the end after the last `if`. |
| `span` | mapper, transformer, ?factory | New record from `node.end` and `node.getStart()` | `getStart` belongs to an unresolved imported type. |
| `unwrap` | ?selector | Loop peels wrapper nodes by reassigning the parameter | Loops are outside the rules. The reassignment reads as a write. |
| `literal` | predicate | Disjunction of an external type guard and kind comparisons | The guard's boolean result comes from the TypeScript API, which the single-file analysis cannot load. A name must not stand in for it. |
| `describeReturn` | factory | Every return builds a fresh `ReturnFact` record | Several helper calls and branches may match the orchestrator structure. Judged No. |
| `inputOf` | none | Three-valued result, recursion | Not a boolean predicate. No role fits. |
| `classify` | validator, ?factory | Conditional throw on an unsupported version, then fresh records via spread | Validation is a guard, not the main purpose. Spread may be opaque to Lira. |

## What to look for

- **Local aliases.** Most color functions compute in locals and return a tuple of names. Expect calculator to be undecided or rejected. This repeats a known limit rather than a new bug.
- **Orchestrator structure.** `rgb_to_hls`, `rgb_to_hsv`, `hls_to_rgb` and `describeReturn` call several helpers inside branches. The orchestrator rule counts calls and branches, not intent, so Yes answers there are expected false positives.
- **External contracts.** `literal` returns a boolean through an imported type guard. Since this milestone, a standard method name only counts on a receiver of the matching standard type, so `ts.isLiteralExpression` is an ordinary call. An undecided predicate is the intended result for the TypeScript adapter.
- **Python coverage in Lira.** Lira's Python reader models a `def` only when every parameter and the result are annotated and the definition contains no comment. No function in `colorsys.py` is annotated, so the whole file stays opaque, and Lira produces no profile for the seven judged callables. They count as missing, not as rule errors. This is a reader limit, not a property of the code.
- **Opaque IR.** Lira keeps unsupported syntax such as the default import, qualified type names and object spread as opaque text. Predicate, delegator and orchestrator now abstain when that text could hide a write or a call. Visible counterevidence still rejects.

## Results

Measured with Node 24.22.3 on Windows using `npm run review:corpus -- --cases`
and `npm run compare:lira -- --cases`. No corpus file was executed.

| Lira pin | Catalog located | All ten labels agree | Corpus located |
| --- | ---: | ---: | ---: |
| `93d908a33da1aabd1db59db473154355194cde13` | 150/156 | 126/156 | 5/13 |
| 91514bb437388db8a2db6522cb103aa19a2283ac | 153/156 | 132/156 | 5/13 |
| e1152d05c3c849fd2b692bbcb5ac287bca1154e | 153/156 | 132/156 | 7/13 |

All three pins had zero ambiguous matches and zero unreadable inputs. The current
pin has one direct opposite catalog verdict, for the `forward-all` delegation
case (spread forwarding). Agreement is not accuracy.

The plain TypeScript adapter located all six judged TypeScript callables.
The real source corpus produced one opposite role verdict with Lira
(`describeReturn` as orchestrator), and three with the TypeScript adapter
(`describeReturn`, `inputOf`, and `classify` as orchestrators). These are
heuristic false positives against the hand labels, not a basis for a
general accuracy claim.

The previous pin missed one nested TypeScript function and all seven Python
callables. The new pin preserves the unannotated `rgb_to_yiq` and `_v` as
uniquely located profiles (2/7 Python, up from 0/7), without marking any role
supported; both calculator verdicts stay undecided. There are no new opposite
verdicts. The same nested TypeScript function and five Python declarations
(`yiq_to_rgb`, `rgb_to_hls`, `hls_to_rgb`, `rgb_to_hsv`, `hsv_to_rgb`) remain
missing. Missing profiles are not negative role verdicts. This is measured
coverage on this corpus, not proof that arbitrary Python files are supported
or that Pointer is ready to consume the adapter.
