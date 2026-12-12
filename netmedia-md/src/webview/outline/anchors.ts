// In-doc anchor links: a click on `[x](#slug)` scrolls to that heading inside the editor instead of asking the host.
// Runs on the editor DOM before sync.ts's page-level click handler and stops the event, so no `openLink` is posted.
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { anchorSlug } from '../../shared/slug';
import { collectHeadings, goToHeading } from './headings';

export function goToAnchor(view: EditorView, href: string): void {
  const slug = anchorSlug(href);
  const heading = collectHeadings(view.state.doc).find(h => h.slug === slug);
  if (heading) goToHeading(view, heading);
}

export function anchorPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        click: (view, event) => {
          const a = (event.target as HTMLElement).closest('a');
          const href = a?.getAttribute('href');
          if (!href?.startsWith('#')) return false;
          event.preventDefault();
          event.stopPropagation();
          if (event.button === 0 && !event.shiftKey && !event.altKey && (event.metaKey || event.ctrlKey || view.state.selection.empty)) {
            goToAnchor(view, href);
          }
          return true;
        },
      },
    },
  });
}
