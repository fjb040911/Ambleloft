import {test,expect} from '@playwright/test';

test('project permissions, expert submenu, draft chips and fixed role on follow-up',async({page},info)=>{
 const errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  const w=window as any,extensionId='sample.books',scope='trial',createdAt='2026-12-01',revision='a'.repeat(64);
  const hostId='ext-project-'+'1'.repeat(64),id='a';
  const cap='books.read@1',extra='books.edit@1',blocked='books.publish@1';
  const projects=[{name:'测试工程',hostId,id,availableCapabilities:[cap,extra,blocked],accessLabel:'评审者'}];
  const workspace={title:'Remote',icon:'boxes',projects:'我的工程',overview:'概览',activity:'活动',
   capabilityProtocol:{provides:[{id:cap,operation:'books.read'},{id:extra,operation:'books.edit'},{id:blocked,operation:'books.publish'}]},
   composer:{title:'工程操作',groups:[{title:'查询',items:[
    {id:'index',title:'读取目录',capability:cap,skill:'检索方法'},{id:'details',title:'查看详细信息',capability:cap}]}]}};
  const item={manifest:{id:extensionId,name:'Example',version:'1',contributes:{}},workspace,home:{title:'Main'},
   capabilityTitles:{[cap]:'读取资料',[extra]:'编辑资料',[blocked]:'发布资料'},trusted:true,enabled:true,active:revision};
  const experts=['工程资料分析专家','技术评审专家'].map((title,i)=>({id:'reader'+i,title,revision:1,description:'核对工程资料',
    bindings:[{id:cap,operation:'books.read'}],status:'compatible',denied:[],missing:[],optionalMissing:[],skillLabels:['工程校对']}));
  const compatibility={experts,projectId:hostId,bundled:[],available:[cap,extra],revision};
  const state={theme:'light',language:'zh-CN',layoutMode:'activity',tasks:[],
    projects:[{id:hostId,type:'extension',name:projects[0].name,path:'',createdAt,provider:{extensionId,scope,externalProjectId:id}}]};
  const runs:any[]=[];
  w.desktop={getDevice:async()=>({mode:'desktop',platform:'darwin'}),getProvider:async()=>({configured:true,model:'fixture',baseUrl:'http://fixture'}),
   readWorkspace:async()=>state,listRuns:async()=>runs,onRun:()=>()=>{},onCommand:()=>()=>{},
   extensions:{list:async()=>({installed:[structuredClone(item)],capabilities:{}}),onChanged:()=>()=>{}},
   startRun:async(input:any)=>{
    w.__start=input;
    const run={id:'fresh',projectId:hostId,createdAt,title:input.prompt,model:'fixture',status:'completed',
     workspaceExpert:{...input.workspaceExpert,title:experts.find(e=>e.id===input.workspaceExpert.id)!.title},
     expertActivity:{extensionId,version:'1',description:'核对工程资料',skills:[{label:'工程校对',name:'check'}],operations:[{id:'books.read',title:'读取资料',returned:1,failed:0}]},
     messages:[{id:'u',role:'user',text:input.prompt},{id:'a',role:'assistant',text:'OK'}],tools:[],approvals:[]};
    runs.push(run);return structuredClone(run);
   },
   extensionPage:{onInteraction:()=>()=>{},onInteractionClose:()=>()=>{},context:async()=>{},overlay:()=>{},
    workspace:async(input:any)=>({scope,account:'reader',projects,activity:[],status:'Online',state:'ready',
     compatibility:input.action==='compatibility'&&!w.offline?compatibility:undefined,opened:projects.find(p=>p.id===input.id)?.hostId})}};
 });
 await page.goto('/');
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 const menu=(name:string)=>page.getByRole('menuitem',{name,exact:true});
 await button('Remote').first().click();
 await page.locator('.provider-nav .project-tree-name').first().hover();
 await button('在项目中新建任务：测试工程').click();
 await button('工程权限').click();
 const panel=page.locator('[data-slot=popover-content]');
 await expect(panel).toContainText('评审者');
 await expect(panel).toContainText('读取资料');
 await expect(panel).not.toContainText('发布资料');
 await page.evaluate(()=>{(window as any).offline=true});
 await button('刷新工程能力').click();
 await expect(panel).toContainText('暂时无法核实工程权限');
 await expect(panel).not.toContainText('读取资料');
 await page.evaluate(()=>{(window as any).offline=false});
 await page.keyboard.press('Escape');
 const draft=page.getByRole('textbox',{name:'任务内容'});
 await draft.fill('请核对当前工程');
 const pick=async()=>{
  await button('添加内容').click();
  await menu('专家角色').hover();
  await page.getByRole('menuitem',{name:/^工程资料分析专家/}).click();
 };
 await pick();
 const chips=page.locator('[data-workspace-selection]:visible');
 await expect(chips).toContainText('工程资料分析专家');
 await button('工程权限').click();
 await expect(panel.locator('li').filter({hasText:'编辑资料'})).toContainText('超出专家范围');
 await expect(panel.locator('li').filter({hasText:'读取资料'})).toContainText('专家可用');
 await page.keyboard.press('Escape');
 await expect(page.locator('.composer-bottom')).not.toContainText('工程资料分析专家');
 await expect(button('默认权限')).toHaveCount(0);
 await button('添加内容').click();
 await menu('技能').hover();
 await menu('检索方法').click();
 await page.keyboard.press('Escape');await page.keyboard.press('Escape');
 await button('添加内容').click();
 await menu('工程操作').hover();
 await menu('读取目录').click();
 await button('读取目录').click();
 await menu('查看详细信息').click();
 await button('检索方法').click();
 await expect(panel).toContainText('扩展内置');
 await page.keyboard.press('Escape');
 await button('选择专家 · 工程资料分析专家').click();
 await page.getByRole('button',{name:/^技术评审专家/}).click();
 await expect(chips).toContainText('技术评审专家');
 await expect(panel).toHaveCount(0);
 await page.screenshot({path:info.outputPath('chips.png')});
 await page.setViewportSize({width:390,height:760});
 await expect(chips).toBeVisible();
 expect(await chips.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy();
 await button('移除 · 技术评审专家').click();
 await page.setViewportSize({width:1240,height:840});
 await expect(chips).not.toContainText('技术评审专家');
 await expect(chips).toContainText('检索方法');
 await expect(chips).toContainText('查看详细信息');
 await expect(draft).toHaveValue('请核对当前工程');
 await pick();
 await draft.press('Enter');
 await expect(button('查看技能与调用 · 工程资料分析专家')).toBeVisible();
 await expect(chips).toContainText('只读');
 await expect(chips).not.toContainText('检索方法');
 await expect(chips.getByRole('button',{name:/移除/})).toHaveCount(0);
 expect(await page.evaluate(()=>(window as any).__start)).toMatchObject({workspaceExpert:{id:'reader0'},workspaceInput:{skills:['检索方法'],intent:'details'}});
 await button('查看技能与调用 · 工程资料分析专家').click();
 await expect(panel).toContainText('工程校对');
 await expect(panel).toContainText('核对工程资料');
 await button('新建任务以切换专家').click();
 await expect(draft).toHaveValue('');
 await expect(chips).toHaveCount(0);
 expect(errors).toEqual([]);
});
