# Long-document fluidity in the Visual Markdown editor

**Editable text appeared 35.7 ms sooner on the 1 MB fixture, at a median of 203.4 ms.** The first native keystroke landed before any outline row, active TOC link or minimap tile was ready and survived their arrival. The longest measured opening projection callback across both fixtures took 3.0 ms. On the 1 MB fixture, renderer-main typing work still exceeded 8.33 ms in 50% of sampled intervals. Its p95 improved from 21.83 ms to 14.52 ms.

## Measurement conditions

The December 14, 2026 runs used system Chrome 159.0.8154.59 in headless mode on an Apple M5 Pro, macOS arm64, Node v24.18.0, at 1280 × 800. Each fixture used a stored managed TOC near the top, headings, prose, tables, code blocks and Mermaid diagrams. Each measured opening started in a fresh browser context with the harness shell already loaded. Timing began when the host document update was dispatched. The editable-text signal required both a contenteditable editor and the expected first heading. Outline and TOC signals checked the expected final section. Canvas readiness used a painted, dimensioned tile for the document.

The steady-state input run issued 50 native keystrokes and 50 wheel steps. Frame cadence uses consecutive rAF timestamps and includes idle time between events. An independent Chrome trace measured the portion of each interval occupied by renderer-main tasks, taking the union of nested records. These measurements include work needed to drive the harness. Even with `--disable-gpu-vsync --disable-frame-rate-limit`, the idle rAF p95 was 17.8 ms. Physical 120 Hz presentation and the VS Code Electron host remain unverified.

Long-task and long-animation-frame counts cover the full opening window through readiness, including the first diagram. Their durations may overlap. The original, pre-implementation baseline runs remain in [1 MB baseline](../long-document-R5IhCH/results.json) and [200 KB baseline](../long-document-MqD2CT/results.json). The comparison uses 20 measured opens per fixture. Supplementary baseline trace and startup-input runs used the saved baseline build.

## Rendering and document checks

The scheduler starts projection work in a browser task after an animation frame. It stops starting units at 3 ms for the outline and TOC, 2 ms for the minimap, and 1 ms when an idle callback fires on timeout. A timer supplies the fallback. Native browser operations and garbage collection can take longer than a cooperative deadline.

Authored TOC labels stay in the native editable document and reserve their wrapped height. Their links receive schema-defined attributes, including `href`, after paint or immediately on interaction. A stale authored TOC keeps its source on open. Heading edits and AutoToc refresh share an undo operation. The outline, copy-link buttons and minimap modify only view state. Stable paragraph edits reuse minimap geometry and patch the affected band on a fitted tile. Minimal-diff saving continues through the existing serializer.

Both themes recorded zero edits during opening, zero scroll-position change and zero pending preloaders after settling. The final editor kept the heading and first paragraph at the same horizontal position throughout opening. The baseline moved them 60 px left. In both builds the TOC and following section moved 246.59 px upward as the preceding Mermaid preview settled. The TOC's height stayed constant. The sum of observed layout-shift scores in these captures decreased from 0.0813 to 0.0540.

At three seconds the dark screenshot was pixel-identical and the light screenshot differed by one minimap pixel at (1217, 0). The open-outline panel matched in both themes. The remaining open-outline differences were in the top-row controls and the single light-theme minimap pixel. Static screenshots sample discrete moments and cannot rule out every transient flicker. The benchmark checked page and console errors, final row count, final TOC destination and retention of early input.

On the 1 MB typing workload, an independent CPU profile showed work in ProseMirror `DecorationGroup.forChild`, fenced-code highlighting remapping, editor layout and paint, and the sync line index. No individual outline, TOC or minimap function dominated the profile. [Large-document input CPU profile](/private/tmp/netmedia-md-input.cpuprofile)

`npm run typecheck && npx vitest run` exited successfully. All 1,762 tests passed across 153 files. The dev harness was built without packaging or a version bump. Changes remain uncommitted.

## 1 MB fixture

996,682 bytes, 289 generated sections, 20 measured opens per build after one warm-up. Fixture SHA-256 `f946adbfbc6831675d6abbc0e15faa3d37cd8ad97135bc858adcecac18f92d7d`.

| Measurement | Before | After |
| --- | --- | --- |
| Editable text p50, ms | 239.1 | 203.4 |
| Outline rows ready p50, ms | 239.1 | 373.9 |
| Authored TOC links ready p50, ms | 239.1 | 370.4 |
| First minimap tile painted p50, ms | 566.8 | 727.3 |
| First Mermaid artwork ready p50, ms | 632.8 | 589.1 |
| Long tasks, count across 20 opens | 60 | 40 |
| Long tasks, mean count per open | 3 | 2 |
| Long tasks, total ms | 6,371 | 5,317 |
| Long tasks, maximum ms | 219 | 214 |
| Long animation frames, count across 20 opens | 60 | 46 |
| Long animation frames, mean count per open | 3 | 2.3 |
| Long animation frames, total ms | 7,933.7 | 6,265.4 |
| Long animation frames, maximum ms | 277.9 | 242.2 |

Frame intervals during 50 keystrokes or 50 wheel steps after the projections settled. Each distribution contains all rAF intervals between the first input and the following paint opportunity after the final input.

| Input and measurement | Before p50 / p95 / max (ms) | After p50 / p95 / max (ms) | Before >8.33 ms | After >8.33 ms |
| --- | --- | --- | --- | --- |
| Typing frame interval | 16.7 / 17.7 / 17.8 | 10.3 / 17.8 / 17.8 | 53.47% | 51% |
| Scrolling frame interval | 3.4 / 17.7 / 17.8 | 3.1 / 17.7 / 17.9 | 25.26% | 25.26% |
| Idle reference frame interval | 17.6 / 17.8 / 17.9 | 17.7 / 17.8 / 17.8 | 100% | 99% |
| Typing renderer-main occupancy | 9.12 / 21.83 / 25.63 | 5.35 / 14.52 / 22.94 | 51.49% | 50% |
| Scrolling renderer-main occupancy | 3.12 / 8.43 / 14.47 | 2.94 / 6.2 / 12.42 | 6.7% | 2.06% |

A separate opening exercised input while the projections were building.

| Input | Before inputs before ready / total | After inputs before ready / total | Before p95 / % over budget | After p95 / % over budget |
| --- | --- | --- | --- | --- |
| Typing | 50 / 50 | 50 / 50 | 17.7 ms / 79.05% | 17.8 ms / 54.72% |
| Scrolling | 50 / 50 | 15 / 50 | 17.7 ms / 38.78% | 17.8 ms / 27.07% |

Opening phase measurements include synchronous schema parsing for the authored TOC and the projection work performed during opening. Times below are wall time inside the marked callbacks.

| Phase | Before longest callback, ms | After p95 / longest callback, ms | After callbacks >4 ms / total |
| --- | --- | --- | --- |
| outline | 2.2 | 2 / 2.4 | 0 / 72 |
| toc | 2.1 | 2 / 2.2 | 0 / 102 |
| minimap | 35.1 | 2.2 / 2.8 | 0 / 505 |

Both observers report intervals that can overlap multiple phases. Each cell gives the count of entries touching a phase and the duration of their intersections with its marked intervals, across all measured openings.

| Observer and phase | Before count / ms | After count / ms |
| --- | --- | --- |
| longtask / outline | 20 / 38.8 | 0 / 0 |
| longtask / toc | 20 / 50.3 | 20 / 50.1 |
| longtask / minimap | 0 / 0 | 0 / 0 |
| longtask / no marked phase | 20 / 1,113 | 20 / 1,117 |
| long-animation-frame / outline | 20 / 38.8 | 7 / 9 |
| long-animation-frame / toc | 20 / 50.3 | 20 / 50.1 |
| long-animation-frame / minimap | 20 / 677 | 19 / 39 |
| long-animation-frame / no marked phase | 20 / 1,204.2 | 0 / 0 |

## 200 KB fixture

196,655 bytes, 57 generated sections, 20 measured opens per build after one warm-up. Fixture SHA-256 `92bf19d95f02305dd3fbd59123958370445a32e98d83d437aee68f0c0cf987db`.

| Measurement | Before | After |
| --- | --- | --- |
| Editable text p50, ms | 63.8 | 59.4 |
| Outline rows ready p50, ms | 63.8 | 108.5 |
| Authored TOC links ready p50, ms | 63.8 | 89.3 |
| First minimap tile painted p50, ms | 293.4 | 333.7 |
| First Mermaid artwork ready p50, ms | 340.4 | 333 |
| Long tasks, count across 20 opens | 40 | 40 |
| Long tasks, mean count per open | 2 | 2 |
| Long tasks, total ms | 2,471 | 2,437 |
| Long tasks, maximum ms | 72 | 68 |
| Long animation frames, count across 20 opens | 40 | 40 |
| Long animation frames, mean count per open | 2 | 2 |
| Long animation frames, total ms | 2,878.3 | 2,758.2 |
| Long animation frames, maximum ms | 83.1 | 76 |

Frame intervals during 50 keystrokes or 50 wheel steps after the projections settled. Each distribution contains all rAF intervals between the first input and the following paint opportunity after the final input.

| Input and measurement | Before p50 / p95 / max (ms) | After p50 / p95 / max (ms) | Before >8.33 ms | After >8.33 ms |
| --- | --- | --- | --- | --- |
| Typing frame interval | 3.2 / 17.8 / 18.3 | 1.3 / 17.7 / 17.8 | 49.49% | 40% |
| Scrolling frame interval | 1.5 / 17.8 / 17.8 | 1.5 / 17.8 / 17.8 | 25.26% | 24.48% |
| Idle reference frame interval | 17.6 / 17.8 / 17.8 | 17.7 / 17.8 / 17.8 | 100% | 98% |
| Typing renderer-main occupancy | 2.15 / 4.52 / 7.59 | 1.61 / 3.66 / 6.97 | 0% | 0% |
| Scrolling renderer-main occupancy | 0.76 / 1.88 / 4.19 | 0.8 / 3.27 / 5.06 | 0% | 0% |

Opening phase measurements include synchronous schema parsing for the authored TOC and the projection work performed during opening. Times below are wall time inside the marked callbacks.

| Phase | Before longest callback, ms | After p95 / longest callback, ms | After callbacks >4 ms / total |
| --- | --- | --- | --- |
| outline | 0.9 | 0.6 / 0.7 | 0 / 40 |
| toc | 1.2 | 1.1 / 1.2 | 0 / 80 |
| minimap | 17.8 | 2.1 / 3 | 0 / 156 |

Both observers report intervals that can overlap multiple phases. Each cell gives the count of entries touching a phase and the duration of their intersections with its marked intervals, across all measured openings.

| Observer and phase | Before count / ms | After count / ms |
| --- | --- | --- |
| longtask / outline | 0 / 0 | 0 / 0 |
| longtask / toc | 20 / 29.8 | 20 / 28.8 |
| longtask / minimap | 0 / 0 | 0 / 0 |
| longtask / no marked phase | 20 / 1,320 | 20 / 1,237 |
| long-animation-frame / outline | 20 / 15.5 | 0 / 0 |
| long-animation-frame / toc | 20 / 29.8 | 20 / 28.8 |
| long-animation-frame / minimap | 0 / 0 | 16 / 35 |
| long-animation-frame / no marked phase | 20 / 1,332.3 | 4 / 239.3 |

## Evidence


| Build and fixture | Recorded (UTC) | Results file |
| --- | --- | --- |
| Before, 1 MB | 2026-12-14T16:19:55.744Z | [/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-UacrZe/results.json](/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-UacrZe/results.json) |
| After, 1 MB | 2026-12-14T16:29:00.626Z | [/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-pYPd5S/results.json](/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-pYPd5S/results.json) |
| Before, 200 KB | 2026-12-14T16:25:27.134Z | [/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-OjrSXp/results.json](/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-OjrSXp/results.json) |
| After, 200 KB | 2026-12-14T16:29:23.161Z | [/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-yZuHum/results.json](/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-yZuHum/results.json) |
| Before, 1 MB, independent renderer-main and idle trace | 2026-12-14T16:23:51.008Z | [/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-tPBisS/results.json](/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-tPBisS/results.json) |
| Before, 1 MB, independent native-input startup check | 2026-12-14T16:22:09.786Z | [/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-079q73/results.json](/Users/ivan/netmedia/lazyspec/plans/evidence/long-document-079q73/results.json) |

Screenshot files are grouped by capture time. The three-second target is measured from the harness update.

| Theme and state | Before | After |
| --- | --- | --- |
| light open | [light-open.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/before/light-open.png) | [light-open.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/after/light-open.png) |
| light 3s | [light-3s.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/before/light-3s.png) | [light-3s.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/after/light-3s.png) |
| light outline | [light-outline.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/before/light-outline.png) | [light-outline.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/after/light-outline.png) |
| dark open | [dark-open.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/before/dark-open.png) | [dark-open.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/after/dark-open.png) |
| dark 3s | [dark-3s.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/before/dark-3s.png) | [dark-3s.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/after/dark-3s.png) |
| dark outline | [dark-outline.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/before/dark-outline.png) | [dark-outline.png](/private/tmp/claude-501/-Users-ivan-netmedia-lazyspec/1da4934f-1a92-405d-9cd4-4ecce69e197a/scratchpad/shots/after/dark-outline.png) |

## Changed files


| File and line | Scope |
| --- | --- |
| [src/shared/slug.ts:18](/Users/ivan/netmedia/lazyspec/netmedia-md/src/shared/slug.ts:18) | Incremental GitHub-style slug assignment |
| [src/webview/buildTiming.ts:5](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/buildTiming.ts:5) | Benchmark-only phase marks and measures |
| [src/webview/deferredWork.ts:12](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/deferredWork.ts:12) | Shared post-paint budget, fairness and cancellation |
| [src/webview/deferredWork.test.ts:35](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/deferredWork.test.ts:35) | Scheduler ordering, budgets, cancellation and fallback |
| [src/webview/blocks/paragraphFocus.ts:66](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/blocks/paragraphFocus.ts:66) | Register managed TOC links through the normal editable paragraph view |
| [src/webview/markdown/nodes/managedToc.ts:32](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/markdown/nodes/managedToc.ts:32) | Measure authored TOC tokenization and parsing |
| [src/webview/outline/deferredToc.ts:28](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/deferredToc.ts:28) | Activate authored link attributes after paint or on interaction |
| [src/webview/outline/deferredToc.test.ts:31](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/deferredToc.test.ts:31) | Hydration, navigation, pending edits, undo and replacement |
| [src/webview/outline/headingEdits.ts:6](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/headingEdits.ts:6) | Recognize local text edits and reuse heading positions |
| [src/webview/outline/headingLink.ts:62](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/headingLink.ts:62) | Reuse heading-link widgets across prose edits |
| [src/webview/outline/headings.ts:16](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/headings.ts:16) | Incremental heading scan, tree, offsets and change markers |
| [src/webview/outline/outline.ts:22](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/outline.ts:22) | Defer the index, publish rows and update the current section |
| [src/webview/outline/outline.test.ts:221](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/outline.test.ts:221) | First paint, final headings, metadata races and incremental updates |
| [src/webview/outline/toc.ts:77](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/toc.ts:77) | Keep heading changes and managed TOC refresh in the same undo operation |
| [src/webview/minimap/deferredMeasure.test.ts:11](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/deferredMeasure.test.ts:11) | Final geometry across scroll and stable paragraph reuse |
| [src/webview/minimap/measure.ts:159](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/measure.ts:159) | Measure the rendered document incrementally in page coordinates |
| [src/webview/minimap/measureMarkers.ts:31](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/measureMarkers.ts:31) | Measure markers across work slices |
| [src/webview/minimap/minimap.ts:164](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/minimap.ts:164) | Cancel stale work, reserve the gutter and publish completed tiles |
| [src/webview/minimap/paint.ts:99](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/paint.ts:99) | Paint offscreen canvas tiles in bounded units |
| [src/webview/minimap/textEdits.ts:7](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/textEdits.ts:7) | Reuse measured leaves for unchanged paragraph geometry |
| [src/webview/minimap/tileBand.ts:7](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/tileBand.ts:7) | Repaint changed pixels in fitted tiles |
| [src/webview/minimap/tileBand.test.ts:5](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/tileBand.test.ts:5) | Preserve the visible tile until its replacement band is ready |
| [src/webview/styles/minimap.css:81](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/styles/minimap.css:81) | Static themed minimap placeholder |
| [src/webview/styles/outline.css:116](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/styles/outline.css:116) | Static themed outline placeholder and pending TOC links |
| [test/development/longDocumentBenchmark.mts:20](/Users/ivan/netmedia/lazyspec/netmedia-md/test/development/longDocumentBenchmark.mts:20) | Generate matched fixtures and drive input, screenshots and evidence |
| [test/development/longDocumentOpening.mts:7](/Users/ivan/netmedia/lazyspec/netmedia-md/test/development/longDocumentOpening.mts:7) | Readiness and opening task attribution |
| [test/development/longDocumentChecks.mts:32](/Users/ivan/netmedia/lazyspec/netmedia-md/test/development/longDocumentChecks.mts:32) | Geometry, native document edits and input during opening |
| [test/development/longDocumentTrace.mts:7](/Users/ivan/netmedia/lazyspec/netmedia-md/test/development/longDocumentTrace.mts:7) | Measure renderer-main occupancy across rAF intervals |
| [src/webview/minimap/lensHeadingColours.ts:58](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/lensHeadingColours.ts:58) | Read opaque sRGB directly and allocate a canvas only for other colour formats |
| [src/webview/minimap/lensHeadingColours.test.ts:38](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/lensHeadingColours.test.ts:38) | Verify exact sRGB without canvas readback |
| [src/webview/minimap/lensView.ts:97](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/minimap/lensView.ts:97) | Defer lens style measurement until hover |
| [src/webview/outline/tocEdits.ts:36](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/tocEdits.ts:36) | Patch a renamed heading's links in canonical TOCs and fall back on collisions |
| [src/webview/outline/toc.test.ts:87](/Users/ivan/netmedia/lazyspec/netmedia-md/src/webview/outline/toc.test.ts:87) | Verify multi-TOC updates, preserved row identity and slug collisions |
