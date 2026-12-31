import { createContext, useContext, useEffect, useState, type PropsWithChildren, type ReactNode } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Check, Download, LoaderCircle, WifiOff, RefreshCw } from 'lucide-react';
import ReleaseControl, { useReleaseCheck } from './ReleaseControl';
import { desktop } from '../desktop/platform';

type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{outcome:string}> };
const Status = createContext<ReactNode>(null);
export default function PwaStatus() { return <>{useContext(Status)}</>; }

function afterSave(apply: () => void | Promise<void>) {
  window.dispatchEvent(new CustomEvent('resume:update-request', { detail: { apply } }));
}

// Keep one registration and one install prompt alive when moving between the library and editor.
export function PwaProvider({ children }: PropsWithChildren) {
 return desktop?<DesktopProvider>{children}</DesktopProvider>:<WebProvider>{children}</WebProvider>;
}

function DesktopProvider({children}:PropsWithChildren){
 const [online,setOnline]=useState(navigator.onLine);
 const state=useReleaseCheck(online);
 useEffect(()=>{
   const change=()=>setOnline(navigator.onLine);
   window.addEventListener('online',change);window.addEventListener('offline',change);
   return ()=>{window.removeEventListener('online',change);window.removeEventListener('offline',change);};
 },[]);
 return <Status.Provider value={<div className="pwa-status"><ReleaseControl state={state} siteUpdate={false}/></div>}>{children}</Status.Provider>;
}

function WebProvider({ children }: PropsWithChildren) {
 const [failed,setFailed]=useState(false);
 const [online,setOnline]=useState(navigator.onLine);
 const releases=useReleaseCheck(online);
 const [install,setInstall]=useState<InstallEvent|null>(null);
 const [persistent,setPersistent]=useState<boolean|null>(null);
 const [cached,setCached]=useState(false);
 const {offlineReady:[ready],needRefresh:[update],updateServiceWorker}=useRegisterSW({
   onRegisterError:()=>setFailed(true),
   // Another tab can activate a waiting service worker while this one is still editing.
   onNeedReload:()=>afterSave(()=>window.location.reload()),
 });
 useEffect(()=>{
   let mounted=true;
   if(!import.meta.env.DEV&&'serviceWorker' in navigator)void navigator.serviceWorker.ready.then(registration=>{if(mounted&&registration.active)setCached(true);}).catch(()=>{});
   const up=()=>setOnline(true),down=()=>setOnline(false);
   const offer=(event:Event)=>{event.preventDefault();setInstall(event as InstallEvent);};
   window.addEventListener('online',up);window.addEventListener('offline',down);window.addEventListener('beforeinstallprompt',offer);
   void navigator.storage?.persisted?.().then(setPersistent).catch(()=>{});
   return()=>{mounted=false;window.removeEventListener('online',up);window.removeEventListener('offline',down);window.removeEventListener('beforeinstallprompt',offer);};
 },[]);
 const unavailable=failed||!('serviceWorker' in navigator);
 const status=!online?'离线模式':ready||cached?'已可离线使用':import.meta.env.DEV?'本地开发预览':unavailable?'离线缓存不可用':'正在准备离线资源';
 const description=`${status}${persistent===true?'，已申请持久保存':''}。${ready||cached?'清理浏览器数据会移除简历和离线资源，请定期备份。':'首次使用请保持联网。'}`;
 const value=<div className="pwa-status" aria-live="polite">
   <span className="pwa-indicator" role="img" aria-label={description} title={description}>{!online||(unavailable&&!ready&&!cached)?<WifiOff size={13}/>:ready||cached?<Check size={13}/>:<LoaderCircle size={13} className={import.meta.env.DEV?undefined:'spin'}/>}</span>
   <ReleaseControl state={releases} siteUpdate={update}/>
   {install&&<button type="button" title="安装到设备" onClick={async()=>{setInstall(null);try{await install.prompt();await install.userChoice;}catch{console.warn('暂时无法安装应用。');}}}><Download size={13}/> 安装</button>}
   {update&&<button className="pwa-update" type="button" title="保存当前修改并更新" onClick={()=>afterSave(()=>updateServiceWorker(true))}><RefreshCw size={13}/> 更新</button>}
 </div>;
 return <Status.Provider value={value}>{children}</Status.Provider>;
}
