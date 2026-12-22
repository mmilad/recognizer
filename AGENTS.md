# Repository guidance for agents and contributors

These rules apply to every change in this repository, by people or by tools.

## Branches

- **`develop` is the integration branch.** The published `develop` on the remote is the authoritative state during development. Start every feature from the current published `develop`, not from a local copy that may have diverged and not from `main`.
- **One feature branch per coherent change.** Name it `feat/<topic>` or `fix/<topic>`. Keep the patch reviewable: one milestone, one pull request into `develop`.
- **Merge features into `develop` only.** Never merge a feature branch into `main`.
- **`main` is the stable branch.** It changes only through an explicit, periodic promotion of a reviewed `develop` state. Promotion is a separate, deliberate decision, never a side effect of finishing a feature.

## What a merge into `develop` requires

1. **A review of the exact commit SHA that is merged.** A review of an earlier or later state does not count. If the branch changes after review, review again.
2. **The lockfile is part of the reviewed state.** `package-lock.json` must match `package.json`, and `npm ci` must succeed from it. Dependency pins (such as the Lira commit in `package.json`) change only on purpose, in a commit that says why.
3. **Integration tests pass on that SHA.** Run `npm ci` and `npm test` (type check plus all `test/*.test.mjs`). Changes to the Lira adapter or the corpus also run `npm run compare:lira`, `npm run review:corpus -- --cases` and `npm run corpus:verify`, and record the numbers with the Lira commit and Node version.

## Working rules

- Do not push, merge or rewrite published history without the owner's explicit approval.
- Do not edit Lira or Pointer from this repository. Record a minimal source repro for an upstream gap instead of working around it with a guess.
- Recognizer parses its input and never executes it. Corpus files are data: never import, evaluate or run them.
- Corpus files stay byte-identical to their pinned upstream revision, with their license and notice files. See `docs/corpus-review.md`.
- Adapter agreement is not accuracy. Report missing, ambiguous and unreadable targets separately and never replace them with a same-name guess.
- Use English for code, comments, tests, documentation and the review UI.
