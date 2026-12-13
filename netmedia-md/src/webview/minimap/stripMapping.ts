// Shares the measured page-to-strip projection and the strip's live scroll offset with the change ruler.

export interface StripProjection {
  readonly scaleY: number;
  readonly pageHeight: number;
  readonly dpr: number;
}

export interface StripMapping {
  readonly projection: StripProjection;
  readonly contentTop: number;
}

export const STRIP_MAPPING_CHANGED = 'md-minimap-strip-mapping';
export const STRIP_PROJECTION_CHANGED = 'md-minimap-strip-projection';
const mappings = new WeakMap<HTMLElement, StripMapping>();

export function getStripMapping(view: HTMLElement): StripMapping | undefined {
  return mappings.get(view);
}

export function publishStripMapping(view: HTMLElement, mapping: StripMapping | undefined): void {
  const previous = mappings.get(view);
  if (mapping) mappings.set(view, mapping);
  else if (!mappings.delete(view)) return;
  view.dispatchEvent(new Event(STRIP_MAPPING_CHANGED));
  if (previous?.projection !== mapping?.projection) view.dispatchEvent(new Event(STRIP_PROJECTION_CHANGED));
}

/** Content coordinates before scrolling, with the same minimum, edge clamp and device-pixel snap as paintRegion. */
export function stripBandGeometry(top: number, height: number, { scaleY, pageHeight, dpr }: StripProjection): { top: number; height: number } {
  const scaledHeight = height * scaleY;
  const bandHeight = Math.max(2, scaledHeight);
  const bandTop = Math.max(0, Math.min(top * scaleY - (bandHeight - scaledHeight) / 2, pageHeight * scaleY - bandHeight));
  return { top: Math.round(bandTop * dpr) / dpr, height: Math.max(1, Math.round(bandHeight * dpr)) / dpr };
}
