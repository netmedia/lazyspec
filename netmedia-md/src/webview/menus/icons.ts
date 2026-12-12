// Menu icons: one per block kind (shared by the "/" menu, "Turn into" and the block menu) plus the "/" menu's media icons.
import type { Kind } from '../blocks/blocks';
import { svg } from './popup';
import type { Icon } from './popup';

export const I = {
  sparkle: () => svg('M10 3l2.3 6.7L19 12l-6.7 2.3L10 21l-2.3-6.7L1 12l6.7-2.3z', 'M19 2v6', 'M16 5h6'),
  bullet: () => svg('M9.5 7H19', 'M9.5 12H19', 'M9.5 17H19', 'M5 7h.5', 'M5 12h.5', 'M5 17h.5'),
  image: () => svg('M4 5h16v14H4z', 'M4 16l5-5 4 4 3-3 4 4', 'M15.5 9.5h.01'),
  upload: () => svg('M4 15v4h16v-4', 'M12 4v11', 'M7.5 8.5L12 4l4.5 4.5'),
  table: () => svg('M4 5h16v14H4z', 'M4 10h16', 'M4 14.5h16', 'M10 5v14'),
  page: () => svg('M7 3h7l4 4v14H7z', 'M14 3v4h4', 'M10 13h5', 'M10 16.5h5'),
  divider: () => svg('M4 12h16'),
  diagram: () => svg('M9 3h6v4H9z', 'M4 17h6v4H4z', 'M14 17h6v4h-6z', 'M12 7v5', 'M7 17v-5h10v5'),
};

/** One icon per block kind, shared by the "/" menu, "Turn into" and the block menu. */
export const KIND_ICON: Record<Kind, () => Icon> = {
  text: () => '¶', h1: () => 'H1', h2: () => 'H2', h3: () => 'H3', bullet: () => I.bullet(), ordered: () => '1.',
  task: () => '☑︎', quote: () => '❝', code: () => '</>',
};
