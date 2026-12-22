// Run after npm run build. Only the test process changes scale, never Windows display settings.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {_electron as electron,expect} from '@playwright/test';
import {seedRuns} from './fixtures/desktop.mjs';

const windows=process.platform==='win32';
const out=path.resolve('test-results','toolbar-'+process.platform);
await mkdir(out,{recursive:true});
const results=[];
const scales=windows?[null,1,1.25,1.5,2]:[null];
for(const scale of scales){
 const profile=await mkdtemp(path.join(tmpdir(),'amble-toolbar-'));
 let app;
 try{
  const cwd=path.join(profile,'project'),time=new Date().toISOString();
  await mkdir(cwd);
  await writeFile(path.join(cwd,'notes.md'),'# Toolbar');
  await seedRuns(profile,{id:'check',projectId:'toolbar',title:'Toolbar layout',cwd,model:'fixture',
   baseUrl:'http://localhost/v1',createdAt:time,status:'completed',error:'',approvals:[],tools:[],
   messages:[{id:'u',role:'user',text:'Check notes'},{id:'a',role:'assistant',turnKey:'u',phase:'final_answer',text:'Done'}],
   plans:[{turnKey:'u',steps:[{step:'Read notes',status:'completed'}]}]});
  const args=['.','--user-data-dir='+profile];
  if(scale)args.push('--force-device-scale-factor='+scale);
  app=await electron.launch({args,env:{...process.env,ATELIER_DEV:'0'}});
  const page=await app.firstWindow();
  page.setDefaultTimeout(10000);
  const win=await app.browserWindow(page);
  await page.waitForSelector('.app-shell');
  await page.evaluate(async project=>window.desktop.patchWorkspace({changes:[
   {kind:'project',action:'put',id:project.id,expectedRevision:null,value:project},
  ]}),{id:'toolbar',name:'Toolbar QA',path:cwd,createdAt:time});
  await page.reload();
  await page.locator('.tree-task > button:first-child').filter({hasText:'Toolbar layout'}).click();
  const summary=page.locator('.summary-trigger'),files=page.locator('.panel-actions button[aria-controls="project-file-panel"]');
  const panel=page.locator('#conversation-summary');
  await expect(files).toBeVisible();
  const display=await app.evaluate(({screen},w)=>{
   const d=screen.getDisplayMatching(w.getBounds());
   return {bounds:d.bounds,workArea:d.workArea,scale:d.scaleFactor};
  },win);
  const sizes=[[800,560],[1280,720],[1366,768],[1920,1080]].filter(([w,h],i)=>!i||w<=display.workArea.width&&h<=display.workArea.height);
  if(windows)sizes.push(null);
  for(const size of sizes){
   if(size)await win.evaluate((w,[width,height])=>{w.setSize(width,height);w.center();},size);
   else{
    await win.evaluate(w=>w.maximize());
    await expect.poll(()=>win.evaluate(w=>w.isMaximized())).toBe(true);
   }
   for(const zoom of windows?[1,0.8,0.67,1.25,1.5]:[1,1.25]){
    await win.evaluate((w,z)=>w.webContents.setZoomFactor(z),zoom);
    const bounds=await win.evaluate(w=>w.getContentBounds());
    await expect.poll(async()=>Math.abs(await page.evaluate(()=>innerWidth)-bounds.width/zoom)).toBeLessThan(3);
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))));
    const snapshot=await page.evaluate(()=>{
     const overlay=navigator.windowControlsOverlay;
     const rect=el=>el.getBoundingClientRect().toJSON();
     const buttons=[...document.querySelectorAll('.panel-actions button')].map(el=>{
      const r=rect(el);
      return {...r,hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),region:getComputedStyle(el).getPropertyValue('app-region')};
     });
     return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,area:overlay?.visible?overlay.getTitlebarAreaRect().toJSON():null,
      chromeRight:Math.max(0,...[...document.querySelectorAll('.windows-chrome button')].map(el=>rect(el).right)),buttons};
    });
    const row={display,scale,zoom,bounds,maximized:!size,...snapshot};
    results.push(row);
    await writeFile(path.join(out,'metrics.json'),JSON.stringify(results,null,2));
    if(windows){
     assert.ok(row.area?.height>0&&row.area.width>0&&row.area.right<row.width,'Native window controls overlay was not measured');
     assert.ok(row.chromeRight<=row.area.right,'Title bar actions overlap the native controls');
     if(scale)assert.ok(Math.abs(row.dpr/zoom-scale)<0.05,'Device scale was not applied');
    }
    assert.equal(row.buttons.length,2);
    for(const b of row.buttons){
     assert.ok(b.hit&&b.region==='no-drag'&&b.right<=row.width,'Panel action is obscured');
     if(windows)assert.ok(b.top>=row.area.bottom,'Panel action intersects the native caption strip');
    }
    await summary.click();
    await expect(panel).toBeVisible();
    await expect(summary).toHaveAttribute('aria-pressed','true');
    if(zoom===1||zoom===0.67)await page.screenshot({path:path.join(out,[scale||'system',size?.join('x')||'max',zoom].join('-')+'.png')});
    await files.click();
    await expect(panel).toBeHidden();
    await expect(files).toHaveAttribute('aria-pressed','true');
    await page.getByRole('button',{name:/^(关闭文件面板|Close file panel)$/}).click();
    await expect(panel).toBeVisible();
    await panel.getByRole('button',{name:/^(关闭摘要|Close summary)$/}).click();
    await expect(summary).toBeFocused();
    await expect(panel).toBeHidden();
    console.log('PASS',process.platform,scale||'system',bounds.width,bounds.height,zoom,row.area?.bottom);
   }
  }
 }finally{
  await app?.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:150});
 }
}
console.log(results.length,'cases',windows?'Windows native overlay':'interaction smoke only',out);
