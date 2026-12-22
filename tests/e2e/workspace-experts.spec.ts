import {expect,test} from '@playwright/test';

test('workspace roles follow a task, never spill into new projects or ordinary chat',async({page},info)=>{
 const errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  const extensionId='sample.provider',scope='trial',createdAt='2026-12-01';
  const projects=['Remote A','Remote B'].map((name,i)=>({name,id:'p'+i,hostId:'ext-project-'+String(i).repeat(64)}));
  const experts=[{id:'reader',title:'资料核对',description:'检查当前工程的文件与依赖。'},
    {id:'review',title:'结果分析',description:'核对本任务中已有的测量结果。'}];
  const workspace={title:'Remote',icon:'boxes',projects:'我的工程',overview:'概览',activity:'活动',experts};
  const item={manifest:{id:extensionId,name:'Example',version:'1',contributes:{}},workspace,home:{title:'Main'},trusted:true,enabled:true,active:'a'.repeat(64)};
  const state={theme:'light',language:'zh-CN',layoutMode:'activity',tasks:[],
   projects:projects.map(p=>({id:p.hostId,type:'extension',name:p.name,path:'',createdAt,provider:{extensionId,scope,externalProjectId:p.id}}))};
  const w=window as any;
  w.__starts=[];
  w.__updateRole=()=>{item.active='b'.repeat(64);window.dispatchEvent(new Event('extensions:changed'));};
  const runs:any[]=[];
  w.desktop={getDevice:async()=>({mode:'desktop',platform:'darwin'}),getProvider:async()=>({configured:true,model:'fixture',baseUrl:'http://fixture'}),
   readWorkspace:async()=>state,listRuns:async()=>runs,onRun:()=>()=>{},onCommand:()=>()=>{},
   extensions:{list:async()=>({installed:[structuredClone(item)],capabilities:{}}),onChanged:()=>()=>{}},
   startRun:async(input:any)=>{
    w.__starts.push(input);
    if(input.runId){
     runs[0].messages.push({id:'follow',role:'user',text:input.prompt,composerRequest:{id:input.clientMutationId}});
     return structuredClone(runs[0]);
    }
    const role=experts.find(e=>e.id===input.workspaceExpert?.id);
    const run={id:'fresh',projectId:input.projectId,createdAt,title:input.prompt,model:'fixture',status:'completed',
     workspaceExpert:role?{...input.workspaceExpert,title:role.title}:undefined,
     messages:[{id:'u',role:'user',text:input.prompt},{id:'a',role:'assistant',text:'OK'}],tools:[],approvals:[]};
    runs.push(run);return structuredClone(run);
   },
   extensionPage:{onInteraction:()=>()=>{},onInteractionClose:()=>()=>{},context:async()=>{},overlay:()=>{},
    workspace:async(input:any)=>({scope,projects,activity:[],status:'Online',state:'ready',opened:projects.find(p=>p.id===input.id)?.hostId})}};
 });
 await page.goto('/');
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).first().click();
 await click('Remote');
 const newTask=async (index:number)=>{
  await page.locator('.provider-nav .project-tree-name').nth(index).hover();
  await click('在项目中新建任务：Remote '+(index?'B':'A'));
 };
 await newTask(0);
 await click('工程专家 · 默认助手');
 await page.getByRole('button',{name:/^资料核对/}).click();
 await click('工程专家 · 资料核对');
 await expect(page.getByRole('button',{name:/^资料核对/})).toHaveAttribute('aria-pressed','true');
 await page.screenshot({path:info.outputPath('picker.png'),animations:'disabled'});
 await page.getByRole('button',{name:/^结果分析/}).click();
 const input=page.getByRole('textbox',{name:'任务内容'});
 await input.fill('检查当前测量');
 await input.press('Enter');
 await expect.poll(()=>page.evaluate(()=>(window as any).__starts.length)).toBe(1);
 expect(await page.evaluate(()=>(window as any).__starts[0].workspaceExpert)).toEqual({
  id:'review',extensionId:'sample.provider',revision:'a'.repeat(64),projectId:'ext-project-'+'0'.repeat(64)});
 const label=page.getByTitle('结果分析 · 只读专家，切换角色请新建任务');
 await expect(label).toBeVisible();
 await newTask(1);
 await expect(page.getByRole('button',{name:'工程专家 · 默认助手'})).toBeVisible();
 await page.locator('.provider-nav .tree-task').getByText('检查当前测量').click();
 await expect(label).toBeVisible();
 const follow=page.getByRole('textbox',{name:'继续对话'});
 await follow.fill('继续分析');
 await follow.press('Enter');
 await expect.poll(()=>page.evaluate(()=>(window as any).__starts.length)).toBe(2);
 expect(await page.evaluate(()=>(window as any).__starts[1].runId)).toBe('fresh');
 await page.evaluate(()=>(window as any).__updateRole());
 await expect(page.getByText(/原工程专家版本已变化/)).toBeVisible();
 await follow.fill('请继续');
 await follow.press('Enter');
 await expect(follow).toHaveValue('请继续');
 expect(await page.evaluate(()=>(window as any).__starts.length)).toBe(2);
 await click('项目');
 await expect(page.getByRole('button',{name:/工程专家/})).toHaveCount(0);
 expect(errors).toEqual([]);
});
