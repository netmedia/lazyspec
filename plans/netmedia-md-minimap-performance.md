# netmedia.md: minimap redesign and large-document performance

Started 2026-12-13. Branch `feature/netmedia-md`. Working tree only, nothing committed.

## Goal

- Minimap shows every block type with its own mark; the whole document fits the strip height; hovering shows a zoom lens.
- Large documents feel instant on a 120 Hz ProMotion display: under 8 ms of main-thread work per scroll frame, no visible freeze on open.

## Acceptance criteria

| # | Criterion | Check |
|---|---|---|
| A1 | No gap or hole on the minimap strip or hover lens for the heavy sample | `gaps.mts`: gaps 0, lensGaps [] |
| A2 | Scrolling the heavy sample on the built-in display: dropped frames under 5%, none over 33 ms | `headed.mts` on the built-in screen |
| A3 | Opening the heavy sample: no main-thread freeze over 100 ms | `headed.mts` load.worst |
| A4 | Diagrams render in a few seconds without freezing | `headed.mts` diagramsMs |
| A5 | typecheck and all unit tests pass | `npm run typecheck && npm test` |

Heavy sample: copy of navaboats `REPORT.full.md` (207 KB, 36 large PNGs, 34 tables, 49 code blocks, 8 large Mermaid diagrams, 352 links), kept in the session scratchpad, never in the repo.

## Design

Design canvas: https://claude.ai/artifact/8PWGThL8DRKXASpMmFb82J (editor with fitted minimap and lens; block catalogue of 16 marks).

## Tracks (Codex implements, Claude briefs, measures and verifies)

| Track | Files | Status | Result |
|---|---|---|---|
| Minimap redesign | `src/webview/minimap/*`, `styles/minimap.css` | done | marks per block type, fit to height, hover lens; code token colours, callout titles, properties rows |
| A: scroll handlers | `tables/grips.ts`, `outline/outline.ts` | done | dropped frames with pointer over content 66% → 5% |
| B: loading | `images/*`, `host/backlinks.ts`, `webview/backlinks/backlinks.ts` | done | lazy images, backlinks on demand with mtime cache |
| C: Mermaid freeze | `preview/mermaid.ts`, `preview/previewBlock.ts` | done | 8 diagrams 179 s frozen → 2.5 s (isolated iframe measurement, queued, yielding) |
| D: scroll timers | `sync.ts`, `reading/*`, `blocks/paragraphFocus.ts` | done | binary search, capture on timer, focus only on change; open got slower (line index at load) |
| E: minimap gaps | `src/webview/minimap/*` | done | A1 met: gaps 0, lensGaps [] on heavy and all-blocks samples |
| F: opening freeze | `sync.ts`, `markdown/*`, `preview/*` | done | open task 870 → 84 ms: source map and code highlighting in idle slices, fewer tokenizer rescans, diagrams drawn near the viewport |
| H: largest diagram | `preview/mermaid*.ts`, `previewBlock.ts` | done | cached SVG (memory + IndexedDB) and idle-only rendering: reopen 250 → 29-57 ms; cold render still ~250 ms but never during motion. Out-of-process iframe works in Chrome (0.7 ms on editor thread) but needs `mermaidEntry.ts` change for VS Code: follow-up |
| I: git diff bands | `minimap/*` | done | changes as background bands (user: background, not text colour), min 2 px |
| J: ruler alignment | `changes/ruler.ts`, `minimap/stripMapping.ts` | done | ruler marks line up with minimap bands |
| K: Accept / Reject | `changes/*`, `host/changes*.ts`, `protocol.ts` | done | stage hunk / restore base; Word view compares against the index |
| L: long-document strip | `minimap/*`, read-only export in `preview/mermaid.ts` | done | text fades at small scale, headings min 1.75 px, cached diagram previews, clipping |
| M: design alignment | `minimap/*` | done | lens header (block names, zoom), 264 px column, 292 px panel, rounded band, strip gutters |
| N: untracked files | `changes/*`, `host/changes*.ts` | done | no colours without a base; "Untracked" label and status bar text |
| O: lens header | `minimap/*` | done | section path, position, change count; headings as text |
| P: lens markers | `minimap/*`, read-only attr in `ghostNotes.ts` | done | caret, selection, viewport frame, find hits, notes, broken targets, distance, artwork labels |
| Q: lens heading style | `minimap/*` | done | heading colour, size by level, no underline, no overlaps, backdrop |
| R: outline redesign | `outline/*`, `styles/outline.css` | done | lens-style panel, filter, collapsing, change dots, keyboard |
| S/S2/S4: external edits | `host/provider.ts`, `host/diskMerge.ts`, `shared/merge3.ts`, `webview/merge/*` | done | standard and safe: clean files reload live; dirty buffer untouched, banner with Merge / Compare / Keep mine; no revert commands ever |
| T: external-update flash | `webview/external/*`, `sync.ts`, minimap hooks | done | soft section flash, minimap and ruler pulse, "Updated from disk · N sections" |
| U–U3: annotations | `host/bookmarks*.ts`, `webview/bookmarks/*`, `package.json` | done | types bookmark/comment/todo/draft/check/note; ~/.netmedia.md/projects/<project>/annotations/*.md; W3C anchors; overlays only; Explorer sidebar type → file |
| V: copy with notes for AI | `webview/bookmarks/aiContext.ts`, `changes/selectionRange.ts` | done (wired in W) | Copy with Notes for AI appends annotations of the selection |
| W: suggestions | annotation modules | done | suggested edits as overlays; Preview (diff), Apply = one real edit, stale detection, apply all by author |
| G: CSS :has scope | `styles/*`, `outline/outline.ts`, `minimap/minimap.ts`, `settings.ts` | done | toggles 50-57 ms → under 1.2 ms |

## Measurements (built-in display, about 98-110 fps in Chrome)

| Run | Open freeze | Diagrams | Scroll dropped (pointer over content) | Frames over 33 ms |
|---|---|---|---|---|
| Baseline, plain report | 0.22 s | none | 66% | 300 |
| Baseline, heavy sample | 76 s worst, 179 s total | 179 s | 78% | 466 |
| After A, heavy without Mermaid | 0.29 s | none | 5% | 3 |
| After C, heavy sample | 0.52 s | 2.5 s | 11% | 59 |
| After D+E, heavy, harness log off | 0.89 s | 3.0 s | 0.5% | 1 |
| After F+G, heavy, harness log off | 0.10 s | on approach | 0.3% (margin 0%) | 0 |

## Status (2026-12-13)

A1-A5 met in the dev harness on the built-in display: gaps 0 / lensGaps [], 2 of 656 frames dropped, none over 33 ms, opening 0.10 s, 1,437 tests pass.

Installed 1.5.40 in local VS Code. Test file: `~/projects/navaboats/.review/visual-audit-merged/REPORT.heavy-test.md` (temporary, delete after testing). Markdown format-on-save turned off in the user's VS Code settings (Prettier rewrote whole files).

Open: user test in VS Code; final review; optional out-of-process Mermaid rendering.

## Notes

- The dev harness appends every posted message to an on-page log; measure with `?benchmark` or it adds recurring 92 ms frames.

- Body-level `:has()` selectors may turn small class changes into whole-document style recalculation; D reports, not changes.
- A shipped build needs a version bump (CLAUDE.md).
