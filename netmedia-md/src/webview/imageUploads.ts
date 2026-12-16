// Sends pasted, dropped and picked images to the host and inserts them at their mapped document positions.
import type { Editor } from '@tiptap/core';
import type { Slice } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { onHostMessage, post } from './bridge';
import { toast } from './toast';

let editor: Editor;
let imgReq = 0;

interface ImageBatch {
  from: number;
  to: number;
  original: Slice;
  valid: boolean;
  remaining: number;
  paths: (string | undefined)[];
}
const batches = new Set<ImageBatch>();
const uploads = new Map<number, { batch: ImageBatch; index: number }>();

function finishImage(requestId: number, path?: string) {
  const upload = uploads.get(requestId);
  if (!upload) return;
  uploads.delete(requestId);
  const { batch, index } = upload;
  batch.paths[index] = path;
  if (--batch.remaining) return;
  batches.delete(batch);
  const paths = batch.paths.filter((value): value is string => !!value);
  if (paths.length < batch.paths.length) toast('Some images could not be saved.');
  if (!paths.length) return;
  if (!editor.isEditable || !batch.valid || !batch.original.eq(editor.state.doc.slice(batch.from, batch.to)) ||
      !editor.commands.insertContentAt({ from: batch.from, to: batch.to }, paths.map((src) => ({
        type: 'image', attrs: { src },
      })), { updateSelection: false })) {
    toast(`Images saved. Insert from the image picker: ${paths.join(', ')}`, 6000);
  }
}

function sendImages(files: File[], from: number, to = from) {
  if (!files.length) return;
  const batch: ImageBatch = {
    from, to, original: editor.state.doc.slice(from, to), valid: true, remaining: files.length,
    paths: Array(files.length).fill(undefined),
  };
  batches.add(batch);
  files.forEach((file, index) => {
    const requestId = ++imgReq;
    uploads.set(requestId, { batch, index });
    const reader = new FileReader();
    reader.onerror = reader.onabort = () => finishImage(requestId);
    reader.onload = () => {
      const url = String(reader.result);
      post({ type: 'saveImage', requestId, name: file.name || 'image', mime: file.type || 'image/png', data: url.slice(url.indexOf(',') + 1) });
    };
    reader.readAsDataURL(file);
  });
}

export function sendImage(file: File) {
  const { from, to } = editor.state.selection;
  sendImages([file], from, to);
}

const imageFiles = (dt: DataTransfer | null) => Array.from(dt?.files ?? []).filter((f) => f.type.startsWith('image/'));

export const handlePaste = (_v: EditorView, e: ClipboardEvent) => {
  const files = imageFiles(e.clipboardData);
  const { from, to } = editor.state.selection;
  sendImages(files, from, to);
  return files.length > 0;
};

export const handleDrop = (view: EditorView, e: DragEvent) => {
  const files = imageFiles(e.dataTransfer);
  const anchor = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
  sendImages(files, anchor ?? view.state.selection.from);
  return files.length > 0;
};

export function startImageUploads(ed: Editor) {
  editor = ed;
  editor.on('transaction', ({ transaction }) => {
    if (!transaction.docChanged) return;
    for (const batch of batches) {
      if (!batch.valid) continue;
      const from = transaction.mapping.mapResult(batch.from, 1);
      const to = transaction.mapping.mapResult(batch.to, batch.from === batch.to ? 1 : -1);
      batch.valid = !from.deleted && !to.deleted && from.pos <= to.pos;
      batch.from = from.pos;
      batch.to = to.pos;
    }
  });
  onHostMessage(m => { if (m.type === 'imageSaved') finishImage(m.requestId, m.path); });
}
