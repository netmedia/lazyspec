// Display metadata carried with annotation geometry into the minimap and its lens.
import { ANNOTATION_TYPES, type AnnotationType } from '../../protocol';
import type { Marker } from '../minimap/measureMarkers';

export interface AnnotationMarker extends Marker {
  annotationType: AnnotationType;
  label: string;
  color: string;
}

export function isAnnotationMarker(marker: Marker): marker is AnnotationMarker {
  return marker.kind === 'bookmark' && 'annotationType' in marker &&
    ANNOTATION_TYPES.some(type => type === marker.annotationType) &&
    'label' in marker && typeof marker.label === 'string' && 'color' in marker && typeof marker.color === 'string';
}
