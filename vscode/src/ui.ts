// The look LazySpec's pages share (Details, Read, Help): VS Code's own - its theme tokens only, its buttons and
// action bars, its section headers and list rows - and a few line icons drawn like codicons (16 px, currentColor).

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const PATHS: Record<string, string> = {
  edit: '<path d="M11.2 2.3l2.5 2.5-7.9 7.9-3.3.8.8-3.3z"/><path d="M9.8 3.7l2.5 2.5"/>',
  check: '<path d="M3 8.5l3 3 7-7"/>',
  trash: '<path d="M2.5 4.5h11M6 4.5V2.8h4v1.7M4.2 4.5l.7 9h6.2l.7-9"/>',
  sparkle: '<path d="M8 1.8l1.4 4 4 1.4-4 1.4L8 12.6 6.6 8.6l-4-1.4 4-1.4z"/><path d="M12.5 11v3M11 12.5h3"/>',
  code: '<path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5"/>',
  export: '<path d="M8 10V2.5M5 5.5l3-3 3 3"/><path d="M3 9v4h10V9"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.6-3.7"/><path d="M13 2.5v3h-3"/>',
  book: '<path d="M2 3.5h4.2C7.2 3.5 8 4.3 8 5.3v8.2c0-.8-.7-1.5-1.5-1.5H2zM14 3.5H9.8C8.8 3.5 8 4.3 8 5.3v8.2c0-.8.7-1.5 1.5-1.5H14z"/>',
  archive: '<path d="M2 2.8h12v3H2zM3 5.8v7.4h10V5.8M6.5 8.5h3"/>',
  warning: '<path d="M8 2.2l6.3 11H1.7z"/><path d="M8 6.5v3.2M8 11.3v.2"/>',
  settings: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
  file: '<path d="M3.5 1.5h5.5l3.5 3.5v9.5h-9z"/><path d="M9 1.5V5h3.5"/>',
  layers: '<path d="M8 2l6 3-6 3-6-3z"/><path d="M2 8l6 3 6-3M2 11l6 3 6-3"/>',
  change: '<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="12.5" r="1.5"/><path d="M4.5 5v6M11.5 11V7a2.5 2.5 0 0 0-2.5-2.5H7M8.5 3L7 4.5 8.5 6"/>',
  spec: '<path d="M3 2.5h10v11H3z"/><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3"/>',
  checklist: '<path d="M2 4l1.5 1.5L6 3M2 10l1.5 1.5L6 9"/><path d="M8 4.5h6M8 10.5h6"/>',
  pass: '<circle cx="8" cy="8" r="6"/><path d="M5.3 8.2l1.9 1.9 3.5-3.7"/>',
  circle: '<circle cx="8" cy="8" r="5.5"/>',
  arrow: '<path d="M3 8h10M9 4l4 4-4 4"/>',
  sync: '<path d="M13 8a5 5 0 0 1-8.7 3.4M3 8a5 5 0 0 1 8.7-3.4"/><path d="M11.8 1.8v2.8H9M4.2 14.2v-2.8H7"/>',
};

/** A line icon, sized like a codicon. */
export function icon(name: string, cls = ''): string {
  return `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 16 16" aria-hidden="true">${PATHS[name] || ''}</svg>`;
}

/** The styles every page starts with. */
export const BASE_CSS = `
* { box-sizing: border-box; }
/* Netmedia's colours (netmedia.io): its red, green and amber, in the shade for a light or a dark theme; high
   contrast keeps the theme's own. */
body { --nm-accent: #db363f; --nm-accent-text: #c92030; --nm-soft: rgba(219, 54, 63, .07); --nm-green: #3e9c6a; --nm-amber: #c98a1c; --nm-ink: #6b6b6b;
  --nm-btn: #db363f; --nm-btn-hover: #c92030; --nm-btn-fg: #fff; }
body.vscode-dark { --nm-accent: #ff747c; --nm-accent-text: #ff8a91; --nm-soft: rgba(255, 116, 124, .09); --nm-green: #5cbf8a; --nm-amber: #e0a63e; --nm-ink: #a9adb4;
  --nm-btn: #db363f; --nm-btn-hover: #e73942; }
body.vscode-high-contrast, body.vscode-high-contrast-light { --nm-accent: var(--vscode-textLink-foreground); --nm-accent-text: var(--vscode-textLink-foreground); --nm-soft: transparent;
  --nm-green: var(--vscode-testing-iconPassed); --nm-amber: var(--vscode-editorWarning-foreground); --nm-ink: var(--vscode-foreground);
  --nm-btn: var(--vscode-button-background); --nm-btn-hover: var(--vscode-button-hoverBackground); --nm-btn-fg: var(--vscode-button-foreground); }
body { margin: 0; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); }
.ico { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.2; stroke-linecap: round; stroke-linejoin: round; vertical-align: -3px; }
a { color: var(--nm-accent-text); text-decoration: none; cursor: pointer; }
a:hover { color: var(--nm-accent-text); text-decoration: underline; }
.muted { color: var(--vscode-descriptionForeground); }
.mono { font-family: var(--vscode-editor-font-family); }

/* Buttons: VS Code's. */
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 26px; padding: 2px 12px; border: 1px solid transparent; border-radius: 4px;
  font: inherit; line-height: 18px; cursor: pointer; background: var(--nm-btn); color: var(--nm-btn-fg); white-space: nowrap; }
.btn:hover { background: var(--nm-btn-hover); }
.btn.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
.btn.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
.btn[disabled] { opacity: .5; cursor: default; }
/* Working: a small spinner before the label. */
.btn.busy { opacity: .85; }
.btn.busy::before { content: ''; width: 11px; height: 11px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: nm-spin .7s linear infinite; flex: none; }
.btn.busy .ico { display: none; }
@keyframes nm-spin { to { transform: rotate(360deg); } }

/* Action-bar buttons: an icon (and a word), the toolbar's hover. */
.act { display: inline-flex; align-items: center; gap: 4px; height: 22px; min-width: 22px; padding: 0 3px; border: none; border-radius: 5px; background: none;
  color: var(--vscode-icon-foreground, var(--vscode-foreground)); font: inherit; cursor: pointer; white-space: nowrap; }
.act.label { padding: 0 6px 0 4px; }
.act:hover:not([disabled]) { background: var(--vscode-toolbar-hoverBackground); }
.act[disabled] { opacity: .4; cursor: default; }
.btn:focus-visible, .act:focus-visible, .row:focus-visible, .tab:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
.sep { width: 1px; height: 16px; background: var(--vscode-panel-border); margin: 0 4px; flex: none; }

/* Accent hues: Netmedia's, above. A section, a
   count or an icon takes one with h-<hue>; tint colours an icon or text in it. */
.h-accent { --hue: var(--nm-accent); } .h-green { --hue: var(--nm-green); } .h-amber { --hue: var(--nm-amber); } .h-ink { --hue: var(--nm-ink); }
.tint { color: var(--hue); }

/* Section headers and list rows: the side bar's, with the section's hue. */
.section { margin-top: 14px; }
.section-title { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em;
  color: var(--hue, var(--vscode-sideBarSectionHeader-foreground, var(--vscode-descriptionForeground))); margin: 0 0 4px; }
.section-title::before { content: ''; width: 3px; height: 11px; border-radius: 2px; background: var(--hue, currentColor); flex: none; }
.section-title .count { font-weight: 400; color: var(--vscode-descriptionForeground); text-transform: none; letter-spacing: 0; }
.row { display: flex; align-items: center; gap: 6px; min-height: 22px; padding: 1px 6px; margin: 0 -6px; border-radius: 3px; color: inherit; cursor: pointer; }
.row:hover { background: var(--vscode-list-hoverBackground); color: var(--vscode-list-hoverForeground, inherit); text-decoration: none; }
.row .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row .n { color: var(--vscode-descriptionForeground); font-variant-numeric: tabular-nums; white-space: nowrap; }
.row.static { cursor: default; }
.row.static:hover { background: none; }

/* Change colours: the source control view's. */
.add { color: var(--vscode-gitDecoration-addedResourceForeground); }
.mod { color: var(--vscode-gitDecoration-modifiedResourceForeground); }
.del { color: var(--vscode-gitDecoration-deletedResourceForeground); }
.ok { color: var(--nm-green); }
.warn { color: var(--vscode-editorWarning-foreground); }
.off { color: var(--vscode-disabledForeground); }

/* Progress: the workbench's own bar colour, thin. */
.meter { height: 4px; border-radius: 2px; background: var(--vscode-scrollbarSlider-background); overflow: hidden; }
.meter > i { display: block; height: 100%; background: var(--nm-green); border-radius: 2px; }


/* Counts: LazyBicep's stat boxes. */
.stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 6px; }
.stat { border: 1px solid var(--vscode-panel-border, var(--vscode-widget-border)); border-left: 3px solid var(--hue, var(--vscode-panel-border)); border-radius: 4px; padding: 5px 8px; min-width: 0; }
.stat b { display: block; font-size: 1.25em; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1.3; color: var(--hue, inherit); }
.stat span { display: block; color: var(--vscode-descriptionForeground); font-size: .9em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.stat.warn { --hue: var(--vscode-editorWarning-foreground); border-color: var(--vscode-editorWarning-foreground); }
.stat.warn b { color: var(--vscode-editorWarning-foreground); }

/* A notice in the page: the editor's inline warning. */
.callout { border-left: 3px solid var(--vscode-editorWarning-foreground); background: var(--vscode-inputValidation-warningBackground, var(--vscode-textBlockQuote-background));
  padding: 8px 10px; border-radius: 0 3px 3px 0; margin-top: 12px; }
.callout .head { display: flex; align-items: center; gap: 6px; font-weight: 600; margin-bottom: 4px; }
.callout .head .ico { color: var(--vscode-editorWarning-foreground); }
.callout .actions { margin-top: 8px; }

.pill { display: inline-flex; align-items: center; gap: 5px; font-size: .9em; color: var(--vscode-descriptionForeground); }
.pill::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: currentColor; flex: none; }
.pill.draft::before { background: transparent; border: 1px solid var(--vscode-descriptionForeground); }
.pill.on::before { background: var(--nm-accent); }
.pill.done::before { background: var(--nm-green); }
.pill.arch::before { background: var(--vscode-disabledForeground); }
.pill.stale::before { background: var(--vscode-editorWarning-foreground); }
.pie { color: var(--nm-green); }
.pie .part { stroke-width: 5.5; stroke-linecap: butt; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
`;

/** Where a list of tasks stands, as its icon: not started, a pie as far as it is done, or done. */
export function progress(done: number, total: number): string {
  if (total && done >= total) { return icon('pass', 'ok'); }
  if (!done) { return icon('circle', 'off'); }
  const c = 2 * Math.PI * 2.75, f = done / total;
  return `<svg class="ico pie" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><circle class="part" cx="8" cy="8" r="2.75" stroke-dasharray="${(f * c).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 8 8)"/></svg>`;
}

/** A meter, its share done. */
export function meter(done: number, total: number): string {
  const pct = total ? Math.round((100 * done) / total) : 0;
  return `<div class="meter${total && done === total ? ' done' : ''}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>`;
}
