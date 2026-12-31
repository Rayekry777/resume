import { getDatabase, validateResumeDocument, announceRestore } from '../lib/storage';
import { verifyPhoto } from '../lib/images';
import type { ResumeDocument, ResumeSnapshot } from '../model';
import { preferences } from '../pwa/releases';

type Database = Awaited<ReturnType<typeof getDatabase>>;
const stores = ['resumes', 'assets', 'settings', 'snapshots'] as const;
const keys = [preferences.auto, preferences.ignored];
export const fullBackupLimit = 128 * 1024 * 1024;

export interface FullBackup {
  format: 'resume-full-v1';
  resumes: ResumeDocument[];
  snapshots: ResumeSnapshot[];
  settings: {key: string; value: unknown}[];
  assets: {id:string; name:string; createdAt:number; type:string; data:string}[];
  preferences: (string | null)[];
}

function encode(data: ArrayBuffer) {
  const bytes = new Uint8Array(data);
  let result = '';
  for (let i=0; i<bytes.length; i+=0x6000)
    result += btoa(String.fromCharCode(...bytes.subarray(i, i+0x6000)));
  return result;
}

export async function capture(db: Database, storage: Storage): Promise<FullBackup> {
  // Pin all four stores in one read transaction before doing any async Blob work.
  const tx = db.transaction([...stores], 'readonly');
  const [resumes, snapshots, settings, photos] = await Promise.all([
    tx.objectStore('resumes').getAll(), tx.objectStore('snapshots').getAll(),
    tx.objectStore('settings').getAll(), tx.objectStore('assets').getAll(), tx.done,
  ]);
  const assets: FullBackup['assets'] = [];
  for (const asset of photos) {
    const bytes = 'blob' in asset ? await asset.blob.arrayBuffer() : asset.bytes;
    assets.push({ id:asset.id, name:asset.name, createdAt:asset.createdAt,
      type: 'blob' in asset ? asset.blob.type : asset.type, data:encode(bytes) });
  }
  return { format:'resume-full-v1', resumes, snapshots, settings, assets,
    preferences:keys.map(k => storage.getItem(k)) };
}

export function serialize(data: FullBackup) {
  const raw = JSON.stringify(data);
  if (new TextEncoder().encode(raw).length > fullBackupLimit) throw Error('完整数据超过 128 MB，已停止操作，原库仍保留。');
  return raw;
}


export function summary(data: FullBackup) {
  const deleted = data.resumes.filter(r=>r.deletedAt).length;
  return [data.resumes.length-deleted,deleted,data.assets.length,data.snapshots.length,data.settings.length];
}

export function fullCounts(data:FullBackup) {
  const [live,trash,photos,history,settings]=summary(data);
  return `在用 ${live} 份 · 回收站 ${trash} 份 · 照片 ${photos} 张 · 历史 ${history} 条 · 设置 ${settings} 项`;
}

function invalid():never { throw Error('完整备份格式不正确或文件已损坏，请重新导出。'); }

// IndexedDB records written by older releases may use a different property order.
function sameFields(source: unknown, rebuilt: unknown): boolean {
  if (source === rebuilt) return true;
  if (!source || !rebuilt || typeof source !== 'object' || typeof rebuilt !== 'object') return false;
  if (Array.isArray(source) !== Array.isArray(rebuilt)) return false;
  const a=source as Record<string,unknown>, b=rebuilt as Record<string,unknown>;
  return Object.keys(a).length===Object.keys(b).length &&
    Object.keys(a).every(key=>Object.hasOwn(b,key)&&sameFields(a[key],b[key]));
}

export function parseFullBackup(raw:string):FullBackup {
  if (new TextEncoder().encode(raw).length>fullBackupLimit) throw Error('完整备份不能超过 128 MB。');
  let data:FullBackup;
  try { data=JSON.parse(raw); } catch { invalid(); }
  if (data?.format!=='resume-full-v1' || Object.keys(data).length!==6 || !Array.isArray(data.resumes) || !data.resumes.length ||
      !Array.isArray(data.snapshots)||!Array.isArray(data.assets)||!Array.isArray(data.settings)||
      !Array.isArray(data.preferences)||data.preferences.length!==keys.length ||
      data.preferences.some(v=>v!==null && (typeof v!=='string'||v.length>60))) invalid();
  for (const row of data.settings) {
    if (!row || Object.keys(row).length!==2) invalid();
    if (row.key==='favorites' && Array.isArray(row.value) && row.value.every(v=>typeof v==='string')) continue;
    if (row.key==='lastBackupAt' && Number.isSafeInteger(row.value)) continue;
    invalid();
  }
  for (const rows of [data.resumes,data.snapshots,data.assets,data.settings]) {
    let prev='';
    for (const row of rows) {
      if (!row || typeof row!=='object') invalid();
      const key='key' in row?row.key:row.id;
      if (typeof key!=='string'||key<=prev||key.length>512) invalid();
      prev=key;
    }
  }
  const ids=new Set(data.resumes.map(d=>d.id));
  const photos=new Set(data.assets.map(a=>a.id));
  for (const s of data.snapshots) {
    if (!ids.has(s.resumeId)||s.document.id!==s.resumeId||!Number.isSafeInteger(s.createdAt))
      throw Error('历史记录引用不完整。');
  }
  for (const doc of [...data.resumes,...data.snapshots.map(s=>s.document)]) {
    const clean=validateResumeDocument(doc);
    if (clean.profile.photoId && !photos.has(clean.profile.photoId)) throw Error('照片缺失，请重新导出完整备份。');
    // Files may have been edited. Reject unrecognized fields or links instead of writing them.
    if (!sameFields(doc,JSON.parse(JSON.stringify(clean)))) throw Error('简历字段与当前格式不一致，请保留原库并检查文件。');
  }
  return data;
}

export async function verifyAndRestore(raw:string,db:Database,storage:Storage) {
  const data=parseFullBackup(raw);
  // Decode one image at a time before locking the database. The binary representation
  // also lets us compare every byte synchronously while the transaction can still abort.
  const assets=[];
  for (const photo of data.assets) {
    const {id,name,createdAt,type,data:encoded}=photo;
    if(Object.keys(photo).length!==5||typeof name!=='string'||typeof encoded!=='string'||
        typeof type!=='string'||!Number.isSafeInteger(createdAt)) invalid();
    let bytes:ArrayBuffer;
    try { bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer; }
    catch { throw Error('备份中的照片数据损坏，未导入。'); }
    await verifyPhoto(new Blob([bytes],{type}));
    assets.push({id,name,createdAt,type,bytes});
  }
  const prefs=keys.map(k=>storage.getItem(k));
  const apply=(values:(string|null)[])=>keys.forEach((key,i)=>{
    const v=values[i];
    if(v===null)storage.removeItem(key);else storage.setItem(key,v);
  });
  const tx=db.transaction([...stores],'readwrite');
  let modified=false;
  try {
    const [docs,history,photos,local]=await Promise.all([
      tx.objectStore('resumes').count(),tx.objectStore('snapshots').count(),
      tx.objectStore('assets').count(),tx.objectStore('settings').getAll()
    ]);
    if(docs||history||photos)throw Error('本地已有数据，禁止覆盖。请使用空库，或用普通 ZIP 备份追加简历。');
    const merged=new Map(data.settings.map(row=>[row.key,row]));
    for(const row of local){
      const incoming=merged.get(row.key);
      if(!incoming)merged.set(row.key,row);
      else if(row.key==='favorites'&&Array.isArray(row.value)&&Array.isArray(incoming.value)){
        incoming.value=[...new Set([...incoming.value,...row.value])];
      }else if(row.key==='lastBackupAt'&&typeof row.value==='number'&&typeof incoming.value==='number'){
        incoming.value=Math.max(row.value,incoming.value);
      }
    }
    data.settings=[...merged.values()].sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
    await Promise.all([
      ...data.resumes.map(r=>tx.objectStore('resumes').add(r)),
      ...data.snapshots.map(s=>tx.objectStore('snapshots').add(s)),
      ...data.settings.map(s=>tx.objectStore('settings').put(s)),
      ...assets.map(a=>tx.objectStore('assets').add(a)),
    ]);
    const [documents,snapshots,settings,images]=await Promise.all([
      tx.objectStore('resumes').getAll(),tx.objectStore('snapshots').getAll(),
      tx.objectStore('settings').getAll(),tx.objectStore('assets').getAll()
    ]);
    if(!sameFields(documents,data.resumes)||!sameFields(snapshots,data.snapshots)||
       !sameFields(settings,data.settings)||images.length!==data.assets.length||
       images.some((image,i)=>{
         if(!('bytes' in image))return true;
         const {bytes,...meta}=image;
         return !sameFields({...meta,data:encode(bytes)},data.assets[i]);
       })) throw Error('完整备份核对失败，已取消恢复。');
    modified=true;
    apply(data.preferences);
    if(!sameFields(keys.map(k=>storage.getItem(k)),data.preferences))throw Error('更新偏好写入失败，已取消恢复。');
    await tx.done;
  }catch(error){
    try{tx.abort();}catch{ /* transaction already closed */ }
    await tx.done.catch(()=>{});
    if(modified)apply(prefs);
    throw error;
  }
  announceRestore();
  return fullCounts(data);
}
