// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { savePdfAs } from '../src/pdf/export';

vi.mock('pdfjs-dist',()=>({GlobalWorkerOptions:{}}));

it('keeps the PDF bytes unchanged and handles save-picker cancellation and disk write failures',async()=>{
  const blob=new Blob(['sample'],{type:'application/pdf'});
  const write=vi.fn(), close=vi.fn(), abort=vi.fn(async()=>{});
  const createWritable=vi.fn(async()=>({write,close,abort}));
  const choose=vi.fn(async()=>({createWritable} as unknown as FileSystemFileHandle));
  const cancel=new DOMException('cancelled','AbortError');
  choose.mockRejectedValueOnce(cancel);
  await expect(savePdfAs(blob,'测试',choose)).rejects.toBe(cancel);
  expect(createWritable).not.toHaveBeenCalled();
  write.mockRejectedValueOnce(new Error('disk full'));
  await expect(savePdfAs(blob,'测试',choose)).rejects.toThrow('disk full');
  expect(abort).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  await savePdfAs(blob,'测试',choose);
  expect(write).toHaveBeenLastCalledWith(blob);
  expect(close).toHaveBeenCalledTimes(1);
});
