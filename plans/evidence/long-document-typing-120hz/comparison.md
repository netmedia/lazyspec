# Long-document benchmark results

**On the 1 MB document, median typing p95 fell from 15.19 to 7.24 ms of renderer-main work per frame.** The share of measured intervals over 8.33 ms fell from 50.0% to 2.0%. The outline button was visible on the first frame in both themes.

Three independent runs per stage and fixture, each with a fresh headless system Chrome process, one warm-up and three measured opens. Each input trace contains 50 native keystrokes or 50 wheel steps. Typing and scrolling use the harness’s renderer-main busy-time union per rAF interval. Over-budget columns use the same intervals. Each figure below is the median of three per-run statistics. Opening columns use per-run p50. Raw samples are linked below.

| Fixture | Stage | Typing p95 ms | Typing >8.33 ms | Scroll p95 ms | Scroll >8.33 ms | Editable ms | Outline ms | Minimap ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 MB | before | 15.19 | 50.00% | 7.71 | 3.09% | 206.10 | 379.00 | 740.00 |
| 1 MB | after | 7.24 | 2.00% | 7.81 | 3.64% | 212.20 | 374.00 | 778.40 |
| 200 KB | before | 3.87 | 0.00% | 1.96 | 0.00% | 61.20 | 109.80 | 329.70 |
| 200 KB | after | 3.36 | 0.00% | 1.47 | 0.00% | 58.30 | 108.30 | 337.70 |

## Independent runs

| Fixture | Stage | Run | Typing p95 ms | Typing >8.33 ms | Scroll p95 ms | Scroll >8.33 ms | Editable ms | Outline ms | Minimap ms |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000,000 | before | [1](before-1000000-1.json) | 14.27 | 50.00% | 7.11 | 1.55% | 202.10 | 391.90 | 740.00 |
| 1,000,000 | before | [2](before-1000000-2.json) | 16.07 | 50.00% | 7.71 | 3.59% | 206.10 | 364.20 | 721.10 |
| 1,000,000 | before | [3](before-1000000-3.json) | 15.19 | 50.00% | 8.00 | 3.09% | 209.60 | 379.00 | 759.90 |
| 1,000,000 | after | [1](after-1000000-1.json) | 7.47 | 2.00% | 7.96 | 4.14% | 213.10 | 374.00 | 778.40 |
| 1,000,000 | after | [2](after-1000000-2.json) | 7.24 | 1.00% | 7.81 | 2.96% | 212.20 | 360.20 | 812.30 |
| 1,000,000 | after | [3](after-1000000-3.json) | 7.17 | 2.00% | 7.53 | 3.64% | 207.20 | 379.40 | 761.20 |
| 200,000 | before | [1](before-200000-1.json) | 3.82 | 0.00% | 1.96 | 0.00% | 61.20 | 109.80 | 328.00 |
| 200,000 | before | [2](before-200000-2.json) | 3.87 | 0.00% | 1.71 | 0.00% | 60.90 | 109.60 | 329.70 |
| 200,000 | before | [3](before-200000-3.json) | 4.24 | 0.00% | 3.38 | 0.00% | 64.30 | 114.90 | 359.20 |
| 200,000 | after | [1](after-200000-1.json) | 3.31 | 0.00% | 1.44 | 0.00% | 57.90 | 108.30 | 337.70 |
| 200,000 | after | [2](after-200000-2.json) | 3.63 | 0.00% | 1.47 | 0.00% | 58.60 | 108.20 | 341.20 |
| 200,000 | after | [3](after-200000-3.json) | 3.36 | 0.00% | 1.51 | 0.00% | 58.30 | 108.70 | 330.00 |

## Measurement conditions

Chrome 159.0.8154.59 ran headlessly on Apple M5 Pro, macOS arm64 (Darwin 27.2.0), Node v24.18.0, at 1280 × 800. Both stages used identical fixture hashes. The large fixture contains 996,682 bytes and 289 runbook sections. The medium fixture contains 196,655 bytes and 57 runbook sections. Each contains the authored managed TOC, Mermaid diagrams, fenced TypeScript, tables and paragraphs. Chrome ran serially with the harness’s normal flags. The final minified webview bundle has SHA-256 fd273e72644c8c555777a782d6d427c924ed75c606100e473ea9109e1fa6f62b. [Prior comparison](../long-document-pYPd5S/comparison.md)

The opening clock starts at the host document update. Each timing ends at the rAF where the harness observes expected editable content, the complete outline through the last heading, or a painted minimap canvas of the expected height. The input percentages above measure intervals whose renderer-main busy time exceeded 8.33 ms. The raw JSON also contains wall-clock frame intervals, which include idle time. Physical 120 Hz presentation, the VS Code Electron host, installed assistive technology and other hardware remain unverified.

## Where each keystroke spent time

These are milliseconds per native keystroke averaged across each independent 50-character profile. Inclusive samples can overlap. The full tables rank self and inclusive time separately and give plugin-level attribution. [Source-mapped profile report](typing-profile.md) · [Before CPU profile](before.cpuprofile) · [After CPU profile](after.cpuprofile)

| Call or Chrome event | Before | After |
| --- | ---: | ---: |
| ProseMirror decoration-group child lookup (self) | 1.713 | 0.286 |
| Syntax-highlighting transaction update (inclusive) | 1.215 | 0.004 |
| Recovery checkpoint Markdown (inclusive) | 1.892 | 0.045 |
| Scroll line index construction (inclusive) | 1.275 | No sample |
| ProseMirror DOM change handling (inclusive) | 4.124 | 1.293 |
| IntersectionObserverController::computeIntersections | 2.736 | 1.142 |
| Layout | 1.450 | 2.106 |
| PrePaint | 2.015 | 1.338 |
| HitTest | 1.280 | 0.032 |
| Paint | 0.831 | 0.434 |

## Implementation

| Change | Source |
| --- | --- |
| The outline toggle follows pending heading state immediately. The pending, closed panel defers its inherited diagram inset, avoiding a second style recalculation across the document on open. A click opens the existing quiet preloader, and completed rows retain the open panel. | [Toggle eligibility · outline.ts:136](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/outline.ts:136) · [Schedule first build · outline.ts:349](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/outline.ts:349) |
| Map syntax decorations across edits and collect fences in changed ranges. Ordinary code labels live on each code-block node view, reducing root decoration lookups. | [Fence mapping · highlighting.ts:41](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/markdown/highlighting.ts:41) · [Code label · code.ts:52](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/markdown/nodes/code.ts:52) |
| Recovery checkpoints reuse the untouched source around a repeated textblock edit. The minimal-diff composer handles structural edits and uncertain boundaries. Scroll consumers build the line index when needed. | [Draft reuse · draftBody.ts:36](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/markdown/draftBody.ts:36) · [Source projection · markdown.ts:316](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/markdown/markdown.ts:316) · [Checkpoint serialization · sync.ts:84](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/sync.ts:84) · [Line index · sync.ts:265](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/sync.ts:265) |
| Caret following disconnects the paragraph viewport observer. Scrolling resolves the first visible paragraph immediately, then registers observers in cancellable slices. | [Caret and scroll modes · reader.ts:59](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/reading/reader.ts:59) · [Observer registration · anchors.ts:52](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/reading/anchors.ts:52) |
| At 2,500 or more top-level blocks, Chromium remembers natural sizes of eligible offscreen text, code and table blocks while the editor has a collapsed caret. Layout changes remeasure them. Print, screen-reader mode, embedded editors and explicit CSS zoom retain natural layout. | [Retained layout lifecycle · blockLayout.ts:23](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/blocks/blockLayout.ts:23) · [Eligible blocks · document.css:102](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/styles/document.css:102) |
| Inactive hover and handle updates skip redundant timer cancellations and paired DOM writes. | [Footnote · footnoteHover.ts:45](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/preview/footnoteHover.ts:45) · [Blame · blame.ts:58](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/changes/blame.ts:58) · [Block handle · handle.ts:225](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/blocks/handle.ts:225) · [Link card · card.ts:63](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/links/card.ts:63) |

## First interaction and remaining costs

Three fresh 1 MB pages per stage received a real click in the first prose paragraph followed immediately by one native character after opening readiness. These wall-clock measurements include Chromium scheduling and the time between input commands. They are separate from steady-state renderer-main occupancy. [Before samples](before-focus.json) · [After samples](after-focus.json)

| First interaction, median ms | Before | After |
| --- | ---: | ---: |
| Pointer down to focus | 6.50 | 7.30 |
| Focus to keydown | 13.10 | 11.80 |
| Keydown to next rAF | 34.60 | 32.90 |
| Pointer down to first key’s next rAF | 54.70 | 51.40 |

Native layout, painting, selection synchronization and ProseMirror’s top-level child reconciliation still contribute to each input. Entering caret mode, geometry invalidations, structural edits and full host-string checkpoints can also involve work proportional to the document. The steady-state result covers the benchmark’s ordinary paragraph edits. The 2,500-block cutoff follows a 200–1,000 KB sweep. Near 2,600 blocks, natural-layout typing p95 approached the frame budget. Smaller trees retain native rendering to limit scrolling work. [Crossover measurements](retention-crossover.json)

Five alternating fresh pages per sizing rule confirmed that measuring natural sizes before focus held first click-to-typed-frame latency to 50.7 ms. Turning the measuring rule on at focus took 95.1 ms. The focused-caret retention threshold was identical in both cases. [First-focus sizing comparison](warm-ab.json)

A separate five-run opening comparison isolated the inherited outline inset. Writing it into the editor tree while the pending panel was closed forced Chrome to recalculate style for about 32,000 elements. Deferring the write reduced median style recalculation from 75.6 to 38.1 ms in that comparison. [Opening attribution](cold-toggle.json)

## Visual and behavioral verification

Both themes exposed a hit-testable 32 × 32 px outline toggle at x852.375, y8 on the first frame with zero rows. A trusted mouse click opened the pending panel, its CSS preloader painted, and all 290 rows arrived through “Runbook 289” with the panel still open. Opening posted zero edits in both themes and preserved the edited first paragraph during startup. The previous pre-deferred opening briefly placed the button 60 px farther right until its minimap gutter appeared. The new opening uses the previously settled header position. [light open](light-open.png) · [dark open](dark-open.png) · [Native click checks](outline-check.json) · [32 px icon pixel comparisons](outline-pixels.json)

The 2,547-block comparison matched natural geometry and scroll position across 10 checkpoints, beginning with an unfocused page. It covered deep edits and undo, host replacement, source reveal, font and width changes, device scale, clipboard and print. The two 127-page PDFs matched extracted text on every page. At 1.25× and 1.5× device scale, the screen-reader setting restored all 10,115 accessibility nodes in the test document, including deep text, cells and code. A deep minimap tile matched the unoptimized rendering. [Layout, clipboard and print results](offscreen-qa.json) · [Accessibility and minimap results](reader-tiles.json)

The incremental highlighting and draft serialization tests compare edited results to a full recomputation. [Syntax highlighting parity](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/markdown/highlighting.test.ts) · [Draft serialization parity](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/markdown/draftBody.test.ts)

The strict TypeScript check passed. All 1,780 Vitest tests passed across 156 files. The project remained uncommitted and used its development build.

The reading journey also passed in light, dark and Kimbie Dark layouts at 500, 1300 and 920 px. [Reading journey](reading-journey.log)
