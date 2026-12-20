# Changelog

## 0.29.0

- **Delete a story, a change or a module** (menu, `Delete`, Mac `Cmd+Backspace`): a modal says what goes (a story's
  criteria and tasks; a change's files and tasks done; a module's changes - keep them without a module, or delete them
  too), a change and a module also need their name typed in. **Rename** with `F2` on them (an item: Edit as before).
- **Asked first:** moving a story to another change, a change to another module, reordering changes and modules (and
  by drag and drop) ask in a modal what will be written; Cancel writes nothing.

## 0.28.0

- **Move, rename and add in the Plan:** right-click a story - **Move Story...** to another change or a new one (its
  requirement, task group and design.md blocks go together), **Rename Story...**; a change - **Move Change...** to a
  module or a new one, **Rename Change...** (title, folder, saved wholes, mentions), **Add New Story...** (the
  requirement, scenario, task, justification and dev notes with the next free IDs); a module - **Rename...**,
  **Add New Change...**.
- **Reorder, by drag and drop or Move Up / Move Down (`Alt+Up`/`Alt+Down`):** stories (tasks.md's order), changes (the
  number in front of their folders, the saved wholes and mentions with them) and numbered modules (their ids, in
  config.yaml, keys.yaml and every change's x-group); a story onto a change or a change onto a module moves it.
- **Next / previous story in Read:** `Ctrl+Down` / `Ctrl+Up` (Mac `Cmd`) or the toolbar's ‹ › go through the stories of a
  change one by one - the one in view is marked and the toolbar says *Story 3/12*; Previous from inside a story goes
  to its start first. A review can go story by story.
- **Rename Module...** in the module's menu (it was *Rename...*).

## 0.27.0

- **Zoom in Read:** the text of a Read page zooms with the `-` / `100%` / `+` buttons in its toolbar, Ctrl+mouse
  wheel and a trackpad pinch (50% to 300%); the page keeps it between tabs and refreshes. The bar and file headers
  keep their size.
- **Escape goes back to the story:** in the editor opened from a story page, Escape returns to the page where it
  was; changes not saved are asked about first (Save or Discard), and a saved edit shows on the page.

## 0.26.0

- **Edit puts the cursor at the end of the text:** a task, requirement, scenario or section opened in the formatted
  editor (Edit, or a click on a story page), or a line opened in the source, has the cursor after its text, ready
  to go on writing - not at its beginning.
- **Find opens a story in Read:** a story (its requirement) or one of its acceptance criteria found with Ctrl+F
  (`Enter`, or the book button) opens its story page, not the spec file.
- **Find by an ID's parts:** `REZ 15` finds *REZ-R-15* (first, before *REZ-R-150*), `rez r 15` only the
  requirement, `15` every ID with that number; leading zeros do not matter (`osn 4`: *OSN-T-04*). The same in the
  terminal.

## 0.25.0

- **A story's title is its ID and name:** *REZ-R-47 Izmjene: poruka i potvrda čitanja*, without the *Story 7 –* in
  front (the ID says which one), in the tree, on its page and in the story list.
- **A click on a story page opens the file at that line:** the requirement, the paragraph's `**Story_...**` line, the
  scenario, the task, or the very line of *Justification* or *Dev notes* in `design.md` - in the formatted editor or
  the source (`lazyspec.documents`). Ctrl+click (Cmd+click) still selects the item.
- **Only the line under the mouse is outlined** in a nested list, not its parents too.
- **Ctrl+F (⌘F) finds in LazySpec:** in its views and in Read it opens LazySpec's find; elsewhere it stays VS
  Code's.

## 0.24.1

- **Bullets and numbers back in Read:** a story page's lists (Justification, Dev notes, acceptance criteria) and other
  list items you can click (an open question, a decision) show their bullet or number again; only a task shows its
  checkbox in its place.

## 0.24.0

- **The story's ID in its title:** *Story 2 – AGE-R-03 Upit i odluka vlasnika* in the tree, on its page and in the
  story list's links.
- **A story page is edited where it is read:** moving over a part outlines it (*✎ Edit*), and a click opens that
  item in the editor - the heading, header, paragraphs and *Acceptance criteria* edit the requirement, a criterion
  its scenario, a task the task, *Justification* and *Dev notes* their `### <ID>` section in `design.md`.
  Ctrl+click (Cmd+click) selects it, as elsewhere in Read.
- **Faster first opening:** the Undo badge and Details count the changed files from `git status` alone; the pieces
  (a `git diff` per file) are read only when the Undo view shows them. On a project with a dozen changed files the
  Plan is there in about a second instead of three; the project's place in its repository is asked once.

## 0.23.2

- **One installer for both extensions:** `install-vscode` installs and updates LazySpec and netmedia.md (the newest
  `netmedia-md/releases/netmedia.md-<version>.vsix`) in every editor found, and shows each one's version before and
  after. `-Extension lazyspec|md` (`--only`) installs one of them.

## 0.23.1

- **Your Markdown editor choice stays:** LazySpec sets the formatted editor for `**/openspec/**/*.md` only while no
  editor is set for it, and no longer writes it back over another editor you chose (for example netmedia.md).

## 0.23.0

- **Where a story comes from (stories schema 4, SP 18.6):** the story page shows **Justification** between Tasks and
  Dev notes - `design.md`'s `## Justification` → `### <ID> <title>`: *Origin*, *Requested by*, *Made up* and
  *Functional not included*. The spec's `**Sources**:` line moved there from Dev notes; a story with its own *Origin*
  shows that instead.
- **Made up stands out:** the *Made up* bullet is marked ⚠ on the story page, and the story list marks each story
  with made-up parts (*⚠ made up*), until the spec approver confirms them.
- **Effort:** read from the dev notes' *Complexity vs. effort* (`effort: tiny | small | medium | large`) and shown
  in the story's header (*P1 · AGE-R-03 · medium*) and in the story list.
- **Checks:** with a stories schema of version 4 or higher (`openspec/schemas/stories/schema.yaml`), Validate also
  reports what `stories.py` reports: no `## Justification` or one after `## Stories`, a story without its
  justification, none of Origin / Requested by / Made up, no Functional not included, no Complexity vs. effort with
  an effort, no Technical work, no Technical not included. On version 3 or older, none of these.

## 0.22.2

- **A story from three lines:** a requirement with `**Story_Purpose**:`, `**Story_Details**:` and `**Story_EntryPoints**:`
  lines shows its three paragraphs, in that order, on the story page. The old one-line `**Story**:` still reads.

## 0.22.1

- **A story change opens on its main page:** a click on the change in the tree opens Read on Stories (its brief and
  story list), as a click on a story opens it at the story.
- **A group of story changes reads as stories:** each change's main page and stories under Stories, then Tasks, Open
  questions, Specs and the technical documents - no longer the old tabs per document.
- **Easier to move around:** every story has its own header that stays on top while you read it (book icon, Source
  opens its spec), the story list links to them, the criteria, tasks and dev notes are sub-headings, tasks show
  ☐ / ☑, and the sources moved from the top of the story into its dev notes.

## 0.22.0

- **The specs are the stories (Netmedia's `stories` schema, version 3):** a requirement with a `**Story**:` paragraph
  is a story and its scenarios are the acceptance criteria. LazySpec puts the story page together from three files:
  the paragraph and the criteria from the spec (numbered, as sentences: *"Vlasnik doda agenciju i dva korisnika. Oba
  se prijave…"*), the tasks from `tasks.md`'s group `(<REQ-ID>)` (their scenario IDs shown as AC numbers) and the dev
  notes from `design.md`'s `## Stories`. The normative line OpenSpec needs is not shown.
- **The change's tree:** the stories first (*Story 2 – …*, priority and ID), then Tasks and Open questions;
  Brief, Specs, Models, Research and Design under one collapsed **Technical** node. A click on a story opens Read at it.
- **Read opens on Stories:** the brief with the story list (each linked to its page), then every story's page; the
  other documents after, the technical ones last. **Scope:** a living spec of stories reads the same way.
- **Validate** also checks the story rules (one paragraph, priority, the normative line, no A1/E1 paths, a task group
  and dev notes per story, no *priča*) and lists what is wrong in the LazySpec output.
- **Links in the formatted editor:** Ctrl+click (Cmd+click on macOS) opens a link - the web in the browser, a
  document of the project in the formatted editor at the heading its anchor names, `#…` a heading of the same
  document; hovering shows where it goes. A plain click still edits the link's text.
- The PowerShell LazySpec shows the specs of a stories change as they are.

## 0.21.0

- **The stories schema (Netmedia):** an artifact of several files - `stories.md` and `stories/*.md` - lists its
  files in reading order: the overview first, then the pages by number (`stories/2-…` before `stories/10-…`).
  Each is shown by its title (*Story 4 – Upit i odluka vlasnika*) in the tree and in Read, not by its path; the
  stories artifact has its own icon.
- **Links followed in Read:** a link in a document to a part already in the panel - another story page, the
  overview, a scenario in the specs (`../specs/x/spec.md#scenario-…`), a heading on the same page (`#…`) - goes
  there: its tab, scrolled to the heading. A link to a folder (`specs/`) opens its tab. Other documents open as
  before; a folder link no longer tries to open the folder as a file.
- **The same order in the PowerShell LazySpec:** files of a glob artifact in reading order, numbers as numbers.

## 0.20.0

- **Syncs on Sonnet:** bringing documents up to date runs Claude Code with `--model sonnet` - the work is
  mechanical. Setting `lazyspec.sync.model` (empty: Claude Code's default); answers and other tasks unchanged.
- **One sync per change at a time:** a change already being updated can't be sent again (two quick clicks used
  to start two runs); Update several skips the ones already running and says so.
- **Not marked without the OpenSpec CLI:** *openspec CLI not found: not marked in sync* - also for Claude Code in
  the terminal. The output lists the files a run changed, or *no file changed*.
- **Your edit no longer hides what changed upstream:** editing an out-of-date tasks.md or design.md used to mark
  it as current; now it stays out of date until it's synced or marked (an edit with nothing changed upstream is
  still taken as current). Revert says *<document> edited since: check it* for such a document.
- **The same in the PowerShell LazySpec:** sync runs on `sonnet` (`lazyspec: syncModel:` in `openspec/config.yaml`;
  empty: Claude Code's default), one sync per change at a time, and the files a run changed (or *no file changed*)
  after it.
- **Shorter sync prompts:** a requirement's before and now are printed once per prompt; later documents that need
  it refer to it.

## 0.19.4

- **Long texts in three lines:** a group's description, a change's *Why* and a spec's *Purpose* show three lines in
  Details, with *Read more ›* at the end of the third; *‹ Collapse* closes it again. Only when the text is longer;
  what is open stays open while Details redraws.

## 0.19.3

- **Claude Code in the terminal says when it is done:** the prompt asks it to create `<prompt>.done` at the end;
  LazySpec sees it, checks the change (openspec validate) and marks it in sync - no more *updating...* forever while
  the terminal stays open. Details shows *Claude Code is updating it* with *It is done: check and mark* for when it
  didn't say so.
- **Out of date first, then review:** in Details the Review box comes after Out of date (a change, a group, the
  overview); while something is out of date it says *Out of date first: ...* and offers no Send for review; the
  Review page warns too (*Send anyway*).
- **An old merged pull request isn't shown** once you are back on develop - only this round's.

## 0.19.2

- **The first load says so:** while LazySpec reads a project when VS Code opens it, the Plan, Scope and Undo say
  *Loading <project> - a moment...* with the views' progress bar, Details shows a spinner, and the status bar
  *LazySpec: loading...* - drawn before the work starts, so clicks that wait meanwhile are explained.

## 0.19.1

- **Buttons show they are working:** a clicked button in Details and on the Review page turns into a spinner until
  the page is drawn again.
- **Done: back to develop** shows its steps in a progress message (switching, getting the merged work, removing the
  branch) and says when it is done; after it, Details and the Review page no longer offer it (*done - on develop*).
- **The Review box goes once it is done:** merged and back on develop, Details shows no Review box for that change
  or group any more (nothing left to do); the Review page keeps its history.

## 0.19.0

- **The review comes back to LazySpec.** A pull request sent from here is followed to its end: *merged* (accepted),
  *closed without merging* (fix it - the next Send for review opens it again), *changes requested*, *approved*, and
  every comment. A message tells what is new (others' comments only, each once, also after a restart), checked every
  two minutes whether Details is open or not.
- **Feedback on the Review page:** the reviews and comments, then each line comment on the item it is about
  (*Requirement: Self sign-up*), the line quoted - *Show in the document*, *Answer in the spec*, *To open questions*
  (into the change's `open-questions.md`, a reply ready), *Fix with the agent*, *Reply*, *Resolve*; *Fix all with
  the agent* (it also drafts a reply per comment: *Post the replies and resolve*), *Comment*, *Merge* (approved, or
  your own pull request), *Ask them to look again*. The send form becomes *Send the fixes* (same pull request).
- **Details** shows the verdict (*changes requested by ana*, *approved*, *merged by ana*, *closed*), the open
  comments and *See the feedback*.
- **No gh needed:** GitHub through the account you are signed in with in VS Code (Accounts - asked once, in the
  browser); gh only when there is none. Pushing goes through VS Code's own Git, with its sign-in.

## 0.18.1

- **Send for review says where it stopped, and finishes after:** a step that fails (a push GitHub refused, a pull
  request gh couldn't open) shows its reason in a message and on the page, which no longer redraws it away; work
  saved on the review branch but not on GitHub yet shows in Details and on the page (*Not on GitHub yet*) with
  *Send for review* to finish it.
- **No waiting for a password:** git and gh run without holding the window and never stop to ask for a password
  they can't be given - they fail with the reason instead.

## 0.18.0

- **Review the changes:** one page for a change, a group or the whole project with what changed since the last
  commit - each piece as text taken out (red) and put in (green), *Undo this piece*, *Undo all of it*, *Open*,
  *Side by side*. It opens from Details (*Review the changes*), the palette, and after an agent run (*Review the
  Changes* in its message).
- **Send for review, no commands:** on the same page (and in Details) - a branch of its own (`spec/<change>`, from
  develop or main), the change's folder committed with the title and text you see, pushed, and a pull request
  opened on GitHub (or the open one updated); its link opens. Only the change's files go in.
- **The pull request in Details:** *Pull request #12 - in review / merged*, its checks (passed, failed, running),
  a link to GitHub; merged: *Done: back to develop* (switch, pull, the branch removed).
- **Revert only when it is one:** when a document is already written from the edited file as it is now, going back
  would put that one out of date - Details says so (*No Revert: ...*) instead of a Revert button that only moves
  the problem.
- **Validate says what it found:** a message (valid, and what OpenSpec checks: the form, not whether the documents
  agree), the details in the LazySpec output when not valid.

## 0.17.1

- **Revert asks without blocking the diff:** *Revert* and *Cancel* are on the diff's title bar and in a
  notification, so the diff can be scrolled through first (the dialog before covered it); the diffs close after.
  The button reads *Revert* (no `...`).
- **Revert to the commit keeps the file's line endings:** a CRLF file put back from git's LF copy stayed changed in
  Undo with nothing in it. Undo names such a file *line endings only*.

## 0.17.0

- **Validate in Details:** a change has *Validate* next to Read (`openspec validate <change> --strict`), a group
  *Validate all* (each of its changes, one after the other), in the OpenSpec terminal - fast, no agent.

## 0.16.0

- **Revert, the third way out of "out of date":** next to *Update with the agent* and *Mark in sync*, *Revert...*
  puts back what the documents were written from - the committed version when it is that one, else requirement by
  requirement from the texts LazySpec noted (a changed one back, an added one out, a removed one in again). It
  opens the diff first (now, and as it will be) and asks; a file changed outside its requirements with no commit
  to go back to is said, not touched.
- **A group's Details shows what is out of date** in it (its changes and their documents, each a link), with
  *Update with the agent*, as the overview and a change's Details do.

## 0.15.1

- **Answer Claude Code shows its question.** After a run in the background, *Answer It* opens a page with what
  Claude Code said last (its question and options) above the text area for your answer, instead of a one-line box
  with the question hidden in the output channel.
- **The agent leaves a change's group alone:** writing a document, it no longer edits `.openspec.yaml` (it had
  put an ungrouped change into a group of its choosing, so the change seemed gone from *Ungrouped*).

## 0.15.0

- **New Change can make a new group:** *New module...* (by the project's `groupLabel`) at the end of the group list
  asks its name, what it is and what it requires, and adds it to `groups:` in `openspec/config.yaml` (the next
  number as its id when the ids are numbers).
- **Longer answers in a page of their own:** what a change is about (for the agent) and a new group's description
  are written in a text area in the editor (*Ctrl+Enter* to confirm, *Escape* to cancel), not a one-line box.
- **Write the next document any time:** Details shows the change's next document to write (*Next: Proposal*, or
  what the schema starts with, then Design, Tasks ...) with *Write with the agent* and *From the template*; an
  empty change's Read page offers it too. Leaving New Change at its proposal step no longer leaves no way back. New
  Change asks for the schema's first document, not always the proposal (the `tiny` schema starts with specs).

## 0.14.2

- **Update with the agent** in Details goes straight to the agent (no second question; *Mark in sync* is the button
  next to it), without the `...`. The menu's *Sync Out-of-Date Documents* still asks.
- **Editing shows:** in the Formatted Editor the caret is Netmedia red, the block it is in is marked at its left,
  and the editing bar has a red line and *Editing* while you type.
- **The Read page says it is read-only:** a *Read-only* badge by its title (its tooltip: click an item, then Edit
  opens it in the editor).

## 0.14.1

- **The Formatted Editor spaced as the Read page:** the same side margins, paragraphs, tight list items and inline
  code; the editing bar in one compact row (it scrolls when the editor is narrow), so the document starts right
  under it.

## 0.14.0

- **Overview in Details.** The project as a whole: how far the work is (tasks, a bar), the changes by stage,
  counts (changes, tasks, specs, archived, out of date), each group (or change) with how far it is, what is out of
  date with *Update with the agent*, and what changed lately - every row a link. It is what Details shows when
  nothing is chosen (as when the project opens), the **Overview** button in the Plan's title bar and the status bar
  open it, and every item in Details has an *Overview* link back to it.
- **More room on the pages:** the Read page and the Formatted Editor have half the side margins and use more of a
  wide editor.
- **Lists in the Formatted Editor as on the Read page:** tight items, bullets and numbers in the text's colour.

## 0.13.0

- **Netmedia's colours.** Accents now come from netmedia.io: its red (changes in progress, groups, specs, section
  titles, the active tab, headings, links and the Read button), green (tasks and what is done) and amber
  (proposals, why, dependencies), in a light and a dark shade; high contrast keeps the theme's own. The trees take
  them as contributed colours (`lazyspec.accent`, `lazyspec.green`, `lazyspec.amber`, `lazyspec.ink`), which a
  theme or `workbench.colorCustomizations` can change.
- **Details:** Read and the actions in a small button group at the top right (under the title when the pane is
  narrow); tasks and changes with a pie of how far they are; narrower margins; the Netmedia line in a card above
  the pane's foot.
- **Everything in a group's Details is a link:** what it requires and what requires it, its changes, its
  capabilities (the spec in the Scope, or the delta spec) and the dependencies on other groups (the change and the
  group). They show in Details, with **Back** to return.
- **The Formatted Editor looks like the Read page:** the same width, type, headings and links.

## 0.12.2

- **The Netmedia line stays in view.** The foot of Details (LazySpec, by Netmedia, netmedia.agency, help and keys)
  is fixed at the bottom of the pane, in two lines; only what is above it scrolls.

## 0.12.1

- **More colour.** The panes and pages keep VS Code's look and the theme's own colours, now with its chart colours
  as accents: the documents of a change by kind (proposal yellow, specs blue, design purple, tasks green), groups
  purple, changes in progress blue, requirements, scenarios and sections in VS Code's symbol colours. In Details
  every section title and count box has its hue (tasks green, specs and requirements blue, documents purple, why
  yellow, dependencies orange); the Read page colours its headings, the active tab and the file headers.
- **The project in the status bar:** *LazySpec: acme-portal 8/11* (with several projects, how many).
- **Who makes it.** The foot of Details shows LazySpec's version, *by Netmedia*, https://netmedia.agency and
  *? help and keys*, as the terminal UI does.
- **Scope says when it is empty.** A project with no specs yet shows *No specs yet* and where they come from,
  instead of a blank pane.

## 0.12.0

- **New Change works the same everywhere.** The terminal UI (`n`), VS Code (New Change) and LazySpec for Claude
  (`new_change`) ask the change's name, its **group** (when the project has groups: `x-group:` in its
  `.openspec.yaml`) and its **schema** (when there is more than one, e.g. `tiny` for a small change). The terminal
  UI now also asks how to start the proposal, as VS Code does: the agent writes it from your description, from the
  schema's template, or later.
- **Initialize OpenSpec from the terminal UI.** Where there is no `openspec/`, `Enter` runs `openspec init` in that
  terminal (the OpenSpec CLI installed first when it is missing, asked), then opens the project.
- **LazySpec for Claude 0.11.0: saved wholes.** `save_bundle` saves several changes (or groups) as one whole for
  the client, under `lazyspec: bundles:` in `openspec/config.yaml`, and `remove_bundle` takes one out. Before,
  Claude could only read and export one that was already saved.
- **A new look, VS Code's own.** Every pane and page now uses only the theme's colours, VS Code's buttons and
  action bars, and icons drawn like codicons. Colour shows only where something needs a look or is done: out of
  date in the warning colour, done in the passed colour, added, modified and removed in Source Control's colours.
- **Details:** a header with the item's state, its **Read** button and icon actions (Source, Export, Archive),
  progress as a thin bar, counts in boxes (tasks, specs, documents, out of date), and out of date as a warning
  notice with **Update with the agent** and **Mark in sync**. Rows behave like list rows.
- **Read:** tabs like the panel's, an action bar (Edit, Done, Agent, Delete; Source, Export and Refresh as icons),
  file headers that stay on top while you scroll, VS Code's checkboxes for tasks, and a quieter selection (a bar in
  the margin).
- **Plan, Scope and Undo:** the title bars keep only New Change, Find and Refresh (Sync All when something is out
  of date); the rest is in the `...` menu. On a row, only Read, or Edit and Agent, show inline; Export and Delete
  are in the right-click menu. Each view says what it holds (`3 changes · 6/8`, `5 specs`). Out of date reads
  `6/8 · out of date` instead of `! 6/8`. Undo shows the file's name and then its folder, as Source Control does.
- **The status bar** names the product (`LazySpec 6/8`), and its tooltip lists specs, changes, tasks and what's out
  of date.

## 0.11.0

- **Start in a project without OpenSpec.** The sidebar's **Initialize OpenSpec Here** runs `openspec init` in a
  terminal in the project's root (and installs the OpenSpec CLI first when it is missing, asked). The project
  opens in the sidebar as soon as `openspec/` is there - also after a clone or a pull.
- **The first change.** An empty Plan has a **New Change** button. After New Change (there, or the `+` in the Plan's
  title bar) LazySpec asks how to start its proposal: **write it with the agent** (Claude Code, from your
  description, by `openspec instructions proposal`), **start from the template** (`proposal.md` from the schema's
  template, titled after the change, opened formatted), or later.
- **A click on a group reads it.** In the Plan by group, clicking a group (a module, a phase) opens it in Read -
  its changes as one - as the Read button on its row does. Its arrow still folds it.
- **Undo several, or all.** In the Undo view select several rows (`Ctrl`/`Shift`-click) and undo them together;
  **Undo All** (its title bar) puts everything in `openspec/` back as committed. The same in the terminal UI:
  `Space` marks, `a` marks all, `Enter` undoes the marked, `A` undoes everything.
- **A sync taken back fully.** Undoing a document of a change whose out-of-date record (`.lazyspec-sync.json`)
  changed since the last commit - it was synced, or marked as in sync - offers to put the record back too, so what
  is out of date shows again. Undo All does it by itself.
- **Fixed: Undo in a project below its repository's top** (a monorepo's `apps/portal`, `examples/acme-portal`): the
  pieces of a changed file were missing, and undoing a piece or a new file failed - git names files from the
  repository's top. Both the terminal UI and the extension now name them from the project's folder.

## 0.10.0

- **`netmedia.yaml`**: the settings every Netmedia tool shares - the export folder (`exportDir`) and the DeepL and
  Hasek settings (`translation:`) - are read from `netmedia.yaml` in the project's root first, on every surface
  (the terminal UI and exports, the extension, LazySpec for Claude). The netmedia plugin writes it on the
  ticket-process too, where there is no `openspec/`.
- Older projects keep working: `netmedia: exportDir:`, `translation:` and `lazyspec: exportDir:` in
  `openspec/config.yaml` are still read when `netmedia.yaml` does not set them. LazySpec writes neither block
  into `config.yaml`.
- A DeepL key in either file is refused (both are in git).
- `project_context` (LazySpec for Claude) shows `netmedia.yaml` next to `openspec/config.yaml`.

## 0.9.0

- **Out of date is shared with the team.** What a change's documents were written from is kept in the change's
  own folder, `openspec/changes/<change>/.lazyspec-sync.json`, and committed with it - no longer in
  `.lazyspec/sync.json`, which was one per person and not committed. A change a teammate updated or marked as in
  sync is in sync for everyone who pulls it, instead of showing `!` for work already done.
- The file is written only when it changes, byte for byte the same by LazySpec, the extension and LazySpec for
  Claude (JSON with 2 spaces, keys in ordinal order, LF); paths are from the change's folder (a renamed change
  keeps its notes) and each requirement text is kept once.
- An archived or deleted change takes its notes with it (the old file kept every change forever).
- A change without a file of its own takes what `.lazyspec/sync.json` noted for it, once.
- Undo leaves the notes out (they aren't an edit) and deletes them with a new change it undoes; a change's
  *modified* time leaves them out too.
- Windows PowerShell 5.1 orders a document's files as PowerShell 7 and the extension do (lower-cased, ordinal): it
  sorted `name-more/` before `name/`, so its notes differed. A document noted there before is noted again once.

## 0.8.0

- **Item ids** (`OSN-T-04`: `<KEY>-<KIND>-<nn>`) at the start of tasks, requirement and scenario headings (also
  `Zahtjev:` / `Scenarij:`, `Anforderung:` / `Szenario:`) and open questions' and decisions' list lines
  (`- OSN-Q-02 ...`): read into every find result (`id`, also in the MCP server's `find`), shown as a label of
  their own in the plan's tasks and in Find. Find takes an id or its beginning (`OSN-T-04`, `OSN-T-0`, `OSN-T`,
  `osn`): the exact id first, then the others in id order, then text matches.
- `openspec/keys.yaml`: the keys and the retired ids; a retired id found shows what became of it and its
  successors.
- `openspec/project-tasks.md`: the project's own tasks, as *Project tasks* first in the plan and in Find.

## 0.7.0

- **Word and PDF exports are Netmedia documents**, made by the `netmedia-document` generator as every Netmedia
  document: the Netmedia cover (the logo, the title, subtitle, date and the cover's lines), the table of contents
  in the export's language, the template's styles, header and footer. The installed `netmedia-document` plugin
  is used (the latest Netmedia template), else LazySpec's own copy in `tools/lazyspec/netmedia-document/`
  (`tools/update-netmedia-document.ps1` refreshes it). Needs Python 3.10+ with `python-docx`; PDF: Microsoft
  Word exports the Word document. A project's own copy of the template: `documentTemplate:` / `-Template`.
- The document theme (`documentTheme:` / `-Theme`) is HTML's look only; LazySpec's own Word and PDF engines
  (and pandoc) are gone.
- LazySpec's documents (`docs/`) are built like every Netmedia repository's: `docs/documents.json` and
  `docs/build-documents.ps1`; the demo project's exports with `docs/build-examples.ps1`.

## 0.6.1

- Tab / Shift+Tab: the next / previous pane - the Scope, the Plan, Undo, the Details, as in the terminal UI; the
  side bar's views in that order.

## 0.6.0

- The same letters as LazySpec in the terminal: Ctrl+Alt+R refresh (was Read), Ctrl+Alt+Enter Read, Ctrl+Alt+Y
  out of date (the change selected); T, U, A, P, S, D, H as before. The terminal UI took them over: p / s / d
  the plan, the scope, the details, h back to the document, A (Shift) archive, o sort, . archived.

## 0.5.3

- The panes without a chord, the same letters everywhere: Ctrl+Alt+P / S / D / U / H (Plan, Scope, Details, Undo,
  here: the document); on a Mac Control+Option (⌃⌥) and the same letters - also for find (T), Read (R), the agent (A).

## 0.5.2

- The agent in the background, visible: a spinner in the status bar (what, how long, its last step; a click:
  its output), the changes it updates spinning in the Plan (updating...), its steps in the output as they
  happen (Claude Code's stream); Show Claude Code's Output and Stop Claude Code in the Plan's menu.

## 0.5.1

- Help and Keys (the ? in the Plan's title bar, the LazySpec menu of a document): every key, Windows / Linux and
  Mac side by side (this computer's marked), Find's filters, the formatted editor; a link to change them.

## 0.5.0

- Find: each result's document (TASKS, DESIGN ...) and kind on a small line of its own; in:<document> and
  is:<kind> typed with the words (in:design, in:open, is:task, is:req ...).
- A document opened from LazySpec (find, the trees, Details) is focused, the cursor at the item: the
  keyboard scrolls it right away.
- The panes: Ctrl+; then P (Plan), S (Scope), D (Details), U (Undo), E (the document); Mac Cmd+;.

## 0.4.2

- A document's link without an item (Details' documents and capabilities) opened the Markdown source: now
  the formatted editor too.

## 0.4.1

- Everything formatted: tasks, task groups, requirements, scenarios, sections, find results and Details links
  open their document in the formatted editor, scrolled to the item and marked.
- openspec's Markdown opens formatted wherever it is opened from (lazyspec.openMarkdownFormatted, on by
  default: workbench.editorAssociations); Source still opens the Markdown.

## 0.4.0

- A formatted editor (Milkdown): Edit opens the item alone, formatted, with Save / Cancel; documents open in it
  too. A bar for headings, bold, italic, strikethrough, code, lists, task lists, links, tables, code blocks,
  quotes, rules; Markdown shortcuts. Only the lines you edit change in the file; the rest stays byte for byte.
- The title bar of any Markdown file: Formatted, and a LazySpec menu (formatted editor, source, preview, Read,
  export as a document).
- Refresh in Read and in Details (the views' title bars had it).

## 0.3.1

- Sync All Out-of-Date Changes... (the Plan's title bar, the status bar's count), and Sync on several selected
  changes: one agent run for all of them (each validated and marked after), or all marked as in sync.

## 0.3.0

- Sync Out-of-Date Documents, update them: the agent done, the change marked as in sync by itself (background:
  exit code 0 and openspec validate passes; here: Claude Code as the terminal itself, asked when it ends; a
  saved prompt done outside: offered), against what the agent was given (<prompt>.sync.json, the same as
  LazySpec's): a document it left unchanged is in sync, a spec edited meanwhile still shows.

## 0.2.1

- The built-in LazySpec (export, the terminal UI): after the agent brings a change's documents up to date,
  it marks the change as in sync by itself (background: exit code 0 and validated; here: asked).

## 0.2.0

Everything LazySpec's terminal UI does, on the same files:

- Read: a change, spec, group or changes as one, formatted, a tab per document; its tasks, requirements,
  scenarios and sections selectable (Ctrl/Cmd: several): edit, done, delete, the agent; Source.
- Items in the trees: a document's sections, a spec's sections; several selected; edit (F2; a task's text in
  place; a main spec through a MODIFIED change), done (Space), delete (Delete; the main specs through a
  REMOVED / MODIFIED change), the agent (change it, write it again).
- The agent (Claude Code): here, in the background (answer it after), or the prompt saved; remembered.
- Out of date: ! in the plan, what changed in the details, update (the agent) or mark in sync; the same
  .lazyspec/sync.json as LazySpec.
- Undo: the changes since the last commit by file and piece, their diffs, undone piece by piece.
- Find: buttons per result (read, edit, done, agent, delete), by document, several at once.
- Changes as one (saved wholes in config.yaml: read, save, remove), groups as one, export in another language,
  sort, help; documents open formatted or as source (lazyspec.documents).

## 0.1.2

- A folder without `openspec/` at its top: the projects up to three levels below it (a monorepo,
  `apps/portal`, `examples/acme-portal`), each its own part of the Plan and the Scope.

## 0.1.1

- Opening a folder with an openspec folder (`code .` there) shows LazySpec's sidebar, the Plan's first item
  selected and its details shown (`lazyspec.openOnStartup`: false to keep the Explorer).

## 0.1.0

- The Plan (by group, or flat) and the Scope as trees: changes with their documents, tasks with checkboxes,
  delta specs down to scenarios; specs with their requirements and scenarios.
- Details of the selected change, group or spec.
- Find: task numbers, words, a kind, one group.
- Validate, new change and archive through the OpenSpec CLI.
- Export for the client (PDF, Word, HTML): the specification, a change, chosen changes, groups, saved bundles,
  any Markdown file; through LazySpec's lazyspec.ps1 (the project's or the one built in).
- LazySpec's terminal UI in an editor tab.
