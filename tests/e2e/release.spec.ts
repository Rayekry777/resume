import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const name = (page: Page) => page.getByLabel('姓名', { exact: true });
const saved = (page: Page) => expect(page.locator('.save-status.saved')).toBeVisible();
const download = async (page: Page, selector: string) => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  return readFile(await file.path());
};

test.beforeEach(async ({page}) => {
  await page.goto('/');
  await page.getByTestId('new-resume').click();
  await expect(name(page)).toBeVisible();
});

test('edit → immediately leave → reload → export latest PDF → restore in a clean browser context', async ({ page, browser, baseURL }) => {
  await name(page).fill('样例姓名');
  await page.locator('.back-button').click();
  await page.locator('.resume-card-title').click();
  await expect(name(page)).toHaveValue('样例姓名');
  await page.reload();
  await expect(name(page)).toHaveValue('样例姓名');
  await page.locator('a.export-primary').waitFor();
  await page.getByLabel('切换到 Markdown 源码').click();
  const source = page.locator('.md-source-input');
  const old = await source.inputValue();
  await source.fill(old.replace('样例姓名','第一稿'));
  await source.fill(old.replace('样例姓名','最新稿'));
  await saved(page);
  const bytes = await download(page, 'a.export-primary');
  const task = getDocument({data: new Uint8Array(bytes)});
  try {
    const pdf = await task.promise;
    const text = (await (await pdf.getPage(1)).getTextContent()).items.map(i=>'str' in i ? i.str : '').join('').replace(/\s/g,'');
    expect(text).toContain('最新稿');
    expect(text).not.toContain('第一稿');
  } finally { await task.destroy(); }
  await page.locator('.export-menu summary').click();
  const png = unzipSync(await download(page, '.export-menu button:has-text("PNG")'));
  expect(Object.keys(png)[0]).toMatch(/01\.png$/);
  await page.locator('.export-menu summary').click();
  const buffer = await download(page, '.export-menu button:has-text("可编辑备份")');
  const other = await browser.newContext({baseURL});
  try {
    const restore = await other.newPage();
    await restore.goto('/');
    await restore.getByTestId('import-file').setInputFiles({name:'test.resume.zip', mimeType:'application/zip', buffer});
    await expect(restore.locator('.md-source-input')).toHaveValue(/最新稿/);
    await restore.getByLabel('切换到表单编辑').click();
    await expect(name(restore)).toHaveValue('最新稿');
  } finally { await other.close(); }
});

test('invalid Markdown survives reload and cannot export a previous PDF', async ({page}) => {
  await page.getByLabel('切换到 Markdown 源码').click();
  const source = page.locator('.md-source-input');
  const valid = await source.inputValue();
  await page.locator('a.export-primary').waitFor();
  await source.fill('@[profileExtra](broken)\n'+valid);
  await saved(page);
  await page.reload();
  await expect(source).toHaveValue(/broken/);
  await expect(page.getByTestId('download-pdf')).toBeDisabled();
  await expect(page.getByText(/预览为上次有效版本/).first()).toBeVisible();
  await page.locator('.export-menu summary').click();
  await expect(page.locator('.export-menu button:has-text("PNG")')).toBeDisabled();
  expect((await download(page, '.export-menu button:has-text("Markdown")')).toString()).toContain('broken');
  await source.fill(valid);
  await expect(page.locator('a.export-primary')).toBeVisible();
});

test('a stale rename dialog cannot overwrite another tab', async ({page,context}) => {
  const url = page.url();
  await page.locator('.back-button').click();
  await page.locator('[title="重命名"]').click();
  const other = await context.newPage();
  await other.goto(url);
  await other.locator('.document-title').fill('已保存的新名称');
  await saved(other);
  await page.locator('.modal-panel input').fill('过期操作');
  await page.locator('#confirm-rename').click();
  await expect(page.locator('.toast-error')).toBeVisible();
  await expect(page.locator('.resume-card-title')).toHaveText('已保存的新名称');
});

test('a new resume returns to the active list, trash supports safe cancellation and deletion', async ({page}) => {
  await page.locator('.back-button').click();
  await page.getByRole('tab',{name:/回收站/}).click();
  await page.getByTestId('new-resume').click();
  await page.locator('.document-title').fill('新简历');
  await page.locator('.back-button').click();
  await expect(page.locator('.resume-card-title').first()).toHaveText('新简历');
  await page.getByLabel('删除新简历').click();
  await page.getByRole('button',{name:'移入回收站',exact:true}).click();
  await page.getByRole('tab',{name:/回收站/}).click();
  const purge = page.getByRole('button',{name:'永久删除',exact:true});
  await purge.click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await purge.click();
  await page.getByRole('button',{name:'确认永久删除'}).click();
  await expect(page.getByText('回收站是空的')).toBeVisible();
});

test('mobile and landscape controls remain reachable',async ({page})=>{
  for(const [width,height] of [[360,800],[390,844],[768,1024],[844,390]]) {
    await page.setViewportSize({width,height});
    await page.getByLabel('打开模块栏').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'简历预览',exact:true}).click();
    await expect(page.locator('canvas').first()).toBeVisible();
    await page.getByRole('button',{name:'编辑内容',exact:true}).click();
    await expect(name(page)).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test('protected deletion, history, and concurrent edits preserve both versions', async ({page,context})=>{
  await name(page).fill('修订甲');
  await saved(page);
  await name(page).fill('修订乙');
  await page.getByLabel('历史版本').click();
  await page.locator('.history-row button').first().click();
  await expect(name(page)).toHaveValue('修订甲');
  await page.locator('.section-toggle').filter({hasText:'项目经历'}).click();
  await page.getByPlaceholder('填写项目名称').first().fill('不可误删');
  await page.getByLabel('删除项目经历第1项').click();
  await page.getByRole('button',{name:'取消',exact:true}).click();
  await expect(page.getByPlaceholder('填写项目名称').first()).toHaveValue('不可误删');
  await saved(page);
  const other=await context.newPage();
  await other.goto(page.url());
  await expect(name(other)).toHaveValue('修订甲');
  await name(page).fill('新版');
  await saved(page);
  await name(other).fill('不同的修改');
  await expect(other.locator('.document-title')).toHaveValue(/冲突副本/);
  await other.reload();
  await expect(name(other)).toHaveValue('不同的修改');
  await page.reload();
  await expect(name(page)).toHaveValue('新版');
});

test('mobile Markdown drawer changes source, ordering and caret survive navigation',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.getByLabel('切换到 Markdown 源码').click();
  await page.getByLabel('打开模块栏').click();
  await page.locator('.md-drawer-add summary').click();
  await page.locator('.md-drawer-add button').last().click();
  const source = page.locator('.md-source-input');
  const added = await source.inputValue();
  await page.getByLabel('打开模块栏').click();
  await page.locator('.md-drawer-row').last().locator('button[aria-label^="上移"]').click();
  await page.locator('.md-drawer-jump').last().click();
  await expect(source).toBeFocused();
  const moved = await source.inputValue();
  expect(moved).not.toBe(added);
  await saved(page);
  await page.reload();
  await expect(source).toHaveValue(moved);
});

test('offline cold start, edit and PDF download',async({page,context})=>{
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await name(page).fill('离线前');
  await saved(page);
  const url=page.url();
  const offline=await context.newPage();
  await page.close();
  await context.setOffline(true);
  await offline.goto(url);
  await expect(name(offline)).toHaveValue('离线前');
  await name(offline).fill('离线修改');
  await saved(offline);
  await offline.reload();
  await expect(name(offline)).toHaveValue('离线修改');
  expect((await download(offline,'a.export-primary')).subarray(0,4).toString()).toBe('%PDF');
});

test('template preview and direct application preserve the same layout, name and local photo', async ({ page })=>{
  await name(page).fill('跨模板校验');
  await page.locator('input[accept^="image/"]').setInputFiles('public/icon-192.png');
  await expect(page.getByAltText('简历头像')).toBeVisible();
  await saved(page);
  await page.reload();
  await expect(page.getByAltText('简历头像')).toBeVisible();
  const gallery = page.getByRole('button',{name:'模板风格',exact:true});
  const backup = async()=>{
    await page.locator('.export-menu summary').click();
    const zip = unzipSync(await download(page,'.export-menu button:has-text("可编辑备份")'));
    const manifest = JSON.parse(new TextDecoder().decode(zip['manifest.json']));
    expect(manifest.assets).toHaveLength(1);
    const doc = manifest.documents[0];
    expect(doc.profile.name).toBe('跨模板校验');
    expect(doc.profile.photoId).toBe(manifest.assets[0].id);
    return {template:doc.templateId,layout:doc.layout,sections:doc.sections};
  };
  await gallery.click();
  await page.getByTestId('template-frontend-pro').locator('.reference-drawer-cover').click();
  const direct=await backup();
  expect(direct.template).toBe('frontend-pro');
  await gallery.click();
  await page.getByTestId('template-neat').locator('.reference-drawer-cover').click();
  await gallery.click();
  await page.getByTestId('template-frontend-pro').locator('h3 button').click();
  await page.getByRole('button',{name:'使用模板',exact:true}).click();
  expect(await backup()).toEqual(direct);
  const pdf = await download(page,'a.export-primary');
  expect(pdf.includes('/Subtype /Image')).toBe(true);
  await page.locator('.export-menu summary').click();
  const buffer = await download(page,'.export-menu button:has-text("可编辑备份")');
  await page.locator('.back-button').click();
  await page.getByTestId('import-file').setInputFiles({name:'photo.resume.zip',mimeType:'application/zip',buffer});
  await expect(page.locator('.document-title')).toHaveValue(/导入副本/);
  await expect(page.getByAltText('简历头像')).toBeVisible();
});

test('imported Markdown keeps BOM and CRLF, no remote image is fetched', async ({ page })=>{
  const requests:string[]=[];
  page.on('request',req=>{if(req.url().includes('remote.invalid'))requests.push(req.url());});
  await page.locator('.back-button').click();
  const original=Buffer.from('\uFEFF@[name](示例)\r\n@[avatar](https://remote.invalid/test.jpg)\r\n\r\n:::project\r\n@[name](项目)\r\n内容\r\n:::\r\n');
  await page.getByTestId('import-file').setInputFiles({name:'check.md',mimeType:'text/markdown',buffer:original});
  await page.locator('a.export-primary').waitFor();
  await page.locator('.export-menu summary').click();
  expect((await download(page,'.export-menu button:has-text("Markdown")')).equals(original)).toBe(true);
  expect(requests).toEqual([]);
});

test('Chinese IME confirmation must not submit a partial field or rename', async ({page}) => {
  await page.locator('.profile-add-fields summary').click();
  const label=page.getByLabel('新信息名称');
  await label.fill('拼音选词');
  await label.dispatchEvent('keydown',{key:'Enter',isComposing:true});
  await expect(label).toHaveValue('拼音选词');
  await label.press('Enter');
  await expect(label).toHaveValue('');
  await page.locator('.back-button').click();
  await page.locator('[title="重命名"]').click();
  const title=page.locator('.modal-panel input');
  await title.fill('重命名');
  await title.dispatchEvent('keydown',{key:'Enter',isComposing:true});
  await expect(title).toBeVisible();
  await title.press('Enter');
  await expect(page.locator('.resume-card-title')).toHaveText('重命名');
});
