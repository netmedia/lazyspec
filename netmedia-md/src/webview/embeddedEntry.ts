// Load the standard webview after setting the host's display-only image resolver.
import { setImageResolver } from './markdown/nodes/images';
import { resolveImage } from 'md:host';

export { MAX_DIAGRAM_PREVIEWS, renderDiagrams, renderDiagramsDetailed } from './embeddedDiagrams';
export type { DiagramError, DiagramPreview } from './embeddedDiagrams';

setImageResolver(resolveImage);
require('./main');
