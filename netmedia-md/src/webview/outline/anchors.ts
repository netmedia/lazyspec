// In-doc anchor links: a click on `[x](#slug)` scrolls to that heading inside the editor instead of asking the host.
// Runs on the editor DOM before sync.ts's page-level click handler and stops the event, so no `openLink` is posted.
import { Plugin } from '@tiptap/pm/state';
import { collectHeadings, goToHeading } from './headings';

export function anchorPlugin(): Plugin {
  let wasFocused = false; // same rule as sync.ts: Cmd/Ctrl+click, or a plain click while the editor is not focused
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousedown: (view) => { wasFocused = view.hasFocus(); return false; },
        click: (view, event) => {
          const a = (event.target as HTMLElement).closest('a');
          const href = a?.getAttribute('href');
          if (!href?.startsWith('#') || !(event.metaKey || event.ctrlKey || !wasFocused || !view.editable)) return false;
          event.preventDefault();
          event.stopPropagation();
          let slug = href.slice(1);
          try { slug = decodeURIComponent(slug); } catch { /* keep raw */ }
          const h = collectHeadings(view.state.doc).find((x) => x.slug === slug.toLowerCase());
          if (h) goToHeading(view, h);
          return true;
        },
      },
    },
  });
}
