import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const {version} = JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8'));

const api = 'https://api.github.com/repos/Rayekry777/resume/releases/latest';
const download = 'https://github.com/Rayekry777/resume/releases/download/v20.1.10/resume-20.1.10.zip';
const data = {
  draft:false, prerelease:false, tag_name:'v20.1.10',
  body:'## 版本变化\n- 更新了简历编辑器\n![图](https://example.invalid/remote.png)\n<img src="https://example.invalid/injected">',
  assets:[{ name:'resume-20.1.10.zip',state:'uploaded',size:300 }],
};
test.use({ storageState:{ cookies:[],origins:[] } });

test.describe('release API', () => {
// A service worker can bypass Playwright's request routing in WebKit.
test.use({serviceWorkers:'block'});
test('automatic update check, release notes, exact download and per-version ignore', async ({context,page}) => {
  const requests: string[] = [];
  await context.route(api, async route=>{
    const request=route.request();
    expect(request.method()).toBe('GET');
    expect(request.postData()).toBeNull();
    expect(request.headers().referer).toBeUndefined();
    expect(request.headers().cookie).toBeUndefined();
    requests.push(request.url());
    await route.fulfill({json:requests.length===1 ? data : {...data,tag_name:'v20.1.11',assets:[]}});
  });
  await context.route(download,route=>route.fulfill({status:200,body:'Static package'}));
  await page.goto('/');
  const trigger=page.getByRole('button',{name:/版本与更新/});
  await expect(trigger).toHaveText(/新版 v20.1.10/);
  await trigger.click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByText('v'+version,{exact:true})).toBeVisible();
  await expect(dialog.getByText(/更新了简历编辑器/)).toBeVisible();
  await expect(dialog.locator('img')).toHaveCount(0);
  const link=dialog.getByRole('link',{name:'下载静态部署包'});
  await expect(link).toHaveAttribute('href',download);
  const [popup]=await Promise.all([page.waitForEvent('popup'),link.click()]);
  await expect(popup.locator('body')).toHaveText('Static package');
  await popup.close();
  await dialog.getByText('忽略此版本').click();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.reload();
  await expect(trigger).toHaveText('v'+version);
  await trigger.click();
  await expect(dialog.getByText('恢复版本提醒')).toBeVisible();
  await dialog.getByText('检查更新',{exact:true}).click();
  await expect(dialog.getByText(/静态部署包暂未上传/)).toBeVisible();
  await expect(link).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(trigger).toHaveText(/新版 v20.1.11/);
  expect(requests).toEqual([api,api]);
});
});

test('mobile manual check, opt out, network failure, cached offline status and continued editing', async ({page,context}) => {
  await page.setViewportSize({width:360,height:780});
  // Leave service-worker caching and all local requests untouched for this case.
  await page.addInitScript(({api,release})=>{
    const original=window.fetch.bind(window);
    window.fetch=async(input,options)=>{
      if(input!==api)return original(input,options);
      const calls=Number(sessionStorage.getItem('test:calls'))+1;
      sessionStorage.setItem('test:calls',String(calls));
      return calls===1 ? new Response('',{status:403}) : Response.json(release);
    };
  },{api,release:{...data,tag_name:'v'+version}});
  await page.goto('/');
  const trigger=page.getByRole('button',{name:/版本与更新/});
  await trigger.click();
  await page.getByLabel('启动时自动检查').uncheck();
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await page.reload();
  await trigger.click();
  const check=page.getByRole('button',{name:'检查更新',exact:true});
  await expect(page.getByLabel('启动时自动检查')).not.toBeChecked();
  await check.click();
  await expect(page.getByRole('dialog')).toContainText('限制');
  await check.click();
  await expect(page.getByRole('dialog')).toContainText('已是最新版本');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await context.setOffline(true);
  await expect(check).toBeDisabled();
  await expect(page.getByRole('dialog')).toContainText('当前离线');
  await page.keyboard.press('Escape');
  await page.getByTestId('new-resume').click();
  await page.getByLabel('姓名',{exact:true}).fill('离线测试',{timeout:12000});
  await expect(page.locator('.save-status.saved')).toBeVisible();
  expect(await page.evaluate(()=>sessionStorage.getItem('test:calls'))).toBe('2');
});
