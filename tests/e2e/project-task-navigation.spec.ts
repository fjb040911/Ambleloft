import {test,expect} from '@playwright/test';
import {makeLongChatHistory, checkLongChatHistory} from './fixtures/long-chat-history';

test.beforeEach(async({page})=>{
 await page.addInitScript(()=>{
  const restoreCase=new URL(location.href).searchParams.get('restore');
  if(restoreCase==='slow-list'){
   sessionStorage.setItem('atelier.active-view.v1',JSON.stringify({page:'home',projectId:'',runId:'project-run',activeGroup:'chats'}));
  }else sessionStorage.removeItem('atelier.active-view.v1');
  if(restoreCase==='receipt') {
   sessionStorage.setItem('amble.composer-draft.v1:new-chat:receipt',JSON.stringify({id:'previous-send',kind:'start',state:'sending',text:'先前的首条消息',options:{}}));
  }
  const createdAt='2026-11-04T09:00:00Z';
  const runs=[{id:'project-run',title:'项目内任务',projectId:'project'},{id:'standalone-run',title:'独立任务',projectId:null}].map(run=>({...run,createdAt,status:'completed',model:'fixture',messages:[{id:run.id+'-user',role:'user',text:run.title},{id:run.id+'-answer',role:'assistant',phase:'final_answer',text:run.title+'的结果'}],tools:[],approvals:[]}));
  const workspace={language:'zh-CN',layoutMode:'activity',theme:'light',projects:[{id:'project',name:'重启测试项目',path:'/tmp/restart-test',createdAt}],tasks:[{id:'draft',title:'项目草稿',prompt:'继续项目草稿',projectId:'project',status:'draft',revision:1,createdAt}]};
  if(restoreCase==='draft')sessionStorage.setItem('amble.composer-draft.v1:new-chat:origin',JSON.stringify(workspace.tasks[0]));
  const connectionState=new URL(location.href).searchParams.get('ssh');
  if(connectionState)Object.assign(workspace.projects[0],{type:'ssh',connectionId:'server'});
  (window as any).desktop={
   ssh:{list:async()=>[{id:'server',state:connectionState,host:'example.test',username:'tester',port:22}],onChanged:()=>()=>{}},

   getProvider:async()=>({configured:true,model:'fixture',baseUrl:'http://fixture'}),getDevice:async()=>({mode:'desktop'}),readWorkspace:async()=>workspace,
   listRuns:async()=>{
    if(restoreCase==='slow-list')await new Promise(resolve=>{(window as any).releaseList=resolve;});
    return runs.map(run=>({...run,summaryOnly:true,messages:[]}));
   },
   composerSendStatus:async()=>({state:'accepted',runId:'project-run'}),
   getRunPage:async({id}:any)=>{await new Promise(resolve=>setTimeout(resolve,80));return structuredClone(runs.find(run=>run.id===id));},
   startRun:async(input:any)=>{(window as any).__startInput=input;return {id:'fresh',title:input.prompt,projectId:input.projectId,createdAt,status:'completed',model:'fixture',messages:[{id:'u-fresh',role:'user',text:input.prompt}],tools:[],approvals:[]};},
   onRun:()=>()=>{},onCommand:()=>()=>{},
   onOpenConversation:(callback:any)=>{(window as any).__openConversation=callback;return()=>{};},
  };
 });
 await page.goto('/');
});

test('first project task after restart keeps its project category, including after switching to standalone tasks',async({page})=>{
 const groups=page.getByRole('navigation',{name:'分组导航'});
 const projectTask=page.locator('.tree-task > button:first-child').filter({hasText:'项目内任务'});
 // Reload clears the restored view and rehydrates only task summaries, as on a cold start.
 await page.reload();
 await projectTask.click();
 await expect(page.getByText('项目内任务的结果',{exact:true})).toBeVisible();
 await expect(groups.getByRole('button',{name:'项目',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('.tree-task.selected')).toContainText('项目内任务');
 await groups.getByRole('button',{name:'任务',exact:true}).click();
 await page.locator('.tree-task > button:first-child').filter({hasText:'独立任务'}).click();
 await expect(page.getByText('独立任务的结果',{exact:true})).toBeVisible();
 await expect(groups.getByRole('button',{name:'任务',exact:true})).toHaveAttribute('aria-pressed','true');
 await groups.getByRole('button',{name:'项目',exact:true}).click();
 await projectTask.click();
 await expect(groups.getByRole('button',{name:'项目',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('.tree-task.selected')).toContainText('项目内任务');
});

test('external conversation openings use the target project for runs and drafts',async({page})=>{
 const groups=page.getByRole('navigation',{name:'分组导航'});
 await expect(groups.getByRole('button',{name:'项目',exact:true})).toBeVisible();
 await page.evaluate(()=>(window as any).__openConversation({kind:'run',recordId:'project-run'}));
 await expect(page.getByText('项目内任务的结果',{exact:true})).toBeVisible();
 await expect(groups.getByRole('button',{name:'项目',exact:true})).toHaveAttribute('aria-pressed','true');
 await page.evaluate(()=>(window as any).__openConversation({kind:'run',recordId:'standalone-run'}));
 await expect(page.getByText('独立任务的结果',{exact:true})).toBeVisible();
 await expect(groups.getByRole('button',{name:'任务',exact:true})).toHaveAttribute('aria-pressed','true');
 await page.evaluate(()=>(window as any).__openConversation({kind:'draft',recordId:'draft'}));
 await expect(page.getByRole('textbox',{name:'任务内容'})).toHaveValue('继续项目草稿');
 await expect(groups.getByRole('button',{name:'项目',exact:true})).toHaveAttribute('aria-pressed','true');
});

for(const submit of ['enter','button'])test(`standalone creation after a project task sends no project or previous run via ${submit}`,async({page})=>{
 const groups=page.getByRole('navigation',{name:'分组导航'});
 await page.locator('.tree-task > button:first-child').filter({hasText:'项目内任务'}).click();
 await expect(page.getByText('项目内任务的结果',{exact:true})).toBeVisible();
 await groups.getByRole('button',{name:'任务',exact:true}).click();await page.locator('#workspace-sidebar').getByRole('button',{name:/^新建任务/}).click();
 await expect(page.getByRole('combobox',{name:'当前项目'})).toHaveText('不关联项目');
 await page.getByRole('textbox',{name:'任务内容'}).fill('全新的独立任务');
 if(submit==='enter')await page.getByRole('textbox',{name:'任务内容'}).press('Enter');
 else await page.getByRole('button',{name:'发送任务',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__startInput?.projectId)).toBe(null);
 expect(await page.evaluate(()=>(window as any).__startInput.runId)).toBeUndefined();
 expect(await page.evaluate(()=>(window as any).__startInput.draftId)).toBeUndefined();
 await expect(groups.getByRole('button',{name:'任务',exact:true})).toHaveAttribute('aria-pressed','true');
});

for(const state of ['connected','disconnected'])test('a delayed SSH conversation cannot reclaim a new chat ('+state+')',async({page})=>{
 await page.goto('/?ssh='+state);
 await expect(page.locator('.ssh-nav-state')).toHaveAttribute('data-state',state);
 await page.locator('.tree-task > button:first-child').filter({hasText:'项目内任务'}).click();
 await expect(page.getByText('项目内任务的结果',{exact:true})).toBeVisible();
 // An external open must fetch its target, even if the sidebar already has the run.
 await page.evaluate(()=>{
  const w=window as any,read=w.desktop.getRunPage,start=w.desktop.startRun;
  w.desktop.getRunPage=async(input:any)=>{await new Promise(resolve=>{w.releaseRead=resolve;});const result=await read(input);w.readComplete=true;return result;};
  w.desktop.startRun=async(input:any)=>{await new Promise(resolve=>{w.releaseSend=resolve;});return start(input);};
  w.__openConversation({kind:'run',recordId:'project-run'});
 });
 await page.waitForFunction(()=>typeof (window as any).releaseRead==='function');
 await page.locator('.toolbar').getByRole('button',{name:'新建任务',exact:true}).click();
 const input=page.getByRole('textbox',{name:'任务内容'});
 await input.fill('独立聊天首条消息');await input.press('Enter');
 await expect(page.getByLabel('正在发送的消息')).toBeVisible();
 await page.evaluate(()=>(window as any).releaseRead());
 await page.waitForFunction(()=>(window as any).readComplete);
 await expect(page.getByLabel('正在发送的消息')).toBeVisible();
 expect(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('atelier.active-view.v1')!))).toMatchObject({runId:null,projectId:''});
 await page.evaluate(()=>(window as any).releaseSend());
 await expect(page.locator('.toolbar-title')).toHaveText('独立聊天首条消息');
 expect(await page.evaluate(()=>(window as any).__startInput.projectId)).toBeNull();
});

test('a remote first-send receipt leaves a newly opened standalone composer in place',async({page})=>{
 await page.goto('/?ssh=disconnected');
 await page.locator('.project-tree-name').filter({hasText:'重启测试项目'}).click();
 await page.getByRole('button',{name:'新建项目任务',exact:true}).click();
 await page.evaluate(()=>{
  const w=window as any,start=w.desktop.startRun;
  w.desktop.startRun=async(input:any)=>{
   await new Promise(resolve=>{w.releaseProjectSend=resolve;});
   return start(input);
  };
 });
 const input=page.getByRole('textbox',{name:'任务内容'});
 await input.fill('远程项目消息');await input.press('Enter');
 await page.waitForFunction(()=>typeof (window as any).releaseProjectSend==='function');
 await page.locator('.toolbar').getByRole('button',{name:'新建任务',exact:true}).click();
 await page.evaluate(()=>(window as any).releaseProjectSend());
 await expect(input).toBeEditable();
 await input.fill('独立草稿');
 await expect(page.getByRole('combobox',{name:'当前项目'})).toHaveText('不关联项目');
 expect(await page.evaluate(()=>(window as any).__startInput.projectId)).toBe('project');
 await expect(page.locator('.toolbar-title')).toHaveText('新建任务');
});


test('restoring an SSH task never briefly exposes an unrelated new-chat composer',async({page})=>{
 await page.goto('/?ssh=disconnected&restore=slow-list');
 await page.waitForFunction(()=>typeof (window as any).releaseList==='function');
 await expect(page.getByRole('textbox',{name:'任务内容'})).toHaveCount(0);
 await page.locator('.toolbar').getByRole('button',{name:'新建任务',exact:true}).click();
 const input=page.getByRole('textbox',{name:'任务内容'});
 await input.fill('独立任务等待历史加载');await input.press('Enter');
 await page.evaluate(()=>(window as any).releaseList());
 await expect(page.locator('.toolbar-title')).toHaveText('独立任务等待历史加载');
 expect(await page.evaluate(()=>(window as any).__startInput.projectId)).toBeNull();
});

test('a recovered legacy receipt for an SSH task cannot open it in a standalone chat',async({page})=>{
 await page.goto('/?ssh=disconnected&restore=receipt');
 await expect(page.locator('.ssh-nav-state')).toHaveAttribute('data-state','disconnected');
 await expect.poll(()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem('amble.composer-draft.v1:new-chat:receipt')!).state)).toBe('accepted');
 const input=page.getByRole('textbox',{name:'任务内容'});
 await expect(input).toBeEditable();
 await expect(page.getByRole('combobox',{name:'当前项目'})).toHaveText('不关联项目');
 await input.fill('独立任务收到旧回执');await input.press('Enter');
 await expect(page.locator('.toolbar-title')).toHaveText('独立任务收到旧回执');
});

test('a standalone send cannot consume a restored remote project draft',async({page})=>{
 await page.goto('/?ssh=disconnected&restore=draft');
 await expect(page.locator('.ssh-nav-state')).toHaveAttribute('data-state','disconnected');
 await expect(page.getByRole('combobox',{name:'当前项目'})).toHaveText('不关联项目');
 const input=page.getByRole('textbox',{name:'任务内容'});
 await input.fill('独立任务的第一条消息');await input.press('Enter');
 await expect(page.locator('.toolbar-title')).toHaveText('独立任务的第一条消息');
 const target=await page.evaluate(()=>(window as any).__startInput);
 expect(target.projectId).toBeNull();
 expect(target.draftId).toBeUndefined();
 expect(target.runId).toBeUndefined();
});

for (const width of [1280, 390]) test(`ordinary project chat keeps long history stable while scrolling and folding at ${width}px`, async ({page}) => {
  await page.evaluate(history => {
    const api = window.desktop!;
    const getRunPage = api.getRunPage!.bind(api);
    api.getRunPage = async input => {
      const run = await getRunPage(input);
      return run.id === 'project-run' ? {...run, ...history} : run;
    };
  }, makeLongChatHistory());
  await page.locator('.tree-task > button:first-child').filter({hasText: '项目内任务'}).click();
  await expect(page.locator('.tree-task.selected')).toContainText('项目内任务');
  await page.setViewportSize({width, height: 900});
  await checkLongChatHistory(page, page.locator('.conversation-scroll:visible'));
});
