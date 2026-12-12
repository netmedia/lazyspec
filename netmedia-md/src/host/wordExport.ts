// Build a genuine Word document from the bounded export tree. The output contains no active content.
import {
  AlignmentType, Document, ExternalHyperlink, HeadingLevel, ImageRun, LevelFormat, Packer,
  Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType,
  type INumberingOptions, type IParagraphOptions, type IRunOptions, type ParagraphChild,
} from 'docx';
import type { ExportWarnings } from '../protocol';
import { rasterMedia, type Media } from './rasterMedia';
import { WORD_MAX_MEDIA, WORD_MAX_PNG, WORD_TAGS, type WordNode } from '../shared/wordExport';

type ReadImage = (src: string, limit: number) => Promise<Buffer | undefined>;
type Block = Paragraph | Table;
const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
const inline = new Set(['#text', 'a', 'b', 'br', 'code', 'em', 'i', 'img', 'mark', 's', 'strike', 'strong', 'sub', 'sup', 'u']);
const children = (node: WordNode) => node.children ?? [];
const clean = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
const strings = ['text', 'href', 'src', 'alt', 'png'] as const;

/** The webview is a separate trust boundary. Bound the tree before resolving assets or allocating Word objects. */
function validate(input: unknown): asserts input is WordNode[] {
  let count = 0, textBytes = 0, pngBytes = 0;
  const visit = (list: unknown, depth: number) => {
    if (!Array.isArray(list) || depth > 48) throw new Error('The export contains an invalid or deeply nested block.');
    for (const n of list) {
      if (++count > 40_000 || !n || typeof n !== 'object' || (n.tag !== '#text' && !WORD_TAGS.has(n.tag))) {
        throw new Error('The document is too large or contains invalid export content.');
      }
      for (const key of strings) {
        const value = n[key];
        if (value === undefined) continue;
        if (typeof value !== 'string') throw new Error('Invalid export content.');
        if (key === 'png') {
          if (n.tag !== 'img' || value.length > Math.ceil(WORD_MAX_PNG / 3) * 4) throw new Error('Invalid diagram image.');
          pngBytes += value.length;
        } else textBytes += value.length;
      }
      if (textBytes > 4_000_000 || pngBytes > Math.ceil(WORD_MAX_MEDIA / 3) * 4 + count * 4) {
        throw new Error('The export contains too much text or image data.');
      }
      if (n.children !== undefined) visit(n.children, depth + 1);
    }
  };
  visit(input, 0);
}

export async function makeWord(input: unknown, title: string, readImage: ReadImage, report?: ExportWarnings): Promise<Buffer> {
  validate(input);
  const numbering: INumberingOptions['config'][number][] = [];
  const media = new Map<WordNode, Media>();
  const sources = new Map<string, Media | undefined>();
  let remaining = WORD_MAX_MEDIA;
  const load = async (list: WordNode[]) => {
    for (const node of list) {
      if (node.tag === 'img' && media.size < 100 && remaining > 0) {
        let image: Media | undefined;
        if (node.png && /^[0-9A-Za-z+/]+={0,2}$/.test(node.png)) {
          const data = Buffer.from(node.png, 'base64');
          if (data.length <= Math.min(WORD_MAX_PNG, remaining)) {
            const found = rasterMedia(data);
            if (found?.type === 'png') image = found;
          }
        } else if (node.src && node.src.length <= 4096) {
          if (!sources.has(node.src) && sources.size < 100) {
            const data = await readImage(node.src, Math.min(WORD_MAX_PNG, remaining)).catch(() => undefined);
            sources.set(node.src, data ? rasterMedia(data) : undefined);
          }
          image = sources.get(node.src);
        }
        if (image && image.data.length <= remaining) {
          media.set(node, image);
          remaining -= image.data.length;
        }
      }
      if (node.children?.length) await load(node.children);
    }
  };
  await load(input);

  const runs = (nodes: WordNode[], maxWidth: number, style: IRunOptions = {}, nestedLink = false): ParagraphChild[] => nodes.flatMap((node): ParagraphChild[] => {
    const next = { ...style };
    switch (node.tag) {
      case '#text': return [new TextRun({ ...style, text: clean(node.text ?? '') })];
      case 'br': return [new TextRun({ ...style, break: 1 })];
      case 'b': case 'strong': next.bold = true; break;
      case 'em': case 'i': next.italics = true; break;
      case 's': case 'strike': next.strike = true; break;
      case 'u': next.underline = {}; break;
      case 'sub': next.subScript = true; break;
      case 'sup': next.superScript = true; break;
      case 'mark': next.highlight = 'yellow'; break;
      case 'code': next.font = 'Consolas'; break;
      case 'a': {
        const link = node.href?.trim() ?? '';
        if (!nestedLink && /^(https?:\/\/|mailto:.)/i.test(link) && !/[\s\u0000-\u001f\u007f]/.test(link) && URL.canParse(link)) {
          return [new ExternalHyperlink({ link, children: runs(children(node), maxWidth, { ...style, style: 'Hyperlink' }, true) })];
        }
        break;
      }
      case 'img': {
        const image = media.get(node);
        const alt = clean(node.alt || 'Image').slice(0, 500);
        if (!image) {
          if (report) report.omittedImages = (report.omittedImages ?? 0) + 1;
          return [new TextRun({ ...style, italics: true, text: `[${alt}]` })];
        }
        const scale = Math.min(1, maxWidth / image.width, 760 / image.height);
        if (report && scale < .5) report.reducedGraphics = (report.reducedGraphics ?? 0) + 1;
        return [new ImageRun({ data: image.data, type: image.type, altText: { name: alt, title: alt, description: alt },
          transformation: { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) } })];
      }
    }
    return runs(children(node), maxWidth, next, nestedLink);
  });

  const textOf = (node: WordNode): string => node.tag === '#text' ? node.text ?? '' : children(node).map(textOf).join('');
  const blocks = (list: WordNode[], indent = 0, maxWidth = 600): Block[] => {
    const result: Block[] = [];
    const width = Math.max(1, maxWidth - indent / 15);
    const paragraph = (content: WordNode[], opts: IParagraphOptions = {}) =>
      new Paragraph({ ...opts, children: runs(content, width) });
    let pending: WordNode[] = [];
    const flush = () => {
      if (pending.some(n => n.tag !== '#text' || n.text?.trim())) result.push(paragraph(pending, { indent: { left: indent } }));
      pending = [];
    };
    const graphic = (n: WordNode) => paragraph([n], { alignment: AlignmentType.CENTER, keepLines: true,
      spacing: { before: 160, after: 160 } });
    for (const n of list) {
      if (n.tag === 'img') {
        flush();
        result.push(graphic(n));
        continue;
      }
      if (inline.has(n.tag)) { pending.push(n); continue; }
      flush();
      const part = children(n);
      const heading = /^h([1-6])$/.exec(n.tag);
      if (heading) result.push(paragraph(part, { heading: headings[Number(heading[1]) - 1] }));
      else if (n.tag === 'p' || n.tag === 'dt' || n.tag === 'dd') {
        const meaningful = part.filter(child => child.tag !== '#text' || child.text?.trim());
        if (meaningful.length && meaningful.every(child => child.tag === 'img')) result.push(...meaningful.map(graphic));
        else result.push(paragraph(part, { indent: { left: indent } }));
      }
      else if (n.tag === 'blockquote') result.push(...blocks(part, indent + 360, maxWidth));
      else if (n.tag === 'pre') {
        const lines = clean(textOf(n)).split(/\r?\n/);
        result.push(new Paragraph({ indent: { left: indent }, shading: { type: ShadingType.CLEAR, fill: 'F1F3F5' },
          children: lines.map((text, i) => new TextRun({ text, font: 'Consolas', size: 19, ...(i ? { break: 1 } : {}) })) }));
      } else if (n.tag === 'hr') result.push(new Paragraph({ thematicBreak: true }));
      else if (n.tag === 'ol' || n.tag === 'ul') {
        const ordered = n.tag === 'ol';
        const reference = `list-${numbering.length}`;
        const start = typeof n.start === 'number' && Number.isSafeInteger(n.start) && n.start > 0 && n.start < 10_000 ? n.start : 1;
        numbering.push({ reference, levels: [{ level: 0, format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
          text: ordered ? '%1.' : '•', start, style: { paragraph: { indent: { left: indent + 480, hanging: 240 } } } }] });
        for (const item of part.filter(c => c.tag === 'li')) {
          const content = children(item);
          const first = content[0];
          const blockStart = content.findIndex(c => !inline.has(c.tag));
          const firstInline = content.slice(0, blockStart === -1 ? content.length : blockStart);
          const label = first?.tag === 'p' ? children(first) : firstInline;
          result.push(paragraph(label, { numbering: { reference, level: 0 } }));
          result.push(...blocks(content.slice(first?.tag === 'p' ? 1 : firstInline.length), indent + 480, maxWidth));
        }
      } else if (n.tag === 'table') {
        const rows = part.flatMap(c => c.tag === 'tr' ? [c] : children(c).filter(r => r.tag === 'tr'));
        const wordRows = rows.flatMap(r => {
          const cells = children(r).filter(c => c.tag === 'td' || c.tag === 'th');
          if (!cells.length) return [];
          return [new TableRow({ tableHeader: cells.every(c => c.tag === 'th'), children: cells.map(cell => {
            const content = blocks(children(cell), 0, Math.max(1, width / cells.length - 12));
            if (!content.length || content.at(-1) instanceof Table) content.push(new Paragraph(''));
            return new TableCell({ children: content, ...(cell.tag === 'th' && { shading: { fill: 'E8EDF3' } }) });
          }) })];
        });
        if (wordRows.length) result.push(new Table({ rows: wordRows, width: { size: 100, type: WidthType.PERCENTAGE } }));
      } else result.push(...blocks(part, indent, maxWidth));
    }
    flush();
    return result;
  };
  const content = blocks(input);
  return Packer.toBuffer(new Document({ title: clean(title).slice(0, 160), numbering: { config: numbering },
    sections: [{ children: content.length ? content : [new Paragraph('')] }] }));
}
