// Project external-change bounds onto transient minimap and review-ruler canvases.
import { minimapPulseSurface } from '../minimap/minimap';
import { paintExternalPulse } from '../minimap/paint';
import { getStripMapping, STRIP_MAPPING_CHANGED, stripBandGeometry, type StripProjection } from '../minimap/stripMapping';

export type Band = { top: number; height: number };

export function pulseOverview(view: HTMLElement, bands: Band[]) {
  const started = performance.now();
  const strip = document.createElement('canvas');
  const ruler = document.createElement('canvas');
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--vscode-focusBorder').trim()
    || getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#0090f1';
  const fallbackPageHeight = document.documentElement.scrollHeight;
  for (const canvas of [strip, ruler]) {
    canvas.className = 'md-external-pulse md-external-fade';
    canvas.setAttribute('aria-hidden', 'true');
  }
  let projection: StripProjection | undefined;
  let contentTop: number | undefined;

  const attach = (canvas: HTMLCanvasElement, parent: HTMLElement | null | undefined) => {
    if ((canvas.parentElement ?? undefined) === (parent ?? undefined)) return false;
    canvas.remove();
    if (parent) {
      canvas.style.animationDelay = `-${performance.now() - started}ms`;
      parent.append(canvas);
    }
    return true;
  };

  const update = () => {
    const mapping = getStripMapping(view);
    const fitted = mapping?.projection;
    const stripChanged = attach(strip, fitted && minimapPulseSurface(view));
    const rulerChanged = attach(ruler, document.querySelector<HTMLElement>('.md-change-ruler'));
    if (strip.parentElement && fitted && (fitted !== projection || stripChanged)) {
      paintExternalPulse(strip, fitted.pageHeight * fitted.scaleY, bands.map(b => stripBandGeometry(b.top, b.height, fitted)), fitted.dpr, accent);
    }
    if (ruler.parentElement && (fitted !== projection || rulerChanged)) {
      const height = fitted ? fitted.pageHeight * fitted.scaleY : ruler.parentElement.clientHeight;
      const dpr = fitted?.dpr ?? (window.devicePixelRatio || 1);
      const rulerProjection = fitted ?? { dpr, scaleY: height / Math.max(height, fallbackPageHeight, 1), pageHeight: Math.max(height, fallbackPageHeight, 1) };
      paintExternalPulse(ruler, height, bands.map(b => stripBandGeometry(b.top, b.height, rulerProjection)), dpr, accent);
    }
    if (rulerChanged || contentTop !== mapping?.contentTop) {
      contentTop = mapping?.contentTop;
      ruler.style.translate = contentTop ? `0 ${-contentTop}px` : '';
    }
    projection = fitted;
  };
  const mappingChanged = () => {
    const mapping = getStripMapping(view);
    if (projection !== mapping?.projection) update();
    else if (contentTop !== mapping?.contentTop) {
      contentTop = mapping?.contentTop;
      ruler.style.translate = contentTop ? `0 ${-contentTop}px` : '';
    }
  };
  const detached = new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes, ...record.removedNodes]
      .some(node => node instanceof Element && node.classList.contains('md-change-ruler')))) update();
  });
  detached.observe(document.body, { childList: true });
  view.addEventListener(STRIP_MAPPING_CHANGED, mappingChanged);
  update();
  return () => {
    detached.disconnect();
    view.removeEventListener(STRIP_MAPPING_CHANGED, mappingChanged);
    strip.remove();
    ruler.remove();
  };
}
