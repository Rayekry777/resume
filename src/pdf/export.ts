import { Zip, ZipPassThrough } from 'fflate';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

function cleanName(name: string): string { return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 100) || '我的简历'; }
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Mobile browsers may consume a download asynchronously after the click handler.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export function pdfFilename(title: string): string { return `${cleanName(title)}.pdf`; }
type PdfPicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle>;
export function pdfSavePicker(): PdfPicker | undefined {
  const picker = (window as Window & { showSaveFilePicker?: PdfPicker }).showSaveFilePicker;
  return typeof picker === 'function' ? picker.bind(window) : undefined;
}
export async function savePdfAs(blob: Blob, title: string, chooseFile: PdfPicker): Promise<void> {
  const file = await chooseFile({ suggestedName: pdfFilename(title), types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }] });
  const writer = await file.createWritable();
  try {
    await writer.write(blob);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}
export async function downloadPngZip(
  blob: Blob, title: string, onProgress?: (completed: number, total: number) => void, signal?: AbortSignal,
): Promise<void> {
  GlobalWorkerOptions.workerSrc = workerUrl;
  signal?.throwIfAborted();
  const loadingTask = getDocument({ data: await blob.arrayBuffer() });
  // PNG is already compressed. Store each finished chunk outside the JS heap
  // instead of retaining every page and making a second, contiguous ZIP copy.
  const chunks: Blob[] = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(new Blob([data]));
  });
  const name = cleanName(title);
  try {
    const pdf = await loadingTask.promise;
    for (let number = 1; number <= pdf.numPages; number++) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(number);
      const canvas = document.createElement('canvas');
      try {
        signal?.throwIfAborted();
        const viewport = page.getViewport({ scale: 2 });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) throw new Error('当前浏览器无法导出图片');
        const task = page.render({ canvas, canvasContext: context, viewport });
        const cancel = () => task.cancel();
        signal?.addEventListener('abort', cancel, { once: true });
        try { await task.promise; }
        finally { signal?.removeEventListener('abort', cancel); }
        signal?.throwIfAborted();
        const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error('图片生成失败')), 'image/png'));
        const entry = new ZipPassThrough(`${name}-${String(number).padStart(2, '0')}.png`);
        const bytes = new Uint8Array(await image.arrayBuffer());
        signal?.throwIfAborted();
        zip.add(entry);
        entry.push(bytes, true);
      } finally {
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
      onProgress?.(number, pdf.numPages);
    }
    signal?.throwIfAborted();
    zip.end();
    saveBlob(new Blob(chunks, { type: 'application/zip' }), `${name}-图片.zip`);
  } finally {
    zip.terminate();
    await loadingTask.destroy();
  }
}
export const downloadPngPages = downloadPngZip;
