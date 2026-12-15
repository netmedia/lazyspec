# Settled typing CPU profile, 1 MB

The editor received 50 native Chromium keypresses, one per measured input-to-rAF cycle, at the end of the first ordinary paragraph in the 996,682-byte fixture. All headings, managed TOC links, diagram and minimap settled first. The harness verified the paragraph gained exactly 50 characters. CDP sampled V8 at a requested interval of 150 µs. A matching external source map located call frames in the byte-identical minified bundle.

Values are total sampled milliseconds divided by 50 keystrokes. Sample timestamps are ordered and clipped to the trace’s input start and end markers. Inclusive values include children, and each recursive function counts once per sample. V8 system pseudo-frames, native timer functions, and Chrome timeline spans are reported separately. Chrome spans can nest. The plugin table gives the largest sampled inclusive function for each selected source path. An absent sample gives no upper bound for other editor modes or workloads. Before and after locations refer to their respective frozen builds. Profiling changes wall time. The uninstrumented benchmark supplies the acceptance numbers.

## before

### Top self by source function

| Call frame | Self ms/key | Inclusive ms/key |
| --- | ---: | ---: |
| forChild prosemirror-view/dist/index.js:4598 | 1.713 | 1.713 |
| start src/webview/sync.ts:243 | 1.241 | 1.241 |
| child prosemirror-model/dist/index.js:241 | 0.522 | 0.522 |
| findIndex prosemirror-model/dist/index.js:285 | 0.201 | 1.008 |
| composeBody src/webview/markdown/markdown.ts:310 | 0.177 | 0.617 |
| get nodeSize prosemirror-model/dist/index.js:1194 | 0.165 | 0.329 |
| get isLeaf prosemirror-model/dist/index.js:2138 | 0.165 | 0.165 |
| preMatch prosemirror-view/dist/index.js:1912 | 0.159 | 0.163 |
| nodesBetween prosemirror-model/dist/index.js:95 | 0.116 | 0.171 |
| (anonymous) src/webview/markdown/markdown.ts:319 | 0.111 | 0.115 |
| j src/webview/markdown/markdown.ts:330 | 0.100 | 0.100 |
| iterDeco prosemirror-view/dist/index.js:1957 | 0.088 | 1.912 |

### Top inclusive by source function

| Call frame | Self ms/key | Inclusive ms/key |
| --- | ---: | ---: |
| flush prosemirror-view/dist/index.js:5325 | 0.004 | 4.133 |
| mutations prosemirror-view/dist/index.js:5245 | 0.000 | 4.132 |
| readDOMChange prosemirror-view/dist/index.js:4946 | 0.000 | 4.124 |
| dispatchTransaction @tiptap/core/src/Editor.ts:691 | 0.004 | 4.071 |
| yc.dispatch prosemirror-view/dist/index.js:5992 | 0.000 | 4.071 |
| updateStateInner prosemirror-view/dist/index.js:5662 | 0.000 | 2.469 |
| updateState prosemirror-view/dist/index.js:5659 | 0.000 | 2.469 |
| stopped prosemirror-view/dist/index.js:5289 | 0.000 | 2.143 |
| (anonymous) prosemirror-view/dist/index.js:5693 | 0.000 | 2.139 |
| updateInner prosemirror-view/dist/index.js:1364 | 0.000 | 2.124 |
| update prosemirror-view/dist/index.js:1358 | 0.000 | 2.124 |
| updateChildren prosemirror-view/dist/index.js:1262 | 0.027 | 2.120 |

### Projection and plugin paths

| Call frame | Self ms/key | Inclusive ms/key |
| --- | ---: | ---: |
| currentMarkdown src/webview/sync.ts:82 | 0.000 | 1.892 |
| flush src/webview/sync.ts (no sampled frame) | — | — |
| sourceProjection (no sampled frame) | — | — |
| indexLines src/webview/sync.ts:240 | 0.039 | 1.275 |
| composeBody src/webview/markdown/markdown.ts:310 | 0.177 | 0.617 |
| draftBody (no sampled frame) | — | — |
| apply src/webview/markdown/highlighting.ts:54 | 0.020 | 1.215 |
| apply src/webview/markdown/decorations.ts:196 | 0.004 | 0.045 |
| update src/webview/outline/outline.ts:451 | 0.000 | 0.047 |
| appendTransaction src/webview/outline/toc.ts:78 | 0.000 | 0.015 |
| L src/webview/minimap/minimap.ts:154 | 0.001 | 0.023 |
| close src/webview/changes/blame.ts:63 | 0.000 | 0.109 |
| changes/plugin.ts (no sampled frame) | — | — |
| event src/webview/bookmarks/commands.ts:42 | 0.000 | 0.001 |
| annotationDecorations.ts (no sampled frame) | — | — |
| schedule src/webview/annotate/lightbulb.ts:80 | 0.000 | 0.021 |
| blocks/find.ts (no sampled frame) | — | — |
| paint src/webview/blocks/paragraphFocus.ts:18 | 0.000 | 0.000 |
| wordCount (no sampled frame) | — | — |

### System and native self time

| Call frame | Self ms/key | Inclusive ms/key |
| --- | ---: | ---: |
| (program) | 12.266 | 12.266 |
| (idle) | 0.850 | 0.850 |
| clearTimeout [native] | 0.395 | 0.395 |
| setTimeout [native] | 0.180 | 0.180 |
| (garbage collector) | 0.060 | 0.060 |
| getClientRects [native] | 0.032 | 0.032 |
| requestAnimationFrame [native] | 0.025 | 0.025 |

### Browser rendering (inclusive timeline spans)

| Event | ms/key |
| --- | ---: |
| IntersectionObserverController::computeIntersections | 2.736 |
| PrePaint | 2.015 |
| Layout | 1.450 |
| HitTest | 1.280 |
| Paint | 0.831 |
| UpdateLayoutTree | 0.104 |
| MinorGC | 0.064 |

## after

### Top self by source function

| Call frame | Self ms/key | Inclusive ms/key |
| --- | ---: | ---: |
| forChild prosemirror-view/dist/index.js:4598 | 0.286 | 0.286 |
| preMatch prosemirror-view/dist/index.js:1912 | 0.176 | 0.176 |
| iterDeco prosemirror-view/dist/index.js:1957 | 0.032 | 0.416 |
| findNodeMatch prosemirror-view/dist/index.js:1741 | 0.030 | 0.057 |
| child prosemirror-model/dist/index.js:241 | 0.026 | 0.026 |
| isNodeEmpty @tiptap/core/src/helpers/isNodeEmpty.ts:6 | 0.022 | 0.025 |
| (anonymous) prosemirror-view/dist/index.js:1277 | 0.019 | 0.099 |
| get nodeSize prosemirror-model/dist/index.js:1194 | 0.016 | 0.020 |
| sameOuterDeco prosemirror-view/dist/index.js:1636 | 0.015 | 0.019 |
| findDiffEnd prosemirror-model/dist/index.js:30 | 0.015 | 0.037 |
| syncToMarks prosemirror-view/dist/index.js:1683 | 0.012 | 0.012 |
| eq prosemirror-view/dist/index.js:4538 | 0.011 | 0.011 |

### Top inclusive by source function

| Call frame | Self ms/key | Inclusive ms/key |
| --- | ---: | ---: |
| flush prosemirror-view/dist/index.js:5325 | 0.001 | 1.303 |
| mutations prosemirror-view/dist/index.js:5245 | 0.000 | 1.301 |
| readDOMChange prosemirror-view/dist/index.js:4946 | 0.007 | 1.293 |
| dispatchTransaction @tiptap/core/src/Editor.ts:691 | 0.008 | 1.240 |
| xc.dispatch prosemirror-view/dist/index.js:5992 | 0.000 | 1.240 |
| updateStateInner prosemirror-view/dist/index.js:5662 | 0.000 | 0.890 |
| updateState prosemirror-view/dist/index.js:5659 | 0.000 | 0.890 |
| stopped prosemirror-view/dist/index.js:5289 | 0.000 | 0.621 |
| updateInner prosemirror-view/dist/index.js:1364 | 0.000 | 0.620 |
| update prosemirror-view/dist/index.js:1358 | 0.000 | 0.620 |
| (anonymous) prosemirror-view/dist/index.js:5693 | 0.000 | 0.620 |
| updateChildren prosemirror-view/dist/index.js:1262 | 0.008 | 0.612 |

### Projection and plugin paths

| Call frame | Self ms/key | Inclusive ms/key |
| --- | ---: | ---: |
| currentMarkdown src/webview/sync.ts:84 | 0.000 | 0.045 |
| flush src/webview/sync.ts (no sampled frame) | — | — |
| sourceProjection (no sampled frame) | — | — |
| indexLines (no sampled frame) | — | — |
| composeBody src/webview/markdown/markdown.ts:316 | 0.007 | 0.044 |
| read src/webview/markdown/draftBody.ts:36 | 0.000 | 0.045 |
| updateStep src/webview/markdown/highlighting.ts:41 | 0.004 | 0.004 |
| updateDecorations src/webview/markdown/decorations.ts:160 | 0.004 | 0.030 |
| update src/webview/outline/outline.ts:452 | 0.000 | 0.048 |
| appendTransaction src/webview/outline/toc.ts:78 | 0.004 | 0.019 |
| L src/webview/minimap/minimap.ts:154 | 0.001 | 0.025 |
| key src/webview/changes/claudeReference.ts:63 | 0.000 | 0.001 |
| changes/plugin.ts (no sampled frame) | — | — |
| event src/webview/bookmarks/commands.ts:42 | 0.000 | 0.001 |
| annotationDecorations.ts (no sampled frame) | — | — |
| schedule src/webview/annotate/lightbulb.ts:80 | 0.002 | 0.081 |
| blocks/find.ts (no sampled frame) | — | — |
| setViewportParagraph src/webview/blocks/paragraphFocus.ts:47 | 0.002 | 0.002 |
| wordCount (no sampled frame) | — | — |

### System and native self time

| Call frame | Self ms/key | Inclusive ms/key |
| --- | ---: | ---: |
| (program) | 6.890 | 6.890 |
| (idle) | 0.860 | 0.860 |
| clearTimeout [native] | 0.211 | 0.211 |
| setTimeout [native] | 0.184 | 0.184 |
| requestAnimationFrame [native] | 0.086 | 0.086 |
| getClientRects [native] | 0.037 | 0.037 |
| (anonymous) | 0.032 | 0.157 |

### Browser rendering (inclusive timeline spans)

| Event | ms/key |
| --- | ---: |
| Layout | 2.106 |
| PrePaint | 1.338 |
| IntersectionObserverController::computeIntersections | 1.142 |
| Paint | 0.434 |
| UpdateLayoutTree | 0.066 |
| HitTest | 0.032 |
| MinorGC | 0.022 |
