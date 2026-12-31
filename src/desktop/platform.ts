import { invoke, isTauri } from '@tauri-apps/api/core';
import { getDatabase } from '../lib/storage';
import { capture, serialize } from './snapshot';

export const desktop = isTauri();
export const closeDesktop = () => invoke<void>('close_ready');
export const installUpdate = (version:string) => invoke<void>('install_update',{version});

declare global {
  interface Window {
    __resumeClose?:()=>Promise<void>;
    __resumeSave?:(token:string,backup:boolean)=>Promise<void>;
    __resumeUnlock?:()=>void;
  }
}

export function attachDesktop(save:()=>Promise<void>,notify:(msg:string)=>void) {
  if (!desktop) return;
  let closing=false, composing=false, frozen=false;
  const start=()=>{composing=true;}, end=()=>{composing=false;};
  const freeze=async()=>{
    if (composing) throw Error('请先完成当前输入。');
    frozen=true;
    document.body.inert=true;
    await save();
  };
  const unlock=()=>{document.body.inert=false;frozen=false;closing=false;};
  window.__resumeUnlock=unlock;
  window.__resumeClose=async()=>{
    if(closing||frozen)return;
    closing=true;
    try {await freeze();await closeDesktop();}
    catch(e){unlock();notify(e instanceof Error?e.message:'请保存修改后重试。');}
  };
  window.__resumeSave=async(token,backup)=>{
    try{
      if(closing)throw Error('正在关闭窗口');
      if(!backup)await freeze();
      const snapshot=backup?serialize(await capture(await getDatabase(),localStorage)):null;
      await invoke('saved',{token,ok:true,snapshot});
    }catch{
      await invoke('saved',{token,ok:false,snapshot:null});
    }
  };
  const key=(e:KeyboardEvent)=>{
    if(e.ctrlKey && !e.shiftKey && !e.altKey && e.code==='KeyN'){
      e.preventDefault();
      if(!frozen&&!e.repeat&&!e.isComposing)void invoke('new_window').catch(err=>notify(String(err)));
    }
  };
  window.addEventListener('keydown',key,true);
  window.addEventListener('compositionstart',start,true);
  window.addEventListener('compositionend',end,true);
  return ()=>{
    window.removeEventListener('keydown',key,true);
    window.removeEventListener('compositionstart',start,true);
    window.removeEventListener('compositionend',end,true);
    delete window.__resumeClose;delete window.__resumeSave;delete window.__resumeUnlock;
  };
}
