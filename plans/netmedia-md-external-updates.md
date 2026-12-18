# netmedia.md: external updates without the large banner

Status: deferred on 2026-12-16, at the user's request. The purple flash shipped; the parts below did not.

## What is left

| Part | State |
|---|---|
| Small chip at the bottom right instead of the large "changed on disk" banner | written, unfinished |
| Marks for changes outside the screen wait in the minimap until you scroll there | written, unfinished |
| Automatic merge with unsaved edits when nothing overlaps, with Undo | written, not safe yet |

The code is in [netmedia-md-external-updates.patch](netmedia-md-external-updates.patch), made on commit `ec45ea6`. To continue: `git apply --3way plans/netmedia-md-external-updates.patch`. The sketch is `.canvas/canvases/external-update.html`.

## Solve before shipping

1. Typing while a save runs: the merge base must be the text on disk, not the document, or a later merge deletes the typed text.
2. Undo and redo after a merge leave a stale base, so a later merge can drop disk changes.
3. Text deleted right after a reload can come back.
4. A partly written file can be merged without its end.
5. After a merge, saving fails with "The content of the file is newer".
6. After Show, the chip stays because it keeps focus.
7. Rapid external writes while typing do not merge afterwards.

An uncertain base must never merge automatically. The patch may hold partial fixes for 1 to 4: review them first.
