import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpCircle, Download, ExternalLink, RefreshCw } from 'lucide-react';
import Modal from '../components/Modal';
import {
  cachedRelease, checkInterval, currentVersion, fetchRelease, isNewer, packageUrl,
  preferences, readSetting, releasesUrl, writeSetting,
} from './releases';
import './updates.css';
import { desktop, installUpdate } from '../desktop/platform';

// Keep the request independent of editor data and share it across all views.
export function useReleaseCheck(online: boolean) {
  const [latest, setLatest] = useState(cachedRelease);
  const [auto, setAuto] = useState(() => readSetting(preferences.auto) !== 'off');
  const [ignored, setIgnored] = useState(() => readSetting(preferences.ignored));
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [temporary, setTemporary] = useState(false);
  const request = useRef<AbortController | null>(null);

  const check = useCallback(async () => {
    if (request.current || !navigator.onLine) return;
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    setChecking(true);
    setError('');
    try {
      const release = await fetchRelease(controller.signal);
      if (controller.signal.aborted) return;
      setLatest(release);
      writeSetting(preferences.cache, JSON.stringify(release));
    } catch (reason) {
      if (request.current === controller) {
        setError(reason instanceof Error && /^GitHub|^暂时无法|^无法识别/.test(reason.message)
          ? reason.message : '连接 GitHub 失败，请检查网络后重试。');
      }
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setChecking(false);
      }
    }
  }, []);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === preferences.ignored) setIgnored(event.newValue);
      if (event.key === preferences.auto) setAuto(event.newValue !== 'off');
      if (event.key === preferences.cache) { setLatest(cachedRelease()); setError(''); }
    }
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('storage', sync);
      request.current?.abort();
      request.current = null;
    };
  }, []);

  useEffect(() => {
    if (!online || !auto) return;
    // Delay until after first paint. A manual check or another tab can fill the cache meanwhile.
    const timer = window.setTimeout(() => {
      const cached = cachedRelease();
      if (!cached || Date.now() - cached.checkedAt >= checkInterval) void check();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [auto, online, check]);

  function toggleAuto(enabled: boolean) {
    setAuto(enabled);
    if (!writeSetting(preferences.auto, enabled ? 'on' : 'off')) setTemporary(true);
    if (!enabled && request.current) {
      request.current.abort();
      request.current = null;
      setChecking(false);
    }
  }
  function ignore(version: string) {
    setIgnored(version);
    if (!writeSetting(preferences.ignored, version)) setTemporary(true);
  }
  return { latest, auto, toggleAuto, ignored, ignore, temporary, online, checking, check, error };
}

// Render GitHub text as React text nodes only. Do not embed images, HTML or remote links.
function ReleaseNotes({ body }: {body: string}) {
  const lines = body.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !line.startsWith('**[下载静态部署包') && !line.startsWith('[使用与部署说明]'))
    .map(line => line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, ''));
  if (!lines.length) return null;
  return <div className="release-notes" aria-label="更新说明" role="region" tabIndex={0}>
    {lines.map((line, i) => /^#{1,4} /.test(line)
      ? <h3 key={i}>{line.replace(/^#+ /, '')}</h3>
      : <p key={i}>{line.replace(/^[-*] /, '• ')}</p>)}
  </div>;
}

export default function ReleaseControl({ state, siteUpdate }: {
  state: ReturnType<typeof useReleaseCheck>; siteUpdate: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [updating,setUpdating]=useState(false);
  const [updateError,setUpdateError]=useState('');
  const { latest, auto, toggleAuto, ignored, ignore, temporary, online, checking, check, error } = state;
  const newer = latest && isNewer(latest.version);
  const muted = newer && ignored === latest.version;
  const notify = newer && !muted;
  const url = newer ? packageUrl(latest) : undefined;
  const status = !online ? '当前离线，联网后可检查更新。' : checking ? '正在检查更新…' : error ||
    (!latest ? '可从 GitHub 检查最新正式版。' : newer ? muted ? '已忽略此版本的提醒' : url ? '有新版本可下载' : '发现新版本' :
      latest.version === currentVersion ? '已是最新版本' : '当前版本高于已发布的正式版');
  return <>
    <button type="button" className={`release-trigger${notify ? ' has-release' : ''}`} aria-haspopup="dialog"
      aria-label={`版本与更新，当前版本 v${currentVersion}${notify ? '，发现新版本 v' + latest.version : ''}`}
      title={notify ? '查看新版本和下载' : '版本与更新'} onClick={event => { event.currentTarget.focus(); setOpen(true); }}>
      {notify && <ArrowUpCircle size={14}/>}
      {notify ? '新版 v' + latest.version : 'v' + currentVersion}
    </button>
    {open && createPortal(<Modal title="版本与更新" className="release-modal" onClose={() => setOpen(false)}>
      <div className="release-summary">
        <div><span>当前版本</span><strong>v{currentVersion}</strong></div>
        <div><span>{error || !online ? '上次查到' : '最新正式版'}</span><strong>{latest ? 'v' + latest.version : '—'}</strong></div>
        <button type="button" className="button secondary" disabled={checking || !online} onClick={() => void check()}>
          <RefreshCw size={14} className={checking ? 'spin' : ''}/>检查更新
        </button>
      </div>
      <div className="release-status" role="status">{status}</div>
      {siteUpdate && <p>当前站点已准备好更新。关闭此窗口，点击「更新」保存修改并刷新。</p>}
      {newer && !desktop && <p>{url ? '自行部署时，请先备份简历，再解压部署包并替换原站点文件，保持站点地址不变。' : '静态部署包暂未上传，请稍后再检查。'}</p>}
      {desktop&&updateError&&<p role="alert">{updateError}</p>}
      {newer && <div className="release-actions">
        {desktop?<button className="button primary" disabled={!online||updating} onClick={()=>{
          setUpdateError('');setUpdating(true);
          void installUpdate(latest.version).catch(e=>setUpdateError(String(e))).finally(()=>setUpdating(false));
        }}><Download size={15}/>{updating?'正在下载并核验…':'立即更新'}</button>:
        url && online && <a className="button primary" href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><Download size={15}/>下载静态部署包</a>}
        <button type="button" className="text-button" onClick={() => ignore(muted ? '' : latest.version)}>{muted ? '恢复版本提醒' : '忽略此版本'}</button>
      </div>}
      {latest && <ReleaseNotes body={latest.notes}/>}
      <div className="release-options">
        <label><input type="checkbox" checked={auto} onChange={e => toggleAuto(e.target.checked)}/>启动时自动检查</label>
        <a href={latest ? releasesUrl + '/tag/v' + latest.version : releasesUrl} target="_blank" rel="noopener noreferrer">GitHub 更新记录 <ExternalLink size={13}/></a>
      </div>
      <small>仅查询公开版本信息，不上传简历和照片。成功后 6 小时内复用结果。</small>
      {temporary && <p role="alert">浏览器无法保存偏好，本次设置仅在当前页面生效。</p>}
    </Modal>, document.body)}
  </>;
}
