# netmedia.md: document edit marks (`<ins>` / `<del>`)

Goal: show and apply additions and deletions that are part of the document (an offer for a client), independent of Git.

## Decisions

| Decision | Reason |
|---|---|
| Two marks, `docAdded` and `docDeleted`, excluding each other | Text is either added or deleted |
| Pair the existing `rawInline` tags after parsing, expand back before serializing | Ordinary Tiptap marks move spaces out of the tags: 31 of 52 marked blocks in the sample offer would be written differently, 0 with pairing |
| On an edited block, tags go outside bold: `<ins>**x**</ins>` | Same output as before this feature; untouched blocks keep their bytes |
| Unpaired, nested, empty and attributed tags stay raw | Nothing is lost or reinterpreted |
| Solid fill with a frame; Git changes inside get a dashed outline | Document marks and comparison marks stay distinguishable |
| 2026-12-16: one ± icon with a menu replaces the Added and Deleted toggle buttons; clicking or right-clicking coloured text changes or removes the whole mark | The toggles were wide, and a selection with one unmarked space added colour instead of removing it |
| Typing next to a mark is plain text | A mark at the end of a line could not be left |
| Cell selections show only the ± icon in the menu | The other actions need text in one place |

## Files

`markdown/nodes/edits.ts` (marks, pairing), `menus/editMarks.ts` (toggle), `menus/bubble.ts`, `styles/edits.css`, `test/edits.test.ts`, `test/fixtures/23-edits.md`.

Out of scope: accepting or rejecting marks, tracking while typing, tags inside code blocks, `<style>`.
