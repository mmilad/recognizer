# Whole-file corpus review

**Status:** 63 hand-judged callables in eight files from six upstream repositories and Recognizer itself. One additional pinned Ky sibling is used only for the two-file resolution probe. See [Results](#results).

The catalog contains short snippets written for the rules. This corpus checks the adapters on whole real files that were not written for Recognizer. It is deliberately small. It can show failure modes. It cannot establish accuracy, and agreement between the two adapters is not accuracy either.

## Provenance

Every third-party file is pinned to an immutable commit and to its git blob hash at that commit. `npm run corpus:verify` hashes the local copies offline (after normalizing a CRLF checkout to LF) and the test suite runs the same check. `npm run corpus:fetch` downloads each pinned file from `raw.githubusercontent.com/<repository>/<commit>/<path>`, keeps it only if its blob hash matches, and overwrites the local copy. Nothing is executed.

| File | Upstream | Commit | License | Shape | Judged |
| --- | --- | --- | --- | --- | ---: |
| [python/colorsys.py](../corpus/python/colorsys.py) | python/cpython `v3.12.9` `Lib/colorsys.py` | `fdb81425a9ad` | PSF-2.0 with BeOpen, CNRI, CWI; [LICENSE](../corpus/python/LICENSE), [NOTICE](../corpus/python/NOTICE) | Standalone module, unannotated functions | 7 |
| [python/itsdangerous/encoding.py](../corpus/python/itsdangerous/encoding.py) | pallets/itsdangerous `2.2.0` `src/itsdangerous/encoding.py` | `096c8d42545d` | BSD-3-Clause; [LICENSE.txt](../corpus/python/itsdangerous/LICENSE.txt) | Package module importing a sibling, fully annotated, docstrings, try/except | 5 |
| [python/requests/structures.py](../corpus/python/requests/structures.py) | psf/requests `v2.32.3` `src/requests/structures.py` | `0e322af87745` | Apache-2.0; [LICENSE](../corpus/python/requests/LICENSE), [NOTICE](../corpus/python/requests/NOTICE) | Two classes, dunder methods, generator expressions, unannotated | 14 |
| [typescript/immer/common.ts](../corpus/typescript/immer/common.ts) | immerjs/immer `v10.1.1` `src/utils/common.ts` | `e2d222bd4fb2` | MIT; [LICENSE](../corpus/typescript/immer/LICENSE) | Library module importing `../internal`, overloads, type guards | 17 |
| [typescript/ky/merge.ts](../corpus/typescript/ky/merge.ts) | sindresorhus/ky `v1.7.2` `source/utils/merge.ts` | `3ba40cc6333c` | MIT; [license](../corpus/typescript/ky/license) | Exported arrows, rest and spread, generic arrow, mutual recursion | 5 |
| [typescript/vscode/numbers.ts](../corpus/typescript/vscode/numbers.ts) | microsoft/vscode `1.95.0` `src/vs/base/common/numbers.ts` | `912bb6836953` | MIT; [LICENSE.txt](../corpus/typescript/vscode/LICENSE.txt), header kept | Functions and three classes with getters, a constructor and stateful methods | 9 |
| [typescript/returns.ts](../corpus/typescript/returns.ts) | This repository, `src/returns.ts` | `5f0d9f08601e` | First-party | Nested function | 5 |
| [typescript/classifier.ts](../corpus/typescript/classifier.ts) | This repository, `src/classifier.ts` | `5f0d9f08601e` | First-party | Object spread | 1 |

Full commits, paths, blob hashes and sizes are in [corpus/manifest.json](../corpus/manifest.json). By language: TypeScript 37 callables (31 pinned third-party), Python 26.

**How the copies were made.** The authoring session could not run Node or git network commands. Commit hashes, blob hashes and sizes were read from the GitHub API, and the file text from `raw.githubusercontent.com` at the same commit. That text passed through a fetch tool before it was written, so it is only trusted once `npm run corpus:verify` passes. If verification fails, run `npm run corpus:fetch`, which replaces each copy with the upstream bytes or refuses to write. The hand labels refer to line numbers; if a fetched file changes line numbers, the manifest test fails and the labels must be checked again.

**Licensing.** MIT and BSD-3-Clause require that the copyright and permission notice stay with copies: each directory carries the upstream license file unchanged, and the VS Code file keeps its header. Apache-2.0 requires a copy of the license and the attribution notices of the NOTICE file: both are copied unchanged, and the source file is unmodified, so no change notice is needed. The PSF terms for `colorsys.py` are described in its NOTICE. The repository itself has no license file. Before publishing, the owner should confirm that bundling these files is acceptable, or keep only the manifest and use `npm run corpus:fetch`.

The two first-party TypeScript files are frozen copies: later edits to `src/` do not change the corpus.

## Protocol

1. One reviewer read each file and wrote the labels, evidence and uncertainty in `corpus/manifest.json` before running any adapter on it. The labels use the catalog syntax: a role name is Yes, `?role` is Unsure, an omitted role is No. In every pinned file, each callable with a body that is declared by name is judged: functions, methods, constructors, accessors and arrows bound to a name. Anonymous callbacks, lambdas and generator expressions are not judged. A test checks this against the TypeScript adapter's named profiles.
2. `npm run review:corpus` runs the TypeScript adapter on the TypeScript files and Lira on all files. Each judged callable is located by name and the line on which its span starts. A Python `__init__` may be reported as `__init__` or `constructor`; the line must still match.
3. Coverage is counted per adapter and language:
   - **located**: exactly one profile matches. Located Lira profiles are further counted as **partial** when they keep some text opaque, and **unread** when some of that text could not be read to its end.
   - **missing**: no profile matches.
   - **ambiguous**: several profiles match.
   - **unreadable**: the adapter rejects the whole file.
   Missing, ambiguous and unreadable callables get no verdicts. They are never replaced by a same-name guess.
4. Each of the ten decisions on a located callable is compared with the hand label: same, softer (one side Unsure or undecided) or opposite (Yes against No). `handYes`, `ruleYes` and `bothYes` count supported verdicts, so direct Yes verdicts can be checked against the judged evidence.

## Hand-judged evidence

The manifest holds evidence and uncertainty for each callable. Summary of the new files:

| File | Labels (Yes, ?Unsure) | Shapes that test the rules |
| --- | --- | --- |
| itsdangerous `encoding.py` | 5 transformers; `base64_decode` ?validator | Parameter reassignment after `isinstance` narrowing, conversion pipelines, `raise ... from` inside `except`, module-level aliases of `struct` methods |
| requests `structures.py` | selectors `__getitem__` ×2 and `get`, mappers `__iter__` and `lower_items`, delegator `__len__`, factory `copy`, formatter `LookupDict.__repr__`; four callables with no role | Receiver state instead of parameters, generator expressions, a class call that constructs, the sentinel `NotImplemented` in an equality, user-defined `get` |
| immer `common.ts` | 8 predicates, selectors `get`, `latest`, `original`, factory `shallowCopy`, delegator `isFrozen`; four with no role | Type guards, throws hidden in an imported `die`, overload signatures without a body, mutation through `any` |
| ky `merge.ts` | validator `validateAndMerge`, factories `mergeHeaders` and `deepMerge`, mapper `mergeHooks` | Rest parameters forwarded through spread, accumulator reassignment, mutual recursion, `globalThis.Headers` |
| vscode `numbers.ts` | calculators `clamp`, `rot`; selectors for both `value` getters; predicate `isPointWithinTriangle` | Arithmetic through receiver writes, `this._next++`, arithmetic in locals feeding a boolean |

## What to look for

- **Local aliases.** `colorsys.py` and `isPointWithinTriangle` compute in locals and return names or a comparison of names. Expect calculator to be undecided or rejected. This repeats a known limit rather than a new bug.
- **Orchestrator structure.** Several helpers call two or more functions inside branches (`describeReturn`, `deepMerge`, `shallowCopy`, `isDraftable`, the color conversions). The orchestrator rule counts calls and branches, not intent, so Yes answers there are false positives against the hand labels.
- **Receiver state.** Many requests and VS Code methods read or write `self`/`this` fields instead of parameters. Rules that only consider parameters will miss `__len__` as a delegator or the getters as selectors.
- **Hidden throws.** immer's `original` and `dontMutateFrozenCollections` throw only inside the imported `die`. A validator Yes would need cross-file facts and must not come from the name.
- **Python coverage in Lira.** The pinned Lira commit models unannotated definitions, but the earlier run still missed five of seven `colorsys.py` functions. The gap probe below isolates the shapes those functions contain.
- **Opaque IR.** Lira keeps unsupported syntax as opaque text. Predicate, delegator and orchestrator abstain when that text could hide a write or a call. Visible counterevidence still rejects.

## Coverage gap repros

`npm run gaps:corpus` runs [test/corpus-gaps.mjs](../test/corpus-gaps.mjs): 22 minimal sources, each isolating one shape that occurs in a missing corpus callable, next to a control without it. For the five missing `colorsys.py` functions the candidate shapes are a full-line, trailing or end-of-body comment (`yiq_to_rgb`, `rgb_to_hls`, `hsv_to_rgb`), a bare tuple return `return a, b` (`hls_to_rgb`, `rgb_to_hls`, `rgb_to_hsv`, `hsv_to_rgb`), and `else`/`elif` branches. The two located functions `rgb_to_yiq` and `_v` contain none of these. The missing nested TypeScript function `inputOf` has its own repro. Further repros cover shapes in the new files: docstrings, `try`/`raise from`, union annotations, multi-line signatures, `**kwargs`, methods, generator expressions, overloads, a generic arrow, a getter and a constructor.

The script measures; it does not assume. Which shape blocks a profile is known only from its output, and the repro list is a proposal to report upstream to Lira after that output is recorded here. Recognizer does not work around a missing Lira profile.

## Results

Run with the exact Lira pin in `package.json`:

```sh
npm ci
npm run corpus:verify
npm test
npm run review:corpus -- --cases
npm run gaps:corpus
npm run compare:lira
```

### Expanded corpus (63 callables)

Baseline measured on Windows, Node 24.22.3, Lira `fe1152d05c3c849fd2b692bbcb5ac287bca1154e`.
Corpus source and notice hashes passed offline verification. Inputs were parsed, never run.

| Adapter / language | Located | Opaque text among located | Unread scanner among located | Missing | Ambiguous | Unreadable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Lira / Python | 6/26 | 6 | 0 | 20 | 0 | 0 |
| Lira / TypeScript | 17/37 | 8 | 0 | 3 | 0 | 17 |
| Native TypeScript | 37/37 | n/a | n/a | 0 | 0 | 0 |

All 17 unreadable targets come from one file, Immer's `common.ts`, not 17
separate file errors. Lira returns source-directive or import diagnostics and
does not return profiles for that file in the single-file path. Requests'
`structures.py` contributes 14 of the 20 missing Python callables and no
profiles. Py top-level functions with comments inside the body or bare tuple
returns went missing in the minimal probes; their controls do not. Several
other shapes, including if/else and generator expressions, retained profiles
with opaque text. The 22-case probe prints exact outcomes.

| Adapter / language | Matches hand labels | One side undecided | Direct Yes/No disagreements |
| --- | ---: | ---: | ---: |
| Lira / Python | 16 | 43 | 1 |
| Lira / TypeScript | 110 | 56 | 4 |
| Native TypeScript | 236 | 116 | 18 |

These counts sum over ten roles on located callables only. They are not a
fair head-to-head accuracy comparison because coverage differs. For example,
both TypeScript paths marked the two state-mutating VS Code `update`
methods as selectors against the hand labels. The methods do return an
existing field, but also mutate state; the current selector definition is
return-shape based and does not promise purity. Treat this as a rule-scope
follow-up, not a feature introduced by the Lira adapter. Lira's `base64_decode`
transformer decision was rejected against a Yes hand label, illustrating
that a partial profile is not evidence that conversion behavior is absent.

**Two-file resolution.** The same Ky revision supplies `merge.ts` and its
`is.ts` sibling without edits. `npm run gaps:corpus` passes the original
project-relative paths to Lira's project resolver, first without and then
with the sibling. Both yield zero links and `import-missing` for `./is.js`;
the emitted extension does not map to the supplied `.ts` source. The two
type-only imports are separately `unsupported-import`. This is a partial
project, and the probe is not a claim that Recognizer resolves full projects.

The 156-case catalog remains 153 located and 132 all-role matches. See
`npm run review:corpus -- --json` for per-role and per-callable evidence.


### Earlier corpus (13 callables)

Measured with Node 24.22.3 on Windows using `npm run review:corpus -- --cases` and `npm run compare:lira -- --cases`. No corpus file was executed.

| Lira pin | Catalog located | All ten labels agree | Corpus located |
| --- | ---: | ---: | ---: |
| `93d908a33da1aabd1db59db473154355194cde13` | 150/156 | 126/156 | 5/13 |
| `91514bb437388db8a2db6522cb103aa19a2283ac` | 153/156 | 132/156 | 5/13 |
| `fe1152d05c3c849fd2b692bbcb5ac287bca1154e` | 153/156 | 132/156 | 7/13 |

All three pins had zero ambiguous matches and zero unreadable inputs. That pin has one direct opposite catalog verdict, for the `forward-all` delegation case (spread forwarding). Agreement is not accuracy.

The plain TypeScript adapter located all six judged TypeScript callables. The real source corpus produced one opposite role verdict with Lira (`describeReturn` as orchestrator), and three with the TypeScript adapter (`describeReturn`, `inputOf`, and `classify` as orchestrators). These are heuristic false positives against the hand labels, not a basis for a general accuracy claim.

The previous pin missed one nested TypeScript function and all seven Python callables. That pin preserves the unannotated `rgb_to_yiq` and `_v` as uniquely located profiles (2/7 Python, up from 0/7), without marking any role supported; both calculator verdicts stay undecided. The same nested TypeScript function and five Python declarations (`yiq_to_rgb`, `rgb_to_hls`, `hls_to_rgb`, `rgb_to_hsv`, `hsv_to_rgb`) remain missing. Missing profiles are not negative role verdicts. This is measured coverage on this corpus, not proof that arbitrary Python files are supported or that Pointer is ready to consume the adapter.

### LIRA-94 pin: more profiles, not more certainty

With `2ebdcbf3347b09383813df2092a1056b993c122c` (merged Lira develop),
the confirmed TypeScript counts above do not change. On the same Windows
Node 24.22.3 setup, Lira locates 11/26 Python targets, up from 6/26.
All 11 are partial (zero unread-scanner, zero ambiguous, zero unreadable).
The remaining 15 missing are the 14 Requests class callables and
`want_bytes` (multiline signature). The earlier 13-case cohort moves from
7/13 to 12/13: 7/7 Python and 5/6 TypeScript, with the nested TypeScript
declaration still missing. The project probe still cannot resolve Ky's
`./is.js` to its supplied `is.ts` sibling.

Three minimal Python probes now locate partial profiles: bare tuple
return, body comment, trailing return comment. The other 19 callable
probes and both Ky project outcomes are unchanged.

The pin alone introduced eight direct hand-label disagreements on newly
located functions. Lira preserves bare tuple returns as opaque return
statements. Recognizer now records their spans as unknown outputs instead
of dropping them. Branch-only or similarly weak orchestration evidence
cannot establish a workflow when a return is opaque; explicit async
coordination and visible call evidence remain available. On the five
newly located `colorsys` functions, calculator and transformer are
undecided and no role is supported. For `rgb_to_hls` and `rgb_to_hsv`,
orchestrator moves from supported (pin alone) to undecided; their
visible `max`/`min` calls remain in the profile. The final Python role
counts are 29 same, 80 undecided on one side, and one existing direct
disagreement (the `base64_decode` transformer). This is an evaluation
of the reviewed examples, not evidence that all Python roles can now be inferred.
