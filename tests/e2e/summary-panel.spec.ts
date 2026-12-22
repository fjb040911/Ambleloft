import {test,expect,type Page} from '@playwright/test';
import {prepare} from './fixtures/file-panel';

async function start(page:Page){
 await prepare(page);
 await page.locator('.tree-task > button:first-child').filter({hasText:'项目任务'}).click();
 await expect(page.getByRole('textbox',{name:'继续对话'})).toBeVisible();
 return page.locator('#conversation-summary');
}
async function emit(page:Page,patch:Record<string,unknown>){
 await page.evaluate(patch=>{
  const w=window as any;
  Object.assign(w.__panelRun,patch);
  w.__panelEmit(structuredClone(w.__panelRun));
 },patch);
}
const file={id:'d',kind:'delivery',name:'README.md',path:'README.md',size:230,turnKey:'u',modifiedAt:''};
const plan={turnKey:'u',explanation:'',steps:[{step:'检查原始资料',status:'completed'},{step:'整理项目文档',status:'inProgress'},{step:'校验交付文件',status:'pending'}]};
const tool={id:'agent',turnKey:'u',type:'analysis',status:'completed',analysisAgent:{name:'资料核对',id:'worker',avatar:1},label:'核对',detail:'已完成清单核对。'};
const user={id:'u',role:'user',text:'根据设计说明补全项目文档。',attachments:[{name:'设计说明.pdf',path:'/source/设计说明.pdf'}]};

test('summary follows runtime status, exposes only attributed changes, and returns from file and agent details',async({page})=>{
 const panel=await start(page);
 await emit(page,{status:'running',messages:[user],artifacts:[file,{...file,id:'x',kind:'change',name:'secret.log',path:'secret.log'}],plans:[plan],
  tools:[tool,{...tool,id:'agent2',analysisAgent:{name:'文档检查',id:'second',avatar:0},status:'running'},
   {type:'fileChange',turnKey:'u',id:'write',status:'completed',detail:JSON.stringify([{path:'src/main.ts',kind:'update'}])}],
  fileChanges:[{turnKey:'u',files:[{path:'src/main.ts',id:'1',status:'modified',additions:5,deletions:2},{path:'other.ts',status:'modified',id:'2'}]}]});
 await page.locator('.summary-trigger').click();
 await expect(panel).toContainText('1 / 3');
 await expect(panel).not.toContainText('secret.log');
 await expect(panel).toContainText('1 个文件');
 await expect(panel).toContainText('1 进行中');
 await panel.screenshot({path:'test-results/summary-running.png',animations:'disabled'});
 await panel.getByText('1 进行中',{exact:false}).click();
 await panel.getByText('资料核对',{exact:true}).click();
 await expect(panel).toContainText('已完成清单核对。');
 await panel.getByLabel('返回').click();
 await panel.getByLabel('返回').click();
 await panel.getByText('1 个文件').click();
 await expect(page.locator('.changes-panel')).toContainText('src/main.ts');
 await expect(page.locator('.changes-panel')).not.toContainText('other.ts');
 await page.getByRole('button',{name:'关闭变更面板'}).click();
 await panel.getByText('README.md',{exact:true}).click();
 await expect(page.locator('.file-markdown h1')).toHaveText('项目说明');
 await page.locator('.toolbar').getByRole('button',{name:'摘要',exact:true}).click();
 await expect(panel).toBeVisible();
 await emit(page,{status:'completed',plans:[{...plan,steps:plan.steps.map(s=>({...s,status:'completed'}))}],tools:[tool]});
 await expect(panel.getByText('全部完成')).toBeVisible();
 await expect(panel.getByText('整理项目文档')).toBeHidden();
 await panel.getByText('全部完成').click();
 await expect(panel.getByText('整理项目文档')).toBeVisible();
 await panel.getByRole('button',{name:'关闭摘要'}).click();
 await expect(page.locator('.summary-trigger')).toBeFocused();
});

test('summary routes native pending requests to the existing dock and removes resolved requests',async({page})=>{
 const panel=await start(page);
 await emit(page,{status:'waiting',questions:[{id:'one',blocking:true,questions:[{id:'q',question:'需要附录吗？',header:'附录'}]}],messages:[user],plans:[plan]});
 await expect(page.locator('.summary-trigger span')).toBeVisible();
 await page.locator('.summary-trigger').click();
 await expect(panel).toContainText('需要附录吗？');
 await page.getByRole('button',{name:'稍后填写'}).click();
 await panel.getByText('去回答').click();
 await expect(page.getByRole('button',{name:'稍后填写'})).toBeVisible();
 await emit(page,{questions:[],approvals:[{id:'a',method:'item/fileChange/requestApproval',detail:JSON.stringify({reason:'保存项目文档'})}]});
 await expect(panel).toContainText('保存项目文档');
 await page.getByRole('button',{name:'收起请求'}).click();
 await panel.getByText('查看授权').click();
 await expect(page.getByRole('region',{name:'执行授权'})).toBeVisible();
 await emit(page,{approvals:[],status:'failed',error:'导出文件失败'});
 await expect(panel).not.toContainText('待你处理');
 await expect(panel).toContainText('导出文件失败');
});

test('summary sources honor history paging, search and drafts without promoting queued messages',async({page})=>{
 const panel=await start(page);
 await page.evaluate(()=>{
  const w=window as any;
  w.desktop.selectAttachments=async()=>[{name:'新资料.md',path:'/tmp/新资料.md'}];
  w.desktop.getRunPage=async()=>({...w.__panelRun,historyBefore:null,messages:[{id:'old',role:'user',text:'早期附件',attachments:[{name:'旧表格.xlsx',path:'/tmp/旧表格.xlsx'}]}],tools:[],artifacts:[{id:'oldfile',turnKey:'old',kind:'delivery',path:'README.md',name:'旧文档.md',size:123}]});
 });
 await emit(page,{historyBefore:'prev',artifacts:[file],messages:[user,{...user,id:'queued',turnKey:'u',inputDeliveryState:'queued',attachments:[{name:'未发送.md',path:'/tmp/未发送.md'}]}],
  tools:[{id:'read',turnKey:'u',type:'commandExecution',status:'completed',label:'read',detail:'',commandActions:[{type:'read',path:'src/main.ts'}]},
   {id:'web',turnKey:'u',type:'webSearch',status:'completed',label:'search',detail:JSON.stringify({action:{url:'https://example.org/docs'}})}]});
 await page.locator('.summary-trigger').click();
 await panel.getByText('加载更早的对话').click();
 await expect(panel.getByText('仅显示已加载的记录')).toHaveCount(0);
 await expect(panel).not.toContainText('旧文档.md');
 await panel.getByText(/查看全部来源/).click();
 await expect(panel).toContainText('旧表格.xlsx');
 await expect(panel).not.toContainText('未发送.md');
 await panel.getByRole('searchbox').fill('main');
 await expect(panel).toContainText('main.ts');
 await expect(panel.getByText('旧表格.xlsx')).toBeHidden();
 await panel.getByLabel('返回').click();
 await panel.getByLabel('添加资料到输入框').click();
 await expect(page.getByRole('button',{name:'移除附件 新资料.md'})).toBeVisible();
 await expect(panel).not.toContainText('新资料.md');
 await page.setViewportSize({width:780,height:680});
 await expect(page.locator('.summary-slot')).toHaveClass(/overlay/);
 await page.evaluate(()=>document.documentElement.dataset.theme='dark');
 await panel.screenshot({path:'test-results/summary-dark.png',animations:'disabled'});
 await panel.getByText('设计说明.pdf').click();
 await expect(page.getByRole('dialog')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(panel).toBeVisible();
});

test('resizing persists, a plain question stays empty and standalone files use the existing preview',async({page})=>{
 await prepare(page);
 await page.addInitScript(()=>{
  const w=window as any;
  const run={...w.__panelRun,projectId:null,artifacts:[{id:'doc',kind:'delivery',name:'report.md',path:'report.md',size:10,turnKey:'u'}]};
  w.desktop.listRuns=async()=>[run,{...run,id:'plain',title:'普通问答',artifacts:[]}];
  w.desktop.readWorkspace=async()=>({tasks:[],projects:[],theme:'light',layoutMode:'classic'});
  w.desktop.accessArtifact=async(input:any)=>input.preview?{name:'report.md',text:'# 导出报告'}:null;
  sessionStorage.setItem('atelier.active-view.v1',JSON.stringify({page:'home',activeGroup:'chats'}));
 });
 await page.reload();
 const tasks=page.locator('.tree-task > button:first-child');
 await tasks.filter({hasText:'项目任务'}).click();
 const panel=page.locator('#conversation-summary');
 await page.locator('.summary-trigger').click();
 await expect(panel.getByLabel('项目文件')).toHaveCount(0);
 const resizer=page.getByRole('separator',{name:'调整摘要面板宽度'});
 await resizer.press('End');await expect(panel).toHaveCSS('width','440px');
 await resizer.press('Home');await expect(panel).toHaveCSS('width','300px');
 await resizer.press('ArrowLeft');await expect(panel).toHaveCSS('width','316px');
 await panel.getByText('report.md',{exact:true}).click();
 await expect(page.getByRole('dialog')).toContainText('导出报告');
 await page.getByRole('button',{name:'关闭',exact:true}).click();
 await panel.getByLabel('更多文件操作 report.md').click();
 await page.getByRole('menuitem',{name:'引用到输入框'}).click();
 await expect(page.getByRole('textbox',{name:'继续对话'})).toHaveValue('report.md');
 await tasks.filter({hasText:'普通问答'}).click();
 await expect(panel).toBeHidden();
 await page.locator('.summary-trigger').click();
 await expect(panel).toHaveCSS('width','316px');
 await expect(panel).toContainText('暂无摘要');
 await expect(panel).not.toContainText('report.md');
 await expect(page.getByRole('textbox',{name:'继续对话'})).toHaveValue('');
 await tasks.filter({hasText:'项目任务'}).click();
 await expect(panel).toContainText('report.md');
 await expect(page.getByRole('textbox',{name:'继续对话'})).toHaveValue('report.md');
});

test('summary shows verified knowledge and web sources only, and tracks the latest turn',async({page})=>{
 const panel=await start(page);
 const search={id:'search',type:'mcpToolCall',label:'extension_invoke_operation',status:'completed',turnKey:'u',
  detail:JSON.stringify({arguments:{operationId:'local.weknora.search',input:{knowledgeBaseId:'kb'}},result:{structuredContent:{ok:true,value:{hits:[
   {knowledgeBaseId:'kb',title:'项目规范',chunkId:'1',text:'核对原文片段。'},
   {knowledgeBaseId:'other',title:'越界文档',chunkId:'2',text:'越界片段'}]}}}})};
 await emit(page,{messages:[user,{...user,id:'u2',attachments:[],text:'继续'}],plans:[plan],tools:[tool,search,
  {id:'url',type:'webSearch',label:'search',turnKey:'u2',detail:JSON.stringify({action:{url:'javascript:void(0)'}}),status:'completed'},
  {id:'part',type:'webSearch',label:'search',turnKey:'u2',detail:JSON.stringify({action:{url:'https://example.com'}}),status:'failed'}]});
 await page.locator('.summary-trigger').click();
 await expect(panel).not.toContainText('子代理');
 await expect(panel).not.toContainText('本轮进度');
 await panel.getByText(/查看全部来源/).click();
 await expect(panel).toContainText('核对原文片段。');
 await expect(panel).not.toContainText('越界');
 await expect(panel.locator('a')).toHaveCount(0);
 await page.keyboard.press('Escape');
 await expect(panel.getByText('查看全部来源',{exact:false})).toBeVisible();
});

for(const platform of ['win32','darwin'] as const)test(`panel controls stay in place and clear of window controls on ${platform}`,async({page})=>{
 await prepare(page,platform);
 await page.locator('.tree-task > button:first-child').filter({hasText:'项目任务'}).click();
 await expect(page.getByRole('textbox',{name:'继续对话'})).toBeVisible();
 const toolbar=page.locator('.toolbar');
 const summary=toolbar.getByRole('button',{name:'摘要',exact:true});
 const files=toolbar.getByRole('button',{name:/^(显示|隐藏)侧边面板$/});
 const panel=page.locator('#conversation-summary');
 const positions=()=>toolbar.locator('.workspace-actions button').evaluateAll(buttons=>buttons.map(button=>{
  const {x,y,width,height}=button.getBoundingClientRect();
  return {x,y,width,height};
 }));
 await emit(page,{messages:[user],plans:[plan],artifacts:[file]});
 await expect(summary).toBeVisible();
 const before=await positions();
 expect(before).toHaveLength(platform==='win32'?2:5);
 for(const button of before){
  expect(button.width).toBeGreaterThanOrEqual(32);
  expect(button.height).toBeGreaterThanOrEqual(32);
  expect(button.y).toBe(before[0].y);
 }
 if(platform==='win32'){
  const chrome=page.locator('.windows-chrome');
  await expect(chrome).toHaveCSS('height','38px');
  expect(before[0].y).toBeGreaterThanOrEqual(38);
  await expect(chrome.locator('.panel-actions')).toHaveCount(0);
  await expect(chrome).toHaveCSS('app-region','drag');
  await expect(summary).toHaveCSS('app-region','no-drag');
 }
 await summary.click();
 await expect(panel).toBeVisible();
 await expect(summary).toHaveAttribute('aria-pressed','true');
 await expect(panel.locator('header button')).toHaveCount(1);
 expect(await positions()).toEqual(before);
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
  await page.mouse.move(0,200);
  await page.screenshot({path:`test-results/toolbar-${platform}-${theme}.png`,clip:{x:1120,y:0,width:480,height:350},animations:'disabled'});
 }
 await files.click();
 await expect(panel).toBeHidden();
 await expect(files).toHaveAttribute('aria-pressed','true');
 await expect(summary).toHaveAttribute('aria-pressed','false');
 await page.getByRole('button',{name:'展开预览',exact:true}).click();
 await expect(page.getByRole('button',{name:'恢复面板宽度'})).toBeVisible();
 expect(await positions()).toEqual(before);
 await page.getByRole('button',{name:'恢复面板宽度'}).click();
 await page.getByRole('button',{name:'关闭文件面板'}).click();
 await expect(panel).toBeVisible();
 await summary.press('Enter');
 await expect(panel).toBeHidden();
 await expect(summary).toBeFocused();
 await files.press('Enter');
 await page.getByRole('button',{name:'关闭文件面板'}).click();
 await expect(files).toBeFocused();
 for(const width of [800,390]){
  await page.setViewportSize({width,height:700});
  await expect(files).toBeInViewport({ratio:1});
  await expect(summary).toBeInViewport({ratio:1});
  const box=await toolbar.boundingBox();
  expect(box!.x+box!.width).toBeLessThanOrEqual(width);
  if(platform==='win32'){
   const right=await page.locator('.windows-chrome button').evaluateAll(buttons=>Math.max(...buttons.map(button=>button.getBoundingClientRect().right)));
   expect(width-right).toBeGreaterThanOrEqual(150);
  }
  await page.screenshot({path:`test-results/toolbar-${platform}-${width}.png`,clip:{x:0,y:0,width,height:115},animations:'disabled'});
 }
});

test('Windows panel actions clear a taller native caption area after zoom or resize',async({page})=>{
 await prepare(page,'win32');
 await page.locator('.tree-task > button:first-child').filter({hasText:'项目任务'}).click();
 const summary=page.locator('.summary-trigger');
 const files=page.locator('.panel-actions button[aria-controls="project-file-panel"]');
 const panel=page.locator('#conversation-summary');
 await expect(summary).toBeVisible();
 // Simulate the overlay's CSS-pixel measurements, including a fractional edge.
 for(const [width,height,caption] of [[1280,720,57],[800,560,47.5],[1366,768,38],[1024,640,76]]){
  await page.setViewportSize({width,height});
  await page.evaluate(h=>document.documentElement.style.setProperty('--windows-caption-height',h+'px'),caption);
  const safe=async()=>{
   for(const button of [summary,files]){
    const rect=(await button.boundingBox())!;
    expect(rect.y).toBeGreaterThanOrEqual(caption);
    expect(rect.x+rect.width).toBeLessThanOrEqual(width);
    await expect(button).toBeInViewport({ratio:1});
   }
   expect((await page.locator('.workspace-sidebar-container').boundingBox())!.y).toBeGreaterThanOrEqual(caption);
  };
  await safe();
  await summary.click();
  await expect(panel).toBeVisible();
  await safe();
  await files.click();
  await expect(panel).toBeHidden();
  await page.getByRole('button',{name:'关闭文件面板'}).click();
  await expect(panel).toBeVisible();
  await panel.getByRole('button',{name:'关闭摘要'}).click();
  await expect(summary).toBeFocused();
 }
});
