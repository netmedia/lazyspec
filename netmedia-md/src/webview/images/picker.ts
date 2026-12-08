// Image picker: "Upload from computer…" plus every image in the document's folder and subfolders.
// Shared by the "/" menu (Image), the image toolbar (Replace…) and the broken-image placeholder (Relink…).
import type { ImageRef } from '../../protocol';
import { Popup, filterItems, svg } from '../menus/popup';
import type { PopItem } from '../menus/popup';

interface PickOptions {
  anchor: DOMRect;
  title: string;
  /** Host round-trip (`listImages` → `images`). */
  list: () => Promise<ImageRef[]>;
  upload: () => void;
  choose: (img: ImageRef) => void;
  /** Runs when the picker closes without a pick (Esc, blur, click outside). */
  onCancel?: () => void;
}

const uploadIcon = () => svg('M4 15v4h16v-4', 'M12 4v11', 'M7.5 8.5L12 4l4.5 4.5');
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

function thumb(src: string): HTMLImageElement {
  const im = document.createElement('img');
  im.loading = 'lazy';
  im.decoding = 'async';
  im.alt = '';
  im.src = src;
  im.addEventListener('error', () => im.classList.add('md-thumb-broken'));
  return im;
}

export function pickImage(o: PickOptions): Popup {
  const p = new Popup('md-slash md-img-picker', 'listbox', o.title, { input: 'Search images in this folder…', onClose: (reason) => { if (reason === 'escape') o.onCancel?.(); } });
  p.input!.addEventListener('blur', () => setTimeout(() => p.close(), 0));
  let images: ImageRef[] | null = null;
  const done = (fn: () => void) => {
    p.onClose = undefined;
    p.close();
    fn();
  };
  const draw = () => {
    const upload: PopItem = {
      title: 'Upload from computer…',
      desc: images === null ? 'Loading images…' : images.length ? 'Copy an image file into the assets folder.' : 'No images in this folder yet.',
      icon: uploadIcon(),
      run: () => done(o.upload),
    };
    const files = (images ?? []).map((img) => ({ title: img.title, keys: img.detail, desc: img.detail, hint: fmtSize(img.size), tone: 'thumb', icon: thumb(img.preview), run: () => done(() => o.choose(img)) }));
    p.setItems([upload, ...filterItems(files, p.input!.value).slice(0, 100)]);
  };
  p.input!.addEventListener('input', draw);
  draw();
  p.place(o.anchor);
  p.focus();
  o.list().then((list) => { images = list; if (!p.closed) draw(); });
  return p;
}
