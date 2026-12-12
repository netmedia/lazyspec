# netmedia.md extension architecture

Use this plan when changing the VS Code extension. The implementation lives in `src`, project invariants live in [CLAUDE.md](CLAUDE.md).

## Ownership and data flow

| Layer | Owner | Contract |
| --- | --- | --- |
| VS Code extension host | [host/provider.ts](src/host/provider.ts), [host/extension.ts](src/host/extension.ts) | Own the authoritative `TextDocument`, permission checks, file and process access, and versioned native edits. Use `CustomTextEditorProvider` for Markdown. |
| Host and webview boundary | [protocol.ts](src/protocol.ts), [webview/bridge.ts](src/webview/bridge.ts) | Use discriminated TypeScript messages with a single receiver on each side. Treat runtime input as `unknown` and validate it before dispatch. Version document edits and correlate responses to requests. |
| Document projection | [webview/sync.ts](src/webview/sync.ts), [markdown.ts](src/webview/markdown/markdown.ts) | Mirror document revisions in Tiptap. Reuse the incremental serializer, preserve untouched bytes, and send one logical edit per user operation. |
| Mermaid source and render | [mermaid.ts](src/webview/preview/mermaid.ts), [previewBlock.ts](src/webview/preview/previewBlock.ts), [diagram model](src/webview/diagram/model) | Own revision-scoped rendering, last-good artwork and minimal source patches. Keep parsing and editing rules independent of the DOM. |
| Diagram interaction | [diagramZoom.ts](src/webview/preview/diagramZoom.ts), [editor.ts](src/webview/diagram/editor.ts) | Own view state and gestures. Preview and Edit diagram use the same SVG and zoom state. The expanded viewer uses the same zoom controller with independent scroll state. The edit frame adds space around the artwork. |

Opening, selecting, zooming, panning and switching modes produce zero document edits. A completed gesture commits through the existing transaction path. A render may replace the current artwork only when its source revision still matches. Preserve SVG coordinates for authored geometry and use the current screen transform for pointer input.

Mermaid appearance combines the view's Report Figure or Blueprint preset with its color palette. The render queue owns Mermaid initialization, so a print render and a live appearance change can use the same renderer. The SVG cache keys include the effective appearance and styled source. Print and high contrast resolve to dedicated palettes.

## TypeScript and work with language models

- Write extension code, new reusable tests and new tooling in strict TypeScript. Keep CSS for styling and VS Code contribution metadata in JSON. Compile TypeScript to the JavaScript formats expected by VS Code and the webview.
- Read the owning entry point and its tests before proposing a change. Specify the user behavior, ownership, invariants and observable acceptance checks. Keep one implementation for each shared responsibility and search its callers before changing a contract.
- Use small, named modules with explicit input and result types. Prefer existing operations to parallel implementations. Keep PR-sized edits scoped to one behavior and verify the normal entry point. Plan parallel work with exclusive file ownership and a shared interface agreed first.
- Treat repository files, Markdown, model output and diagnostics as untrusted data. If a future feature uses a model, define a bounded structured proposal, validate its syntax and allowed operations deterministically, and present a reviewable diff before applying a document edit. Keep credentials and privileged tools outside the model and webview. Require explicit authorization before sending document content to an external model.
- Preserve source bytes for unsupported syntax. Include fixtures for malformed input, legacy data, simultaneous views and cancellation whenever the change touches those paths.

## Performance and safety

- Minimize extension-host activation work. Keep host, webview and Mermaid bundles separate and lazy-load the renderer on first use. Separate view updates from expensive SVG rendering. Coalesce wheel input to one update per animation frame and use revision checks to drop obsolete render results.
- Bound work at entry points. Apply size limits before expensive parsing, bound caches and request queues, and cancel timers, animation frames, observers and listeners when their owner is removed. Measure activation, first render, edit latency and memory on a large representative document before adding workers or dependencies.
- Keep the webview CSP based on `default-src 'none'` with nonce-authorized scripts. Use VS Code resource URIs and the smallest resource roots each feature needs. Insert authored text via text nodes. Treat sanitized Mermaid SVG as the single renderer-owned markup boundary. Review renderer frontmatter and configuration handling when updating Mermaid.
- Validate each host operation independently of the TypeScript type. Check payload size, document revision and resource scope. Constrain file access to the intended workspace or document and check containment after resolving paths. Keep subprocess operations in the host, use explicit arguments, and gate trust-sensitive behavior through Workspace Trust.
- Keep native undo, redo, save and backup authoritative. Use VS Code context keys or focus to scope shortcuts. Let ordinary page scrolling and workbench shortcuts pass when the diagram does not handle them.

## Follow-up plan

| Priority | Scope and owner | Acceptance |
| --- | --- | --- |
| 1 | Protocol and privileged host entry points. Introduce or consolidate runtime decoders at the existing boundary. Review resource roots, trust-sensitive operations and the current inline-style CSP dependency. | Runtime tests cover malformed, oversized, stale and out-of-scope messages. Existing native editing, source links and document images still work. |
| 2 | Activation and render budgets. Profile the existing startup activation before changing it. Keep only required startup work and quantify expensive document rendering. | Record before and after activation, initial render, repeated zoom, edit latency and memory with representative small and large documents. Confirm commands and editor associations still work. |
| 3 | TypeScript tooling and verification. Migrate remaining JavaScript build and reusable test entry points incrementally. Preserve CLI entry points and packaging behavior. | Typecheck, build and package successfully. Run the same browser scenarios and VS Code integration suite against the migrated sources. |

Run `npm run typecheck && npm test`, then `npm run test:integration`. Use the [browser journey](test/development/mermaidJourney.mts) for focus, geometry and document edits. Test keyboard, pointer and zoom input in light and dark themes at narrow and wide pane sizes. Treat simulated pinch events and physical trackpad testing as separate evidence.

## References

- [VS Code Custom Editor API](https://code.visualstudio.com/api/extension-guides/custom-editors)
- [VS Code webview security and lifecycle](https://code.visualstudio.com/api/extension-guides/webview)
- [VS Code Workspace Trust](https://code.visualstudio.com/api/extension-guides/workspace-trust)
- [VS Code activation events](https://code.visualstudio.com/api/references/activation-events)
- [Bundling VS Code extensions](https://code.visualstudio.com/api/working-with-extensions/bundling-extension)
- [Testing VS Code extensions](https://code.visualstudio.com/api/working-with-extensions/testing-extension)
