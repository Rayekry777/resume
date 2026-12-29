import { useEffect, useState } from 'react';
import type { ResumeDocument, RichNode } from '../model';
import { missingPhotoIds } from '../lib/storage';
import { MAX_MARKDOWN_LENGTH } from '../lib/limits';
import Modal from './Modal';
import './recovery.css';

export function downloadFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
  } finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
}

export function cleanFilename(name: string) {
  return (name.trim() || '我的简历').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 65);
}

// This last-resort download must not need IndexedDB, the ZIP format or document validation.
export function downloadRawText(doc: ResumeDocument) {
  const filename = cleanFilename(doc.title);
  if (doc.markdownSource !== undefined && doc.editorMode !== 'visual') {
    downloadFile(new Blob([doc.markdownSource], {type:'text/markdown;charset=utf-8'}), filename + '-原文.md');
    return;
  }
  const { photoId: _photoId, extraFields, ...profile } = doc.profile;
  function plain(node: RichNode): string {
    if (node.type === 'text') return node.text ?? '';
    if (node.type === 'hardBreak') return '\n';
    const separator = ['doc','orderedList','bulletList','listItem','blockquote'].includes(node.type) ? '\n' : '';
    return (node.content ?? []).map(plain).join(separator);
  }
  const lines = [doc.title, ...Object.values(profile).filter(Boolean),
    ...(extraFields ?? []).map(field => field.label + '　' + field.value)];
  for (const section of doc.sections) {
    lines.push('',section.title);
    for (const item of section.items) {
      lines.push([item.title,item.subtitle,item.location,item.startDate,item.endDate,item.url].filter(Boolean).join('　'),plain(item.description));
    }
  }
  downloadFile(new Blob([lines.join('\n')], {type:'text/plain;charset=utf-8'}), filename + '-原文.txt');
}

function useMissingPhotos(docs: ResumeDocument[]) {
  const [missing,setMissing] = useState<Set<string> | null>(null);
  useEffect(()=>{
    let current = true;
    const ids = new Set(docs.map(doc => doc.profile.photoId).filter((id): id is string => !!id));
    if (!ids.size) { setMissing(new Set()); return; }
    setMissing(null);
    void missingPhotoIds(ids).then(absent => {
      if (current) setMissing(absent);
    }).catch(()=>{if (current) setMissing(ids);});
    return ()=>{current=false;};
  },[docs]);
  return missing;
}

function withoutPhoto(doc: ResumeDocument) {
  return {...doc,profile:{...doc.profile,photoId:undefined}};
}

function OmitPhoto({checked,onChange}:{checked:boolean;onChange:(checked:boolean)=>void}) {
  return <label className="recovery-consent">
    <input type="checkbox" checked={checked} onChange={event=>onChange(event.target.checked)}/>
    照片无法读取。同意本次不含缺失的照片，可在编辑器中重新上传。
  </label>;
}

export function DeletedDraft({draft,cached,onSave,onDiscard,onNotify}:{
  draft: ResumeDocument; cached: boolean; onSave:(doc:ResumeDocument)=>void;
  onDiscard:()=>void; onNotify:(message:string,error?:boolean)=>void;
}) {
  const [docs] = useState(()=>[draft]);
  const missing = useMissingPhotos(docs);
  const [omit,setOmit]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [packing,setPacking]=useState(false);
  const oversized = (draft.markdownSource?.length ?? 0) > MAX_MARKDOWN_LENGTH;
  const ready = !oversized && missing && (!missing.size || omit);
  const selected = omit ? withoutPhoto(draft) : draft;
  async function download() {
    setPacking(true);
    try {
      const {exportBackup}=await import('../lib/backup');
      downloadFile(await exportBackup([selected]),cleanFilename(draft.title)+'-草稿.resume.zip');
      onNotify('已生成草稿备份。请确认文件已保存，再决定是否放弃草稿。');
    } catch (error) {
      onNotify((error instanceof Error ? error.message : '打包失败')+'。可下载原文保留文字。',true);
    } finally { setPacking(false); }
  }
  return <main className="deleted-draft">
    <section className="draft-card" aria-labelledby="draft-title">
      <h1 id="draft-title">原简历已永久删除</h1>
      <p>《{draft.title || '未命名简历'}》已停止自动保存。请选择如何处理这个标签页里的内容。</p>
      {!cached && <p role="alert">无法暂存草稿，刷新前请先下载或另存。</p>}
      {oversized && <p role="alert">源码超过保存上限，请先下载原文。</p>}
      {!oversized && missing && missing.size>0 && <OmitPhoto checked={omit} onChange={setOmit}/>}
      <div className="recovery-actions">
        <button type="button" className="button primary" disabled={!ready||packing} onClick={()=>onSave(selected)}>另存为新简历</button>
        <button type="button" className="button secondary" disabled={!ready||packing} onClick={()=>void download()}>下载草稿</button>
        <button type="button" className="text-button" onClick={()=>downloadRawText(draft)}>下载原文</button>
        <button type="button" className="text-button" disabled={packing} onClick={()=>setConfirm(true)}>放弃草稿</button>
      </div>
    </section>
    {confirm && <Modal title="放弃这份草稿？" onClose={()=>setConfirm(false)}>
      <p>这个标签页中尚未另存的内容将无法恢复。</p>
      <div className="modal-actions"><button className="button secondary" onClick={()=>setConfirm(false)}>保留草稿</button>
        <button className="button danger" onClick={onDiscard}>确认放弃</button></div>
    </Modal>}
  </main>;
}

export interface BackupChoice {
  docs: ResumeDocument[];
  reason?: string;
}

export function BackupSelection({docs,reason,onClose,onNotify}:BackupChoice & {
  onClose:()=>void;
  onNotify:(message:string,error?:boolean)=>void;
}) {
  const missing=useMissingPhotos(docs);
  const [omit,setOmit]=useState(false);
  const [selection,setSelection]=useState(()=>new Set<string>(docs.length===1 ? [docs[0].id] : []));
  const [packing,setPacking]=useState<AbortController|null>(null);
  const [progress,setProgress]=useState('');
  const [error,setError]=useState('');
  const [batch,setBatch]=useState(0);
  const batchSize=50;
  const pages=Math.ceil(docs.length/batchSize);
  const rows=docs.slice(batch*batchSize,(batch+1)*batchSize);
  const chosen=docs.filter(doc=>selection.has(doc.id));
  const oversized=chosen.some(doc=>(doc.markdownSource?.length ?? 0)>MAX_MARKDOWN_LENGTH);
  const missingPhoto=(doc:ResumeDocument)=>!!doc.profile.photoId && !!missing?.has(doc.profile.photoId);
  const incomplete=chosen.some(missingPhoto);
  const consentRequired=incomplete&&!omit;
  function toggle(id:string) {
    setOmit(false);
    setError('');
    const next=new Set(selection);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelection(next);
  }
  async function pack() {
    const task = new AbortController();
    setPacking(task);setProgress('正在打包…');setError('');
    try {
      const {exportBackup}=await import('../lib/backup');
      const blob=await exportBackup(chosen.map(doc=>missingPhoto(doc)?withoutPhoto(doc):doc),{signal:task.signal,onProgress:setProgress});
      if(task.signal.aborted)return;
      const filename=chosen.length===1 ? cleanFilename(chosen[0].title) : '所选简历-'+chosen.length+'份';
      downloadFile(blob,filename+(incomplete?'-部分照片缺失':'')+'.resume.zip');
      onNotify('已生成所选 '+chosen.length+' 份简历的备份。');
      onClose();
    } catch (failure) {
      if(!task.signal.aborted)setError(failure instanceof Error?failure.message:'打包失败，可减少选择数量或下载原文。');
    } finally {setPacking(null);}
  }
  return <Modal title={docs.length===1?'备份简历':'选择备份'} onClose={()=>{if(packing)packing.abort();else onClose();}}>
    <div className="backup-choice">
      {packing ? <div className="recovery-actions" role="status">{progress}<button className="text-button" onClick={()=>packing.abort()}>取消打包</button></div> : <>
      {reason&&<p>{reason}</p>}
      {docs.length>1&&<div className="recovery-actions">
        <button className="text-button" onClick={()=>{setOmit(false);setError('');setSelection(new Set(rows.map(d=>d.id)));}}>仅选本页</button>
        <button className="text-button" onClick={()=>{setOmit(false);setError('');setSelection(new Set());}}>清空选择</button>
        {pages>1&&<>
          <button className="text-button" disabled={!batch} onClick={()=>setBatch(batch-1)}>上一页</button>
          <span>{batch+1} / {pages}</span>
          <button className="text-button" disabled={batch+1>=pages} onClick={()=>setBatch(batch+1)}>下一页</button>
        </>}
      </div>}
      <div className="backup-rows">{rows.map(doc=><div className="backup-row" key={doc.id}>
        <label><input type="checkbox" value={doc.id} checked={selection.has(doc.id)} onChange={()=>toggle(doc.id)}/>
          <span>{doc.title||'未命名简历'}{doc.deletedAt?'（回收站）':''}{missingPhoto(doc)?'（缺照片）':''}</span>
        </label>
        <button type="button" className="text-button" onClick={()=>downloadRawText(doc)}>下载原文</button>
      </div>)}</div>
      {incomplete&&!oversized&&<OmitPhoto checked={omit} onChange={setOmit}/>}
      <p className="muted">原文仅保留文字。所选备份不会更新上次全量备份时间。</p>
      {error&&<p role="alert">{error}</p>}
      <div className="recovery-actions"><span>已选 {chosen.length} 份</span>
        <button className="button primary" disabled={!chosen.length||!missing||consentRequired||oversized} onClick={()=>void pack()}>下载所选</button>
      </div>
      </>}
    </div>
  </Modal>;
}
