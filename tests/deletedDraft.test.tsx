// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import type ResumeEditor from '../src/components/ResumeEditor';
import { createResume } from '../src/sample';
import { MAX_MARKDOWN_LENGTH } from '../src/lib/limits';
import * as storage from '../src/lib/storage';
import { deleteResume, getResume, loadResumes, purgeResume, saveResume, setSetting, getSetting } from '../src/lib/storage';
import { waitForReact } from './waitForReact';

vi.mock('../src/pwa/PwaStatus', () => ({ default: () => null }));
vi.mock('../src/components/TemplateThumbnail', () => ({ default: () => null }));
vi.mock('../src/components/ResumeEditor', () => ({
  default: ({ document, onUpdate, onBackup }: ComponentProps<typeof ResumeEditor>) =>
    <div data-editor={document.id}>
      <button onClick={()=>onUpdate(d=>({...d,title:'尚未保存'}))}>改名</button>
      <button onClick={()=>onUpdate(d=>({...d,sections:Array.from({length:81},()=>d.sections[0])}))}>超限</button>
      <button onClick={()=>onUpdate(d=>({...d,editorMode:'markdown',markdownSource:'a'.repeat(MAX_MARKDOWN_LENGTH+1)}))}>超长源码</button>
      <button onClick={()=>onUpdate(d=>({...d,editorMode:'markdown',markdownSource:'# 已精简'}))}>精简</button>
      <button onClick={onBackup}>导出当前</button>
    </div>,
}));

let root: Root;
let host: HTMLDivElement;
const find = (label:string) => Array.from(host.querySelectorAll('button')).find(el => el.textContent?.trim() === label);
async function click(label:string) {
  await waitForReact(()=>expect(!!find(label),label).toBe(true));
  await act(async()=>find(label)!.click());
}
async function mount(hash:string) {
  history.replaceState(null,'',hash);
  root=createRoot(host);
  await act(async()=>root.render(<App/>));
  await waitForReact(()=>expect(!!host.querySelector('.app-interactive')).toBe(true));
}
async function erase(saved:{id:string;revision:number}) {
  const deleted=await deleteResume(saved.id,saved.revision);
  await purgeResume(saved.id,deleted.revision);
}
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('scrollTo',()=>{});
  sessionStorage.clear();
  host=document.createElement('div'); document.body.appendChild(host);
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:()=> 'blob:test'});
  Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:()=>{}});
});
afterEach(async()=>{
  await act(async()=>root.unmount());
  host.remove();
  history.replaceState(null,'','#/');
  vi.restoreAllMocks();vi.unstubAllGlobals();
});

it('suspends a purged editor without a broadcast and keeps the choice through refresh, history and update', async()=>{
  const saved=await saveResume(createResume());
  const route='#/edit/'+saved.id;
  await mount(route);
  await erase(saved);
  const count=(await loadResumes(true)).length;
  await click('改名');
  const apply=vi.fn();
  await act(async()=>{window.dispatchEvent(new CustomEvent('resume:update-request',{detail:{apply}}));});
  await waitForReact(()=>expect(!!find('另存为新简历')).toBe(true));
  expect(apply).not.toHaveBeenCalled();
  await act(async()=>{
    history.replaceState(null,'','#/');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    window.dispatchEvent(new Event('pagehide'));
  });
  expect(location.hash).toBe(route);
  expect(sessionStorage.getItem('resume:pending-exit:'+saved.id)).toBeNull();
  await act(async()=>root.unmount());
  await mount(route);
  await waitForReact(()=>expect(!!find('另存为新简历')).toBe(true));
  expect(await loadResumes(true)).toHaveLength(count);
  await act(async()=>{find('另存为新简历')!.click();find('另存为新简历')!.click();});
  await waitForReact(()=>expect(!!host.querySelector('[data-editor]')).toBe(true));
  expect((await loadResumes(true)).length).toBe(count+1);
  const copy=await getResume(host.querySelector('[data-editor]')!.getAttribute('data-editor')!);
  expect(copy?.title).toContain('尚未保存');
  expect(await getResume(saved.id)).toBeUndefined();
  expect(sessionStorage.length).toBe(0);
});

it('does not silently save a legacy exit draft of a purged document and discards it only on confirmation', async()=>{
  const saved=await saveResume(createResume());
  sessionStorage.setItem('resume:pending-exit:'+saved.id,JSON.stringify({...saved,title:'恢复之前的输入'}));
  await erase(saved);
  const count=(await loadResumes(true)).length;
  await mount('#/edit/'+saved.id);
  const download=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  await click('下载草稿');
  await waitForReact(()=>expect(download).toHaveBeenCalledOnce());
  expect(await loadResumes(true)).toHaveLength(count);
  await click('放弃草稿');
  await click('确认放弃');
  await waitForReact(()=>expect(location.hash).toBe('#/'));
  expect(sessionStorage.length).toBe(0);
  expect(await loadResumes(true)).toHaveLength(count);
});

it('detects purge on focus, requires consent to omit a missing photo and saves a valid copy', async()=>{
  const doc=createResume();
  doc.profile.photoId='gone';
  const saved=await saveResume(doc);
  await mount('#/edit/'+saved.id);
  await waitForReact(()=>expect(!!find('改名')).toBe(true));
  await erase(saved);
  await click('改名');
  await act(async()=>{window.dispatchEvent(new Event('focus'));});
  await waitForReact(()=>expect(!!find('另存为新简历')).toBe(true));
  const consent=()=>host.querySelector<HTMLInputElement>('input[type=checkbox]');
  await waitForReact(()=>expect(!!consent()).toBe(true));
  expect(find('另存为新简历')?.disabled).toBe(true);
  await act(async()=>consent()!.click());
  await click('另存为新简历');
  await waitForReact(()=>expect(!!host.querySelector('[data-editor]')).toBe(true));
  expect((await getResume(host.querySelector('[data-editor]')!.getAttribute('data-editor')!))!.profile.photoId).toBeUndefined();
});

it('returns a clean editor to the library on focus after purge without persisting a draft',async()=>{
  const saved=await saveResume(createResume());
  const route='#/edit/'+saved.id;
  await mount(route);
  await waitForReact(()=>expect(!!find('改名')).toBe(true));
  await erase(saved);
  await act(async()=>{window.dispatchEvent(new Event('focus'));});
  await waitForReact(()=>expect(location.hash).toBe('#/'));
  expect(!!find('另存为新简历')).toBe(false);
  expect(host.textContent).toContain('已永久删除');
  expect(sessionStorage.length).toBe(0);
  await act(async()=>root.unmount());
  await mount(route);
  expect(location.hash).toBe('#/');
  expect(sessionStorage.length).toBe(0);
  expect(await getResume(saved.id)).toBeUndefined();
});

it('can download raw text even when both saving and normal ZIP validation fail',async()=>{
  const saved=await saveResume(createResume());
  const files:string[]=[];
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){files.push(this.download);});
  await mount('#/edit/'+saved.id);
  await click('超限');
  await click('导出当前');
  await click('下载原文');
  expect(files[0]).toMatch(/\.txt$/);
  expect((await getResume(saved.id))?.revision).toBe(saved.revision);
});

it('partial backups including trash do not mark the entire library as backed up',async()=>{
  const saved=await saveResume(createResume());
  await deleteResume(saved.id,saved.revision);
  await setSetting('lastBackupAt',123);
  const download=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  await mount('#/');
  await click('本地数据');
  await click('选择备份');
  const trash=host.querySelector<HTMLInputElement>('[role=dialog] input[value="'+saved.id+'"]');
  expect(!!trash).toBe(true);
  await act(async()=>trash!.click());
  await click('下载所选');
  await waitForReact(()=>expect(download).toHaveBeenCalledOnce());
  expect(await getSetting('lastBackupAt')).toBe(123);
});

it('detects permanent deletion in the save transaction without focus or broadcast',async()=>{
  const saved=await saveResume(createResume());
  await mount('#/edit/'+saved.id);
  await erase(saved);
  await click('改名');
  await waitForReact(()=>expect(!!find('放弃草稿')).toBe(true));
  expect(await getResume(saved.id)).toBeUndefined();
  expect(sessionStorage.getItem('resume:awaiting-decision:'+saved.id)).toContain('尚未保存');
  const apply=vi.fn();
  await act(async()=>{window.dispatchEvent(new CustomEvent('resume:update-request',{detail:{apply}}));});
  expect(apply).not.toHaveBeenCalled();
  expect(!!find('另存为新简历')).toBe(true);
});

it('retains oversized source on reload and resumes automatic saving once shortened',async()=>{
  const saved=await saveResume(createResume());
  const route='#/edit/'+saved.id;
  const files:string[]=[];
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){files.push(this.download);});
  await mount(route);
  await click('超长源码');
  await act(async()=>{window.dispatchEvent(new Event('pagehide'));});
  await act(async()=>root.unmount());
  await mount(route);
  await click('导出当前');
  await click('下载原文');
  expect(files[0]).toMatch(/\.md$/);
  expect((await getResume(saved.id))?.revision).toBe(saved.revision);
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!.click());
  await click('精简');
  await waitForReact(async()=>expect((await getResume(saved.id))?.markdownSource).toBe('# 已精简'));
  expect(sessionStorage.length).toBe(0);
});

it('offers an export range over 200 resumes and never counts a partial download as full',async()=>{
  const saved=await saveResume(createResume());
  await setSetting('lastBackupAt',1234);
  await mount('#/');
  const download=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  vi.spyOn(storage,'loadResumes').mockResolvedValueOnce(Array.from({length:201},(_,i)=>({...saved,id:String(i)})));
  await click('备份全部');
  await click('仅选本页');
  await click('下载所选');
  await waitForReact(()=>expect(download).toHaveBeenCalledOnce());
  expect(await getSetting('lastBackupAt')).toBe(1234);
});

it('requires consent before omitting only a missing photo and leaves the original unchanged',async()=>{
  const document=createResume();
  document.profile.photoId='missing-for-export';
  const saved=await saveResume(document);
  const files:Blob[]=[];
  Object.defineProperty(URL,'createObjectURL',{configurable:true,value:(blob:Blob)=>{files.push(blob);return 'blob:backup';}});
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  await mount('#/edit/'+saved.id);
  await click('导出当前');
  const consent=()=>host.querySelector<HTMLInputElement>('.recovery-consent input');
  await waitForReact(()=>expect(!!consent()).toBe(true));
  expect(find('下载所选')?.disabled).toBe(true);
  expect(files).toHaveLength(0);
  await act(async()=>consent()!.click());
  await click('下载所选');
  await waitForReact(()=>expect(files).toHaveLength(1));
  const bytes=await new Promise<ArrayBuffer>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(reader.error);
    reader.onload=()=>resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(files[0]);
  });
  const manifest=JSON.parse(strFromU8(unzipSync(new Uint8Array(bytes))['manifest.json']));
  expect(manifest.documents).toHaveLength(1);
  expect(manifest.documents[0].profile.photoId).toBeUndefined();
  expect(manifest.documents[0].sections).toEqual(saved.sections);
  expect((await getResume(saved.id))?.profile.photoId).toBe(document.profile.photoId);
});
