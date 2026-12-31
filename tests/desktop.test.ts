import 'fake-indexeddb/auto';
import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import {readFileSync} from 'node:fs';
import { createResume } from '../src/sample';
import { getDatabase, saveResume, deleteResume, setSetting, putAsset, getSnapshots } from '../src/lib/storage';
import { capture, summary, serialize, verifyAndRestore, fullCounts } from '../src/desktop/snapshot';

const memory = new Map<string,string>();
const storage = {
  getItem:(k:string)=>memory.get(k)??null,
  setItem:(k:string,v:string)=>memory.set(k,v),
  removeItem:(k:string)=>memory.delete(k),
} as unknown as Storage;
async function reset() {
  memory.clear();
  const db=await getDatabase();
  for(const store of db.objectStoreNames) await db.clear(store);
  return db;
}
beforeEach(async()=>{
  await reset();
  // Browser decoding of real and damaged photos is tested in fullBackup.spec.ts.
  vi.stubGlobal('createImageBitmap',async()=>({width:192,height:192,close(){}}));
});
afterEach(()=>vi.unstubAllGlobals());
async function fixture() {
  const db=await getDatabase();
  const item=createResume();
  item.profile.photoId="photo";
  await putAsset({id:"photo",createdAt:1,name:"portrait.png",blob:new Blob([readFileSync('public/icon-192.png')],{type:'image/png'})});
  const a=await saveResume(item);
  await saveResume({...a,profile:{...a.profile,photoId:undefined}});
  await deleteResume((await saveResume(createResume())).id);
  await setSetting("favorites",["blue"]);
  storage.setItem("resume:updates:auto","off");
  return capture(db,storage);
}
it('copies the trash, revisions, preferences and history-only photo without altering the IDs',async()=>{
  const data=await fixture();
  const db=await reset();
  const raw=serialize(data);
  const result=await verifyAndRestore(raw,db,storage);
  expect(result).toBe(fullCounts(data));
  expect(summary(data).slice(0,3)).toEqual([1,1,1]);
  expect(await capture(db,storage)).toEqual(data);
  expect((await getSnapshots(data.resumes.find(d=>!d.deletedAt)!.id))[0].document.profile.photoId).toBe("photo");
  expect(storage.getItem("resume:updates:auto")).toBe("off");
  await expect(verifyAndRestore(raw,db,storage)).rejects.toThrow("禁止覆盖");
});
it('accepts reordered JSON keys and an empty library with leftover preferences',async()=>{
  const data=await fixture();
  const db=await reset();
  await setSetting('favorites',[]);
  await setSetting('lastBackupAt',123);
  const reordered=JSON.stringify(data,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.entries(v).reverse()):v);
  await verifyAndRestore(reordered,db,storage);
  expect((await capture(db,storage)).resumes).toEqual(data.resumes);
  expect(await db.get('settings','favorites')).toEqual({key:'favorites',value:['blue']});
});
it('retains real local favorites and rejects unrecognized backup fields before writing',async()=>{
  const data=await fixture(),db=await reset();
  await setSetting('favorites',['local']);
  await expect(verifyAndRestore(JSON.stringify({...data,extra:true}),db,storage)).rejects.toThrow();
  expect(await db.count('resumes')).toBe(0);
  await verifyAndRestore(serialize(data),db,storage);
  expect((await db.get('settings','favorites'))?.value).toEqual(['blue','local']);
});
it('rolls back the whole import and preferences when storage rejects a setting',async()=>{
  const data=await fixture(),db=await reset();
  const broken={...storage,setItem(){throw Error('quota')}} as Storage;
  await expect(verifyAndRestore(serialize(data),db,broken)).rejects.toThrow('quota');
  expect(summary(await capture(db,storage))).toEqual([0,0,0,0,0]);
});
it('rejects a missing historical photo, bad image bytes and conflicting primary keys without partial writes',async()=>{
  const data=await fixture();
  const db=await reset();
  await expect(verifyAndRestore(serialize({...data,assets:[]}),db,storage)).rejects.toThrow("照片缺失");
  await expect(verifyAndRestore(serialize({...data,assets:[{...data.assets[0],data:btoa("bad")}]}),db,storage)).rejects.toThrow();
  await expect(verifyAndRestore(serialize({...data,resumes:[...data.resumes,data.resumes[0]]}),db,storage)).rejects.toThrow();
  expect(summary(await capture(db,storage))).toEqual([0,0,0,0,0]);

});
it('refuses to merge a changed source on repeated import',async()=>{
  const data=await fixture();
  const db=await reset();
  await verifyAndRestore(serialize(data),db,storage);
  await expect(verifyAndRestore(serialize({...data,settings:[]}),db,storage)).rejects.toThrow("禁止覆盖");
  expect(await capture(db,storage)).toEqual(data);
});
