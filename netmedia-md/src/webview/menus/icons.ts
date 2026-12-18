// Shared stroke icons for formatting, block kinds and media in the editor menus.
import type { Kind } from '../blocks/blocks';
import { svg } from './popup';
import type { Icon } from './popup';

export const I = {
  lightbulb: () => svg('M9 18v-2c0-1.6-3-3-3-6a6 6 0 1 1 12 0c0 3-3 4.4-3 6v2z', 'M10 21h4', 'M12 1v1', 'M2 9h1', 'M21 9h1'),
  comment: () => svg('M3 4h18v13H9l-6 4z'),
  todo: () => svg('M4 4h16v16H4z', 'm7 12 3 3 6-7'),
  bug: () => svg('M7 10a5 5 0 0 1 10 0v5a5 5 0 0 1-10 0z', 'M9 5 7 3m8 2 2-2M3 9l4 2m10 0 4-2M3 15h4m10 0h4M4 21l4-3m8 0 4 3', 'M7 11h10'),
  question: () => svg('M9 8a3 3 0 1 1 5 2.2c-1.2 1-2 2-2 3.8', 'M12 18h.01', 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z'),
  note: () => svg('M5 3h10l4 4v14H5z', 'M9 11h6m-6 4h6'),
  editMark: () => svg('M12 3v10', 'M7 8h10', 'M7 19h10'),
  removeMark: () => svg('M6 6l12 12', 'M18 6L6 18'),
  link: () => svg('M10 13.5a4 4 0 0 0 5.7 0l4-4a4 4 0 0 0-5.7-5.7l-2.3 2.3',
    'M14 10.5a4 4 0 0 0-5.7 0l-4 4a4 4 0 0 0 5.7 5.7l2.3-2.3'),
  bookmark: () => svg('M6 4h12v16l-6-4-6 4z'),
  suggestEdit: () => svg('M3 21l1-5L16 4l4 4L8 20z', 'M13.5 6.5l4 4', 'M18 14v7', 'M14.5 17.5h7'),
  copy: () => svg('M8 8h12v12H8z', 'M4 16V4h12'),
  more: () => svg('M5 12h.1', 'M12 12h.1', 'M19 12h.1'),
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
