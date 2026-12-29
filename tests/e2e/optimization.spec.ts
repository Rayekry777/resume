import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

async function download(page: Page, button: string) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button, exact: true }).click(),
  ]);
  return readFile(await file.path());
}

test('a large photo backup runs in a local worker and round trips offline', async ({page, context}) => {
  await page.goto('/');
  await page.getByTestId('new-resume').click();
  await page.locator('.document-title').waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  await context.setOffline(true);
  // An opaque, seeded pixel pattern keeps the recompressed JPEG above the
  // worker threshold without checking a large binary fixture into the repo.
  await page.locator('input[accept^="image/"]').evaluate(async (input: HTMLInputElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1000;
    const ctx = canvas.getContext('2d')!, pixels = ctx.createImageData(1000,1000);
    let seed = 47;
    for (let i=0; i<pixels.data.length; i++) {
      seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
      pixels.data[i] = i%4 === 3 ? 255 : seed >>> 24;
    }
    ctx.putImageData(pixels,0,0);
    const image = await new Promise<Blob>(resolve => canvas.toBlob(result => resolve(result!)));
    const transfer = new DataTransfer();
    transfer.items.add(new File([image], 'test.png', {type:'image/png'}));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  });
  await expect(page.getByAltText('简历头像')).toBeVisible();
  await expect(page.locator('.save-status.saved')).toBeVisible();
  await page.locator('.export-menu summary').click();
  const bytes = await download(page,'可编辑备份');
  const files = unzipSync(bytes);
  expect(files['assets/0.bin'].byteLength).toBeGreaterThan(512*1024);
  await page.locator('.back-button').click();
  await page.getByTestId('import-file').setInputFiles({name:'photo.resume.zip',mimeType:'application/zip',buffer:bytes});
  await expect(page.getByAltText('简历头像')).toBeVisible();
  await expect(page.locator('.document-title')).toHaveValue(/导入副本/);
});

test('compact layout previews before saving, supports cancel and undo, and never downloads an unconfirmed trial', async ({page}) => {
  await page.goto('/');
  await page.getByTestId('new-resume').click();
  const font = page.getByLabel('预览正文字号', { exact: true });
  const line = page.getByLabel('预览正文行距', { exact: true });
  const original = [await font.inputValue(), await line.inputValue()];
  const fit = page.getByRole('button', { name: '紧凑排版', exact: true });
  await fit.click();
  const controls = page.locator('.compact-actions');
  const apply = controls.getByRole('button', {name: '应用'});
  await expect(apply).toBeEnabled();
  await expect(page.getByTestId('download-pdf')).toBeDisabled();
  await controls.getByText('取消').click();
  await expect(fit).toBeEnabled();
  expect([await font.inputValue(), await line.inputValue()]).toEqual(original);
  await fit.click();
  await apply.click();
  await expect(page.locator('a.export-primary')).toBeVisible();
  await page.getByLabel('姓名', {exact:true}).fill('保留新输入');
  await controls.getByText('撤销紧凑排版').click();
  await expect(page.locator('.save-status.saved')).toBeVisible();
  await page.reload();
  expect([await font.inputValue(), await line.inputValue()]).toEqual(original);
  await expect(page.getByLabel('姓名', {exact:true})).toHaveValue('保留新输入');
});

test('permanent deletion in another tab requires a decision for unsaved text, even offline after reload', async ({page, context}) => {
  await page.goto('/');
  await page.getByTestId('new-resume').click();
  await page.locator('.document-title').fill('待删除');
  await expect(page.locator('.save-status.saved')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const other = await context.newPage();
  await other.goto('/');
  await other.getByLabel('删除待删除').click();
  await other.getByRole('button',{name:'移入回收站',exact:true}).click();
  await other.getByRole('tab',{name:/回收站/}).click();
  await other.getByRole('button',{name:'永久删除',exact:true}).click();
  // The editor still has the last saved revision. Simulate a failed autosave
  // only in this tab, without racing a 400 ms timer against the second tab.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(...args) {
      if (this.name === 'resumes') throw new DOMException('Full', 'QuotaExceededError');
      return original.apply(this, args);
    };
  });
  await page.getByLabel('姓名',{exact:true}).fill('待决定的修改');
  await expect(page.locator('.save-status.error')).toBeVisible();
  await other.getByRole('button',{name:'确认永久删除'}).click();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const choice = page.getByRole('button',{name:'另存为新简历'});
  await expect(choice).toBeEnabled();
  await choice.click();
  await expect(page.locator('.toast-error')).toBeVisible();
  await expect(choice).toBeEnabled();
  const bytes = await download(page,'下载草稿');
  const manifest = JSON.parse(new TextDecoder().decode(unzipSync(bytes)['manifest.json']));
  expect(manifest.documents[0].profile.name).toBe('待决定的修改');
  await other.goto('/');
  await expect(other.getByTestId('new-resume')).toBeVisible();
  await expect(other.locator('.resume-card-title')).toHaveCount(0);
  await context.setOffline(true);
  await page.reload();
  await expect(choice).toBeEnabled();
  await choice.click();
  await expect(page.getByLabel('姓名',{exact:true})).toHaveValue('待决定的修改');
  await page.locator('.back-button').click();
  await expect(page.locator('.resume-card-title')).toHaveCount(1);
});

test('mobile module and item order persist through source, disk PDF, PNG and reimport after a rename', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  const buffer = Buffer.from('\uFEFF@[name](测试)\r\n:::project\r\n@[name](甲项目)\r\n正文甲\r\n@[name](乙项目)\r\n正文乙\r\n:::\r\n:::education\r\n@[name](丙大学)\r\n:::\r\n');
  const input = page.getByTestId('import-file');
  await input.setInputFiles({name:'旧名.md',mimeType:'text/markdown',buffer});
  await page.locator('.document-title').fill('新名称');
  await page.getByLabel('打开模块栏').click();
  const drawer = page.getByRole('dialog');
  await drawer.getByLabel('上移教育经历',{exact:true}).click();
  await drawer.getByLabel('上移项目经历第2项',{exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.save-status.saved')).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:'简历预览',exact:true}).click();
  const [file] = await Promise.all([page.waitForEvent('download'),page.locator('a.export-primary').click()]);
  const task = getDocument({ data:new Uint8Array(await readFile(await file.path())) });
  let count = 0;
  try {
    const pdf = await task.promise;
    count = pdf.numPages;
    const text = (await (await pdf.getPage(1)).getTextContent()).items.map(x=>'str' in x ? x.str : '').join('').replace(/\s/g,'');
    expect(text).toMatch(/丙大学.*乙项目.*甲项目/);
  } finally { await task.destroy(); }
  const menu = page.locator('.export-menu summary');
  await menu.click();
  const images = unzipSync(await download(page,'PNG 图片打包'));
  expect(Object.keys(images)).toHaveLength(count);
  expect(Object.values(images)[0].slice(0,4)).toEqual(new Uint8Array([137,80,78,71]));
  await menu.click();
  const source = await download(page,'Markdown 源文件');
  expect(source.toString()).toMatch(/^\uFEFF/);
  expect(source.toString()).toMatch(/丙大学[\s\S]*乙项目[\s\S]*甲项目/);
  expect(source.toString()).not.toMatch(/(?<!\r)\n/);
  await page.locator('.back-button').click();
  await input.setInputFiles({name:'另一文件名.md',mimeType:'text/markdown',buffer:source});
  await expect(page.locator('.document-title')).toHaveValue(/新名称/);
});
