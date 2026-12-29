import { afterEach, expect, it, vi } from 'vitest';
import { cachedRelease, fetchRelease, isNewer, packageUrl, parseRelease, releaseApi } from '../src/pwa/releases';

const release = {
  tag_name: 'v1.1.10', body: '新版本', draft: false, prerelease: false,
  assets: [{ name:'resume-1.1.10.zip', state:'uploaded', size:20, browser_download_url:'https://example.invalid/' }],
};

afterEach(() => vi.unstubAllGlobals());

it('orders stable versions numerically and never suggests downgrades', () => {
  expect(isNewer('1.1.10','1.1.9')).toBe(true);
  expect(isNewer('1.2.0','1.1.99')).toBe(true);
  expect(isNewer('2.0.0','1.9.1')).toBe(true);
  for (const other of ['0.9.10', '1.1.4','1.1.5-beta','1.1.5/../../','1.1.05','1.1']) {
    expect(isNewer(other,'1.1.4')).toBe(false);
  }
});

it('accepts only published stable tags and uses the fixed project download path', () => {
  for (const extra of [{draft:true},{prerelease:true},{tag_name:'v1.2.3-rc.0'},{tag_name:'v1.2.3/../../'}]) {
    expect(() => parseRelease({...release,...extra})).toThrow();
  }
  expect(packageUrl(parseRelease(release))).toBe('https://github.com/Rayekry777/resume/releases/download/v1.1.10/resume-1.1.10.zip');
  expect(packageUrl(parseRelease({...release,assets:[]}))).toBeUndefined();
  expect(packageUrl(parseRelease({...release,assets:[{...release.assets[0],state:'new'}]}))).toBeUndefined();
});

it('queries only fixed public metadata without request bodies, credentials or a referrer', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(release)).mockResolvedValueOnce(new Response('',{status:403}));
  vi.stubGlobal('fetch',fetch);
  const {signal} = new AbortController();
  await expect(fetchRelease(signal)).resolves.toMatchObject({version:'1.1.10',hasPackage:true});
  expect(fetch).toHaveBeenCalledWith(releaseApi,{method:'GET',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',redirect:'error',signal});
  await expect(fetchRelease(signal)).rejects.toThrow('限制');
});

it('tolerates corrupted or inaccessible storage', () => {
  const getItem = vi.fn().mockReturnValueOnce('{').mockImplementationOnce(()=>{throw new Error('unavailable');})
    .mockReturnValueOnce(JSON.stringify({...parseRelease(release),version:'../redirect'}));
  vi.stubGlobal('localStorage',{getItem});
  for(let i=0;i<3;i++) expect(cachedRelease()).toBeNull();
});
