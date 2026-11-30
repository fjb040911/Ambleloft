import {test,expect} from '@playwright/test';
import {prepare} from './fixtures/file-panel';
test('legacy tools without labels preserve references, deliveries and changes',async({page})=>{
 await prepare(page);
 await page.addInitScript(()=>{
  const d=(window as any).desktop,list=d.listRuns;
  d.listRuns=async()=>{const [run]=await list();return [{...run,tools:[{id:'write',turnKey:'u',type:'fileChange',status:'completed',detail:JSON.stringify(['README.md','index.html','src/main.ts','deleted.txt','extra.ts'].map(path=>({path,kind:'update'})))}],messages:[run.messages[0],{id:'a',role:'assistant',text:'[阶段文档](README.md)'}],artifacts:[{id:'delivery',turnKey:'u',path:'/actual-task-root/index.html',name:'index.html',title:'页面预览',kind:'delivery',size:42},{id:'change',turnKey:'u',path:'/actual-task-root/src/main.ts',name:'main.ts',kind:'change',size:20}],fileChanges:[{turnKey:'u',files:['README.md','index.html','src/main.ts','deleted.txt','extra.ts'].map((path,i)=>({id:String(i),path,status:i===3?'deleted':'modified',additions:2,deletions:1}))}]}];};
 });
 await page.reload();await page.locator('.tree-task > button:first-child').click();
 await expect(page.locator('[data-slot=attachment]')).toHaveCount(1);await expect(page.locator('[data-slot=attachment-title]')).toHaveText('页面预览');
 await expect(page.locator('.turn-changes-summary')).toContainText('README.md');
 await expect(page.locator('.turn-changes-summary')).not.toContainText('index.html');
 await page.locator('[data-slot=attachment]').getByRole('button',{name:'查看本轮变更 index.html'}).click();
 await expect(page.getByRole('complementary',{name:'本轮文件变更'})).toContainText('index.html');
 await expect(page.getByRole('complementary',{name:'本轮文件变更'})).not.toContainText('README.md');
 await page.getByRole('button',{name:'关闭变更面板'}).click();
 await expect(page.locator('.turn-changes-summary')).not.toContainText('extra.ts');
 await page.locator('.turn-changes-summary').getByRole('button',{name:/展开显示/}).click();
 await expect(page.locator('.turn-changes-summary')).toContainText('extra.ts');
 await expect(page.locator('.turn-changes-summary').getByRole('button',{name:'deleted.txt'})).toHaveCount(0);
 await page.getByRole('link',{name:'阶段文档'}).click();
 await expect(page.getByRole('region',{name:'项目文件面板'}).locator('.markdown h1')).toHaveText('项目说明');
 await page.getByRole('button',{name:'隐藏侧边面板',exact:true}).click();
 await page.getByRole('button',{name:'查看本轮变更',exact:true}).click();
 await expect(page.getByRole('complementary',{name:'本轮文件变更'})).toBeVisible();
 await page.screenshot({path:test.info().outputPath('file-output-roles.png')});
});


test('legacy inferred artifacts and unattributed changes are hidden for read-only turns',async({page})=>{
 await prepare(page);
 await page.addInitScript(()=>{
  const d=(window as any).desktop,list=d.listRuns;
  d.listRuns=async()=>{const [run]=await list();return [{...run,tools:[{id:'read',turnKey:'u',type:'commandExecution',status:'completed',label:'cat src/main.ts',detail:'code'}],artifacts:[{id:'old',turnKey:'u',path:'/actual-task-root/src/main.ts',name:'main.ts',size:20}],fileChanges:[{turnKey:'u',files:[{id:'old-diff',path:'src/main.ts',status:'modified',additions:2,deletions:1}]}]}];};
 });
 await page.reload();await page.locator('.tree-task > button:first-child').click();
 await expect(page.getByRole('article',{name:'助手消息'})).toBeVisible();
 await expect(page.locator('[data-slot=attachment]')).toHaveCount(0);
 await expect(page.locator('.turn-changes-summary')).toHaveCount(0);
});

for(const platform of ['darwin','win32','linux'])test(`chat file context menu routes actions on ${platform}`,async({page})=>{
 await prepare(page);
 await page.addInitScript(platform=>{
  const w=window as any,d=w.desktop,run=w.__panelRun;
  d.platform=platform;
  run.cwd=platform==='win32'?'C:\\项目':'/actual-task-root';
  run.messages[1].text='[阶段文档](README.md#L9) 和 `src/main.ts`。\n\n输出 src/main.ts。\n\n[网站](https://example.org)';
  if(platform==='win32')run.messages[1].text+='\n\n[带行号的文件](<file:///c:/项目/src/main.ts#L42>)';
  d.terminal={};
  d.projectFiles.apps=async()=>[{id:'editor',name:'Visual Studio Code'},{id:'default',name:'系统默认应用'}];
  d.openLink=async()=>{};
 },platform);
 await page.reload();await page.locator('.tree-task > button:first-child').click();
 const link=page.getByRole('link',{name:'阶段文档'}),menu=page.getByRole('menu').first();
 await link.click({button:'right'});await expect(menu).toBeVisible();
 await expect(page.getByRole('menuitem',{name:'在 Visual Studio Code 中打开'})).toBeVisible();
 const reveal=platform==='darwin'?'在访达中显示':platform==='win32'?'在文件资源管理器中显示':'在文件管理器中显示';
 await page.getByRole('menuitem',{name:reveal,exact:true}).click();
 expect(await page.evaluate(()=>(window as any).__opened)).toMatchObject({action:'reveal',path:'README.md',runId:'run',projectId:'p'});
 await link.focus();await page.keyboard.press('Shift+F10');await page.getByRole('menuitem',{name:'复制路径',exact:true}).click();
 expect(await page.evaluate(()=>(window as any).__copied)).toBe(platform==='win32'?'C:\\项目\\README.md':'/actual-task-root/README.md');
 await link.click({button:'right'});await page.getByRole('menuitem',{name:'另存为…'}).click();
 expect(await page.evaluate(()=>(window as any).__opened.action)).toBe('saveAs');
 const code=page.getByRole('link',{name:'src/main.ts',exact:true});await expect(code).toHaveCount(2);
 await code.first().click({button:'right'});await page.getByRole('menuitem',{name:'复制文件内容'}).click();
 expect(await page.evaluate(()=>(window as any).__copied)).toContain('const answer = 42;');
 await link.click({button:'right'});await page.getByRole('menuitem',{name:'打开方式'}).hover();await page.getByRole('menuitem',{name:'Visual Studio Code',exact:true}).click();
 expect(await page.evaluate(()=>(window as any).__opened.application)).toBe('editor');
 if(platform==='win32'){
  await page.getByRole('link',{name:'带行号的文件'}).click({button:'right'});
  await page.getByRole('menuitem',{name:'在文件资源管理器中显示',exact:true}).click();
  expect(await page.evaluate(()=>(window as any).__opened.path)).toBe('src/main.ts');
 }
 await page.getByRole('link',{name:'网站'}).click({button:'right'});await expect(menu).toHaveCount(0);
});

test('remote chat file menus download from the bound run and expose the task terminal',async({page})=>{
 await prepare(page);await page.addInitScript(()=>{
  const w=window as any,d=w.desktop,r=w.__panelRun;
  d.platform='win32';d.terminal={};r.remote={connectionId:'c',path:'/workspace'};r.messages[1].text='[远端文档](/workspace/README.md#L10)';
  window.addEventListener('terminal:open',event=>{w.__terminalDirectory=(event as CustomEvent).detail;});
 });
 await page.reload();await page.locator('.tree-task > button:first-child').click();
 const link=page.getByRole('link',{name:'远端文档'});
 await link.click({button:'right'});await expect(page.getByRole('menuitem',{name:'在文件资源管理器中显示'})).toHaveCount(0);
 await page.getByRole('menuitem',{name:'另存为…'}).click();
 expect(await page.evaluate(()=>(window as any).__opened)).toMatchObject({action:'saveAs',path:'README.md',runId:'run',projectId:'p'});
 await link.click({button:'right'});await page.getByRole('menuitem',{name:'打开方式'}).hover();await page.getByRole('menuitem',{name:'在此处打开终端'}).click();
 expect(await page.evaluate(()=>(window as any).__terminalDirectory)).toEqual({directory:'',runId:'run'});
});

test('file menus keep their first-frame width while native app names load',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>{
  const w=window as any;
  w.__panelRun.messages[1].text='[阶段文档](README.md)';
  w.desktop.projectFiles.apps=()=>new Promise(resolve=>{w.finishLookup=resolve;});
 });
 await page.locator('.tree-task > button:first-child').click();
 const link=page.getByRole('link',{name:'阶段文档'});
 const main=page.locator('[data-slot=context-menu-content]'),sub=page.locator('[data-slot=context-menu-sub-content]');
 await page.evaluate(()=>{
  const w=window as any;
  w.widths={main:[],sub:[]};
  function sample(){
   for(const [name,slot] of [['main','context-menu-content'],['sub','context-menu-sub-content']]){
    const el=document.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
    if(el&&el.offsetWidth)w.widths[name].push(el.offsetWidth);
   }
   w.sampleMenuFrame=requestAnimationFrame(sample);
  }
  sample();
 });
 await link.click({button:'right'});
 await expect(main.getByText('使用系统默认应用打开')).toBeVisible();
 await main.getByRole('menuitem',{name:'打开方式'}).hover();
 await expect(sub.getByRole('menuitem',{name:'系统默认应用',exact:true})).toBeVisible();
 const longName='Very Long Editor Name '.repeat(5).trim();
 await page.evaluate(name=>(window as any).finishLookup([{id:'default',name:'Cursor'},{id:'editor',name}]),longName);
 await expect(main.getByText('在 Cursor 中打开')).toBeVisible();
 const item=sub.getByRole('menuitem',{name:longName,exact:true});
 await expect(item).toHaveAttribute('title',longName);
 expect(await item.locator('span').evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
 await page.keyboard.press('Escape');await page.keyboard.press('Escape');
 await expect(main).toHaveCount(0);
 await link.click({button:'right'});await expect(main.getByText('在 Cursor 中打开')).toBeVisible();
 const widths=await page.evaluate(async()=>{
  await new Promise<void>(done=>requestAnimationFrame(()=>done()));
  const w=window as any;cancelAnimationFrame(w.sampleMenuFrame);
  return w.widths as {main:number[];sub:number[]};
 });
 for(const frames of [widths.main,widths.sub]){
  expect(frames.length).toBeGreaterThan(1);
  expect(new Set(frames).size).toBe(1);
 }
});
