// Editor image loading, sizing, selection and error recovery through the image node view.
import { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { expect, it, vi } from 'vitest';
import { parse } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { ImageView } from './view';

it('passes through load events and reserves cached dimensions for new views of the same image', () => {
  vi.useFakeTimers();
  const element = document.body.appendChild(document.createElement('div'));
  const bridge = { listImages: vi.fn(async () => []), action: vi.fn(async () => ({})) };
  const editor = new Editor({
    element,
    extensions: [...extensions(), ImageView.configure({ bridge })],
    content: '',
  });
  try {
    editor.commands.setContent(parse('![Screenshot](report.png)'));
    const img = element.querySelector('.md-img > img')!;
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
    expect(img.hasAttribute('width')).toBe(false);

    img.parentElement!.dispatchEvent(new MouseEvent('mousedown'));
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect(img.parentElement?.classList.contains('md-img-on')).toBe(true);
    img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(bridge.action).toHaveBeenCalledWith('open', 'report.png');

    img.dispatchEvent(new Event('error'));
    expect(element.querySelector('.md-img-is-broken .md-img-relink')).not.toBeNull();
    Object.defineProperties(img, { naturalWidth: { value: 1206 }, naturalHeight: { value: 2142 } });
    const loaded = vi.fn();
    element.addEventListener('load', loaded, true);
    img.dispatchEvent(new Event('load'));
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(element.querySelector('.md-img-is-broken')).toBeNull();

    editor.commands.setContent(parse('![Screenshot](report.png)\n\n![Same image](report.png)\n\n<img src="report.png" width="300">\n\n![Other](other.png)'));
    const duplicate = element.querySelector<HTMLImageElement>('img[alt="Same image"]')!;
    const sized = element.querySelector<HTMLImageElement>('img[width="300"]')!;
    const other = element.querySelector<HTMLImageElement>('img[alt="Other"]')!;
    expect(duplicate.getAttribute('width')).toBe('1206');
    expect(duplicate.style.aspectRatio).toBe('auto 1206 / 2142');
    expect(sized.getAttribute('width')).toBe('300');
    expect(sized.style.aspectRatio).toBe('auto 1206 / 2142');
    expect(other.hasAttribute('width')).toBe(false);
    expect(other.style.aspectRatio).toBe('');
  } finally {
    vi.runOnlyPendingTimers();
    editor.destroy();
    element.remove();
    document.querySelector('.md-imgbar')?.remove();
    vi.useRealTimers();
  }
});
