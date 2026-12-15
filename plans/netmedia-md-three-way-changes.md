# netmedia.md: three-way changes (branch / PR review in one view)

Status: done 2026-12-14 — shipped in netmedia.md 1.5.47 (installed locally, uncommitted). Phases 1, 2, 4, 5, 6 done; phase 3 (gh PRs) dropped. Final review: SHIP; its 6 findings fixed (1695 tests).

## Goal

One document view (no side-by-side panels) that shows three versions at once, useful when reviewing a PR or branch while also editing:

| Version | Meaning | Colour |
|---|---|---|
| Base | merge-base of the branch with its target (e.g. `main`) | (reference, not coloured) |
| HEAD | last commit on the branch | branch changes base→HEAD: **third colour** (blue/purple), inserted and struck |
| Current | working tree / editor text | added since HEAD: **green**; removed since HEAD: **red** |

The source menu at the top of the document gets **Branch · develop** and **Branch…**, and its label shows the current selection (e.g. `Branch · main`).

## What exists (reuse, don't rebuild)

| Piece | File |
|---|---|
| Sources `save / staged / head / commit`, menu options, base loading, cache | `netmedia-md/src/host/changes.ts` (414 lines) |
| Git calls (`execFile git`, show, blame, history) | `netmedia-md/src/host/changesGit.ts` (354) |
| Contract `ChangesSource`, `ChangesSourceOption`, `changesBase` message | `netmedia-md/src/protocol.ts` |
| Diff projection → `Change[]` with `added/removed/changed/moved` | `netmedia-md/src/webview/changes/diff.ts`, `types.ts` |
| Decorations, ruler, card | `webview/changes/plugin.ts`, `ruler.ts`, `card.ts`, `styles/changes.css` |

## Approach

Run the existing diff twice and classify; no new diff engine.

```mermaid
flowchart LR
  B[Base text] -->|diff all| C[Current]
  H[HEAD text] -->|diff working| C
  C --> K{change in working diff?}
  K -->|yes| G[green / red]
  K -->|no, only in all diff| P[third colour: branch]
```

1. Host sends `changesBase` with a second text: `head` (HEAD file) next to `text` (merge-base file), only for the new `branch` source.
2. Webview computes `all = diff(base, current)` and `working = diff(head, current)`. A change (or inserted/removed range) also in `working` keeps its tone; the rest gets `origin: 'branch'`.
3. New tone `branch` in decorations, ruler markers, card ("Committed on feature/x by …", blame already exists) and CSS (`--vscode-gitDecoration-modifiedResourceForeground` fallback to a token).
4. Accept/Reject stay for working changes only; branch changes are read-only (they are commits).

## Picking a branch or PR

| Item | How |
|---|---|
| Branch (default) | target found in this order: 1. the branch picked with Branch… (remembered per repository), 2. `develop` if it exists, 3. the remote default branch (`git symbolic-ref refs/remotes/origin/HEAD`), 4. `main`, then `master` (local, else `origin/`). None found → Branch option hidden, Branch… still works. Base = `git merge-base HEAD <target>` |
| Branch… | QuickPick of local and remote branches to override the target |
| Legend and shortcuts | no separate legend or button: inside the source dropdown, under the selected option, a row of colour samples (added / removed / on branch); the dropdown's last row shows `Alt+F5` next · `Shift+Alt+F5` previous · `Esc` close. Mockup: https://claude.ai/artifact/PxvA4f5eyjMta5Zdrm6hom |
| Where | **decided 2026-12-14:** a "Compare with" button at the right of the existing path bar (`webview/pathBar.ts`), shown whenever the file is in a Git repository (track changes is on by default, `mdEditor.trackChanges.enabled` = true), also while changes are hidden; it opens a new webview dropdown `webview/changes/sourceMenu.ts`. Today the only menu is the host QuickPick `pick()` in `host/changes.ts` + status bar; it stays and gets the same items. |
| Label | `Branch · main` on the button and in the status bar |
| Remember | branch target per repository (workspaceState key by repo root); source per document as today |
| Selection | new webview→host message `changesPickSource { source, commit?, target?, pr? }`; host runs the same path as `select()` |
| Network | none: no fetch, no `gh`; only local and already-fetched `origin/` refs |

Decided (2026-12-14): **no PR / `gh` integration.** The team does not use or sign in to `gh` for security reasons. A PR is reviewed as a branch: fetch and check it out with git, then compare with Branch · develop/main.

## Phases

Order: 1 → (2 host ∥ 4 webview, disjoint files) → 5 → 6. One owner per file.

| # | Phase | Files (owner) | Verify |
|---|---|---|---|
| 1 ✅ | Contract: `ChangesSource` += `'branch'`; `ChangesSourceOption` += `target?`, `pr?`; `changesBase` += `head?: string \| null`; new message `changesPickSource` | `src/protocol.ts` | `npm run typecheck` |
| 2 ✅ | Host branch source: target detection (order above), `merge-base`, branch list (no fetch), all through the `git()` helper (`--` before refs, validated names); `refresh` sends `text` = merge-base file and `head` = HEAD file; `branch` cases in cacheKey, blame ref, `compare()` URI, stale check, post-accept source; **review uses `head` as `before` so Accept/Reject touch only working changes** | new `host/changesBranch.ts`, `changesGit.ts`, `changes.ts` (+≤40 lines) | unit tests with a temp repo (`changesGit.test.ts` pattern) |
| 3 | ~~PR list via `gh`~~ dropped 2026-12-14 (no `gh`) | — | — |
| 4 ✅ | Webview: pure `classifyBranch(all, working)` in `branchTone.ts` (intersect `inserted[]` ranges; match `removed` by anchor + text); `computeChanges` called twice with a 2-entry base cache in `diff.ts`; `branch` tone in decorations, ruler, card; `reviewHunks.ts` blocks branch ranges; CSS (dashed blue underline, blue strike, blue block bar) | `changes/diff.ts`, new `changes/branchTone.ts`, `plugin.ts`, `ruler.ts`, `card.ts`, `reviewHunks.ts`, `controller.ts`, `styles/changes.css` | tests: committed add, uncommitted add on top, committed delete, uncommitted delete of committed text, block changed in one diff and added in the other |
| 5 | Menu: path-bar button + `sourceMenu.ts` dropdown (first row: "Show changes" switch, the existing track-changes toggle via a new `changesToggle` message; options, legend under the selected one, shortcuts row, Esc, keys stop in the webview), posts `changesPickSource`; host QuickPick gets Branch / Branch… | `webview/pathBar.ts`, new `webview/changes/sourceMenu.ts`, `styles/pathBar.css`, `host/changes.ts` `pick()`, `changesStatus.ts` | integration smoke + manual check on this repo's branch |
| 6 | Version bump, package, README + Guide (`docs/documents.json` history), committed `netmedia.md.vsix` | `package.json`, `package-lock.json`, `README.md`, docs | `npm run package`, `docs/build-documents.ps1` |

Each phase ends with typecheck + tests and a short done / verified / remaining note.

Final review fixes verified with `npm run typecheck && npm test` (1,695 tests passed). Same-anchor inline deletions now use text spans, and Branch refresh reuses one ref scan and distinguishes Git failures from disconnected history. Branch Accept requires a HEAD version of the file. The menu exposes checked items to assistive technology, and the README covers branch review.

## Risks

| Risk | Fix |
|---|---|
| Moved / changed blocks overlap both diffs | classify by inserted/removed range, not whole block; tests in phase 4 |
| Large files: two diffs | 2-entry base cache in `diff.ts`; `setRefDefs` is global state, reset per call; measure on the minimap perf fixture |
