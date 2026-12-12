// Copy the whole rendered Mermaid drawing as PNG, with the current palette and no editor controls.
import { I } from '../menus/icons';
import { toast } from '../toast';
import { fontFaces } from '../fonts';

export async function diagramPng(svg: SVGSVGElement, background: string): Promise<Blob> {
  const { width, height } = svg.viewBox.baseVal;
  if (![width, height].every(size => Number.isFinite(size) && size > 0)) throw new Error('Invalid diagram bounds');
  const padding = 12;
  const w = width + 2 * padding, h = height + 2 * padding;
  const scale = Math.min(2, 8192 / Math.max(w, h), Math.sqrt(16_000_000 / (w * h)));
  const copy = svg.cloneNode(true) as SVGSVGElement;
  for (const key of ['width', 'height', 'max-width', 'max-height']) copy.style.removeProperty(key);
  copy.setAttribute('width', String(Math.max(1, Math.floor(width * scale))));
  copy.setAttribute('height', String(Math.max(1, Math.floor(height * scale))));
  for (const overlay of copy.querySelectorAll('.md-dg-hit, .md-dg-wire-preview')) overlay.remove();
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = fontFaces + '\n* { animation: none !important; }';
  copy.append(style);
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(canvas.width / w, canvas.height / h);
  context.drawImage(image, padding, padding, width, height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error('PNG encoding failed'));
  }, 'image/png'));
}

export function copyDiagramButton(artwork: () => SVGSVGElement | null, background = () => ''): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'md-diagram-button md-diagram-copy';
  button.title = 'Copy diagram as image';
  button.setAttribute('aria-label', button.title);
  button.append(I.image());
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  button.addEventListener('click', async (event) => {
    if (!event.isTrusted || button.hasAttribute('aria-busy')) return;
    const svg = artwork();
    if (!svg) return;
    const parent = button.closest('dialog') ?? document.body;
    button.setAttribute('aria-busy', 'true');
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('Image clipboard unavailable');
      const backdrop = background();
      const image = diagramPng(svg, backdrop && backdrop !== 'rgba(0, 0, 0, 0)' ? backdrop : getComputedStyle(document.body).backgroundColor);
      // Start the write on the click. Asynchronous rasterization can outlast user activation.
      await Promise.all([navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]), image]);
      toast('Diagram copied as an image', 1800, parent.isConnected ? parent : document.body);
    } catch {
      toast('Could not copy the diagram image', 1800, parent.isConnected ? parent : document.body);
    } finally {
      button.removeAttribute('aria-busy');
    }
  });
  return button;
}
