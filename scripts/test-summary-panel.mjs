// Run after the renderer build. Exercise the actual database, IPC and artifact checks in an isolated profile.
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {_electron as electron,chromium,expect} from '@playwright/test';
import {seedRuns,showTasks,taskButton} from './fixtures/desktop.mjs';

const profile=await mkdtemp(path.join(tmpdir(),'amble-summary-'));
let app;
try{
 const cwd=path.join(profile,'project');
 await mkdir(cwd);
 const report=path.join(cwd,'评审记录.md'),content='# 架构评审记录\n\n已核对接口。';
 await writeFile(report,content);
 const pdfPath=path.join(cwd,'评审记录.pdf');
 const browser=await chromium.launch();
 let pdf;
 try{
  const print=await browser.newPage();
  await print.setContent('<h1>Interface review</h1>');
  pdf=await print.pdf({path:pdfPath});
 }finally{await browser.close();}
 const time=new Date().toISOString();
 const run={id:'summary',title:'整理架构评审记录',cwd,model:'fixture',baseUrl:'http://localhost/v1',createdAt:time,
  status:'completed',error:'',approvals:[],tools:[],
  messages:[{id:'u',role:'user',text:'整理接口评审记录，输出 Markdown。',timing:{startedAt:time,durationMs:4300,outcome:'completed'}},
   {id:'a',role:'assistant',turnKey:'u',phase:'final_answer',text:'已完成接口核对，评审记录保存在项目目录中。'}],
  plans:[{turnKey:'u',explanation:'',steps:['核对接口','保存评审记录'].map(step=>({step,status:'completed'}))}],
  artifacts:[{id:'report',turnKey:'u',kind:'delivery',path:report,name:path.basename(report),size:Buffer.byteLength(content),modifiedAt:time},
   {id:'pdf',turnKey:'u',kind:'delivery',path:pdfPath,name:path.basename(pdfPath),size:pdf.length,modifiedAt:time}]};
 await seedRuns(profile,run);
 app=await electron.launch({args:['.','--user-data-dir='+profile],env:{...process.env,ATELIER_DEV:'0'}});
 const page=await app.firstWindow();
 page.setDefaultTimeout(12000);
 await showTasks(page);
 await taskButton(page,run.title).click();
 await page.locator('.summary-trigger').click();
 const summary=page.locator('#conversation-summary');
 await expect(summary).toContainText('2 / 2');
 await summary.getByText('全部完成').click();
 await expect(summary).toContainText('核对接口');
 await mkdir('test-results',{recursive:true});
 await page.screenshot({path:'test-results/summary-desktop.png',animations:'disabled'});
 const row=summary.getByRole('button',{name:'评审记录.md',exact:true});
 await row.click();
 await expect(page.getByRole('dialog').getByRole('heading',{name:'架构评审记录'})).toBeVisible();
 await page.getByRole('button',{name:'关闭',exact:true}).click();
 await summary.getByText('评审记录.pdf',{exact:true}).click();
 await expect(page.getByRole('dialog').locator('.file-pdf-pages')).toHaveAttribute('aria-busy','false',{timeout:12000});
 await expect(page.getByRole('dialog').locator('canvas')).toBeVisible();
 await page.getByRole('button',{name:'关闭',exact:true}).click();
 await rm(report);
 await page.reload();
 await expect(summary).toContainText('文件已缺失',{timeout:12000});
 await writeFile(report,content);
 await summary.getByLabel('更多文件操作 评审记录.md').click();
 await page.getByRole('menuitem',{name:'重新检查文件'}).click();
 await expect(row).toBeEnabled();
 console.log('PASS Electron summary: database history, Markdown and PDF preview, reload, missing file, availability recovery');
}finally{
 await app?.close();
 await rm(profile,{recursive:true,force:true});
}
