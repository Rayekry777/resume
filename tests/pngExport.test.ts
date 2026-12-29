// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { downloadPngZip } from '../src/pdf/export';

const load = vi.hoisted(() => vi.fn());
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: load }));

afterEach(() => { vi.restoreAllMocks(); });

it('cancelling PNG export releases the canvas, page and parser without a partial download', async () => {
  const abort = new AbortController();
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({} as CanvasRenderingContext2D));
  let canvas!: HTMLCanvasElement;
  const cancel = vi.fn();
  const page = {
    getViewport: () => ({width: 1190, height: 1684}),
    render: (options: {canvas: HTMLCanvasElement}) => {
      canvas = options.canvas;
      return {cancel, promise: Promise.resolve().then(() => abort.abort())};
    },
    cleanup: vi.fn(),
  };
  const getPage = vi.fn(async () => page), destroy = vi.fn(async () => {});
  load.mockReturnValueOnce({promise: Promise.resolve({numPages: 3, getPage}), destroy});
  const blob = new Blob();
  Object.defineProperty(blob, 'arrayBuffer', {value: async () => new ArrayBuffer(1)});
  await expect(downloadPngZip(blob, '草稿', undefined, abort.signal)).rejects.toMatchObject({name:'AbortError'});
  expect(getPage).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledOnce();
  expect([canvas.width,canvas.height]).toEqual([0,0]);
  expect(page.cleanup).toHaveBeenCalledOnce();
  expect(destroy).toHaveBeenCalledOnce();
  expect(click).not.toHaveBeenCalled();
});
