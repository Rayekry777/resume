import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

test('full backup preserves revisions, history and preferences in an empty library only',async({page,browser,baseURL})=>{
  await page.goto('/');
  await page.getByTestId('new-resume').click();
  const name=page.getByLabel('姓名',{exact:true});
  await name.fill('本机虚构姓名');
  await page.locator('input[accept^="image/"]').setInputFiles('public/icon-192.png');
  await expect(page.getByAltText('简历头像')).toBeVisible();
  await page.locator('.save-status.saved').waitFor();
  await page.locator('.back-button').click();
  const exportFile=async(p:typeof page)=>{
    await p.getByRole('button',{name:'本地数据与备份说明'}).click();
    const file=p.waitForEvent('download',{timeout:10000});
    await p.getByRole('button',{name:'导出完整备份'}).click();
    return readFile(await (await file).path());
  };
  const buffer=await exportFile(page);
  const data=JSON.parse(buffer.toString('utf8'));
  await expect(page.locator('.reference-backup-reminder')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.resume-card-title')).toHaveCount(1);
  await expect(page.locator('.reference-backup-reminder')).toHaveCount(0);
  expect(data.settings.some((r:{key:string})=>r.key==='lastBackupAt')).toBe(true);
  expect(data.snapshots.length).toBeGreaterThan(0);
  expect(data.resumes[0].profile.name).toBe('本机虚构姓名');
  const other=await browser.newContext({baseURL,acceptDownloads:true});
  try{
    const dest=await other.newPage();
    await dest.goto('/');
    await dest.getByTestId('new-resume').waitFor();
    const choose=async(value=data)=>dest.getByTestId('import-file').setInputFiles({
      name:'test.resume.full.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))
    });
    const bad=structuredClone(data);
    bad.assets[0].type='image/png';
    bad.assets[0].data='iVBORw0KGgo=';
    await choose(bad);
    await dest.getByRole('button',{name:'确认恢复'}).click();
    await expect(dest.getByText(/照片.*损坏/)).toBeVisible();
    await dest.goto('/#/templates');
    const star=dest.locator('.reference-favorite').first();
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed','true');
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed','false');
    await dest.goto('/#/');
    await choose();
    await dest.getByRole('button',{name:'取消',exact:true}).click();
    await expect(dest.locator('.resume-card-title')).toHaveCount(0);
    await choose(Object.fromEntries(Object.entries(data).reverse()));
    await dest.getByRole('button',{name:'确认恢复'}).click();
    await dest.getByRole('button',{name:'打开我的简历'}).click();
    await expect(dest.locator('.resume-card-title')).toHaveCount(1);
    await choose();
    await dest.getByRole('button',{name:'确认恢复'}).click();
    await expect(dest.getByText(/禁止覆盖/)).toBeVisible();
    const restored=JSON.parse((await exportFile(dest)).toString('utf8'));
    expect(restored.settings.find((r:{key:string})=>r.key==='lastBackupAt').value).toBeGreaterThanOrEqual(
      data.settings.find((r:{key:string})=>r.key==='lastBackupAt').value);
    expect({...restored,settings:data.settings}).toEqual(data);
  }finally{await other.close();}
});

test('desktop save failure keeps changes until the user explicitly closes or retries',async({page})=>{
  await page.addInitScript(()=>{
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      invoke:async(cmd:string)=>{if(cmd==='close_ready')document.body.dataset.closed='yes';}
    }});
  });
  await page.goto('/');
  await page.getByTestId('new-resume').click();
  const name=page.getByLabel('姓名',{exact:true});
  await expect(name).toBeVisible();
  await page.evaluate(()=>{
    const transaction=IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction=function(...args:Parameters<typeof transaction>){
      if(args[1]==='readwrite'&&!document.body.dataset.recovered)throw new DOMException('quota','QuotaExceededError');
      return transaction.apply(this,args);
    };
  });
  await name.fill('未提交的姓名');
  const close=()=>page.evaluate(()=>window.__resumeClose!());
  await close();
  const dialog=page.getByRole('dialog',{name:'修改尚未保存'});
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'继续编辑'}).click();
  await expect(dialog).toHaveCount(0);
  await expect(name).toHaveValue('未提交的姓名');
  await close();
  const download=page.waitForEvent('download');
  await dialog.getByText('下载草稿').click();
  expect((await download).suggestedFilename()).toContain('.resume.zip');
  await expect(dialog.getByText('放弃修改并关闭')).toBeEnabled();
  await expect(page.locator('body')).not.toHaveAttribute('data-closed','yes');
  await dialog.getByText('放弃修改并关闭').click();
  await expect(page.locator('body')).toHaveAttribute('data-closed','yes');
  // The mock records a native close without destroying the page. Test recovery too.
  await page.evaluate(()=>{delete document.body.dataset.closed;document.body.dataset.recovered='yes';});
  await dialog.getByText('继续编辑',{exact:true}).click();
  await name.fill('恢复写入后重试');
  await page.evaluate(()=>{delete document.body.dataset.recovered;});
  await close();
  await page.evaluate(()=>{document.body.dataset.recovered='yes';});
  await dialog.getByText('重试保存并关闭').click();
  await expect(page.locator('body')).toHaveAttribute('data-closed','yes');
  await page.reload();
  await expect(name).toHaveValue('恢复写入后重试');
});
