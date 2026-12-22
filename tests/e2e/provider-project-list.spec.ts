import {expect,test,type Page} from '@playwright/test';

async function openProvider(page:Page,actions=false){
 await page.addInitScript(actions=>{
   const createdAt='2026-01-01',extensionId='sample.provider',scope='account';
   const projects=['Remote A','Remote B'].map((name,i)=>({name,id:'p'+i,hostId:'remote-'+i,description:'Remote project '+i,pageTitle:'Project page'}));
   const state={theme:'light',language:'zh-CN',layoutMode:'activity',
     projects:[{id:'local',name:'Ordinary',path:'/tmp',createdAt},...projects.map(p=>({
       id:p.hostId,type:'extension',name:p.name,path:'',createdAt,provider:{extensionId,scope,externalProjectId:p.id}
     }))],
     tasks:Array.from({length:7},(_,i)=>({id:'t'+i,title:i===3?'A long task title '.repeat(12).trim():'Draft '+i,projectId:'remote-0',status:'draft',prompt:'Sample '+i,modelId:'',createdAt}))};
   const workspace={title:'Remote',icon:'boxes',projects:'我的工程',overview:'概览',activity:'活动',create:'create',createTitle:'新建工程'};
   if(actions)Object.assign(workspace,{
     resources:{title:'浏览目录',importTitle:'导入文件'},
     sidebar:{sections:[{type:'navigation',items:[
       {view:'overview',icon:'layout-dashboard'},{view:'activity',icon:'activity',badge:'running'},
       {action:'create',icon:'book-open',title:'示例库'},{action:'browse',icon:'folder'},{action:'import',icon:'upload'}
     ]},{type:'projectTree'}]}
   });
   const item={manifest:{id:extensionId,name:'Example',version:'1',contributes:{}},workspace,home:{title:'Main'},trusted:true,enabled:true,active:'one'};
   const w=window as any;
   w.__surfaceOpens=[];w.__surfaceCloses=[];w.__directoryMode='ok';
   w.desktop={getDevice:async()=>({mode:'desktop',platform:'darwin'}),getProvider:async()=>({configured:false}),readWorkspace:async()=>state,
    listRuns:async()=>[],onRun:()=>()=>{},onCommand:()=>()=>{},extensions:{list:async()=>({installed:[item],capabilities:{}}),onChanged:(listener:any)=>{w.__directoryChanged=listener;return()=>{}}},
    extensionPage:{onInteraction:()=>()=>{},onInteractionClose:()=>()=>{},context:async()=>{},overlay:()=>{},
      open:async(input:any)=>{w.__surfaceOpens.push(input.slotId);return {pageInstanceId:input.slotId}},
      close:async(input:any)=>{w.__surfaceCloses.push(input.slotId)},onClosed:()=>()=>{},layout:async()=>{},
      workspace:async(input:any)=>{
       if(input.action==='directory'){
        if(w.__directoryMode==='transient')throw Error('WORKSPACE_DIRECTORY_RETRYABLE');
        if(w.__directoryMode==='forbidden')throw Error('FORBIDDEN');
        if(w.__directoryMode==='signed-out')return {scope:'signed-out',projects:[],activity:[],status:'请登录',state:'warning'};
        if(w.__directoryMode==='revoked')return {scope,projects:projects.slice(1),activity:[],status:'Online',state:'ready'};
       }
       w.__lastOpen=input;
       if(input.action==='open'&&w.__hold){
         w.__hold=false;
         await new Promise(resolve=>w.__release=resolve);
       }
       return {scope,projects,canCreate:true,resources:actions,activity:[],status:'Online',state:'ready',opened:projects.find(p=>p.id===input.id)?.hostId};
      }}};
 },actions);
 await page.goto('/');
 await page.getByRole('button',{name:'Remote',exact:true}).first().click();
}

test('opening a project keeps provider actions stable and respects later navigation',async({page})=>{
 await openProvider(page,true);
 const nav=page.locator('.provider-nav');
 const projects=nav.locator('.project-tree-name');
 await projects.first().click();
 await expect(page.getByRole('heading',{name:'Remote A'})).toBeVisible();
 const actions=nav.locator(':scope > ul button').filter({hasText:/示例库|浏览目录|导入文件/});
 await expect(actions).toHaveCount(3);
 const original=await actions.elementHandles();
 await page.evaluate(()=>{(window as any).__hold=true});
 await projects.last().click();
 await page.waitForFunction(()=>(window as any).__release!==undefined);
 expect(await actions.evaluateAll(nodes=>nodes.map(n=>[(n as HTMLButtonElement).disabled,getComputedStyle(n).opacity]))).toEqual([[false,'1'],[false,'1'],[false,'1']]);
 await actions.first().click();
 const create=page.getByRole('dialog',{name:'新建工程'});
 await expect(create).toBeVisible();
 await page.evaluate(()=>(window as any).__release());
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 await expect(create).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('heading',{name:'Remote A'})).toBeVisible();
 await projects.last().click();
 await expect(page.getByRole('heading',{name:'Remote B'})).toBeVisible();
 for(const node of original)expect(await node.evaluate(n=>n.isConnected)).toBe(true);
});

test('late provider response cannot replace a newer project selection',async({page})=>{
 await openProvider(page,true);
 const projects=page.locator('.provider-nav .project-tree-name');
 await page.evaluate(()=>{(window as any).__hold=true});
 await projects.first().click();
 await page.waitForFunction(()=>(window as any).__release!==undefined);
 await projects.last().click();
 const heading=page.getByRole('heading',{name:'Remote B'});
 await expect(heading).toBeVisible();
 await page.evaluate(()=>(window as any).__release());
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 await expect(heading).toBeVisible();
 await expect(projects.last()).toHaveAttribute('aria-current','page');
});

test('provider project tree shares navigation, paging, task controls and local ordering',async({page},info)=>{
 const errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));
 await openProvider(page);
 const click=(name:string)=>page.getByRole('button',{name,exact:true}).first().click();
 const add=page.locator('.provider-nav .provider-caption').getByRole('button',{name:'新建工程'});
 await expect(add).toHaveAttribute('title','新建工程');
 await expect(add).toHaveText('');
 await expect(add.locator('svg')).toBeVisible();
 await add.press('Enter');
 await expect(page.getByRole('dialog',{name:'新建工程'})).toBeVisible();
 await page.keyboard.press('Escape');
 const nav=page.getByRole('region',{name:'我的工程'});
 const names=nav.locator('.project-tree-name');
 await expect(names).toHaveText(['Remote A','Remote B']);
 const rows=nav.locator('.tree-task');
 await expect(rows).toHaveCount(5);
 await click('折叠项目：Remote A');await expect(rows.first()).toBeHidden();
 await click('展开项目：Remote A');await click('展开显示：Remote A');
 await expect(rows).toHaveCount(7);
 await click('收起显示：Remote A');await expect(rows).toHaveCount(5);
 await names.first().click();
 await expect(page.getByRole('heading',{name:'Remote A'})).toBeVisible();
 await expect(names.first()).toHaveAttribute('aria-current','page');
 await names.first().click({button:'right'});
 const dialog=page.getByRole('dialog');
 await expect(dialog.getByText('管理项目',{exact:true})).toBeVisible();
 await expect(dialog.getByText('Project page')).toBeVisible();
 await expect(dialog.getByText('删除项目')).toHaveCount(0);
 await page.keyboard.press('Escape');
 await rows.first().hover();await click('管理任务：Draft 0');
 await expect(dialog.getByLabel('所属项目')).toBeDisabled();
 await expect(dialog.getByLabel('所属项目')).toHaveValue('remote-0');
 await page.keyboard.press('Escape');
 await rows.first().getByText('Draft 0').click();
 await expect(rows.first()).toHaveClass(/selected/);
 await expect(page.getByRole('textbox',{name:'任务内容'})).toHaveValue('Sample 0');
 await names.last().hover();
 const popup=page.getByRole('region',{name:'项目信息'});
 await expect(popup.getByText('Remote project 1')).toBeVisible();
 await expect(popup.getByText('未设置')).toHaveCount(0);
 await popup.getByText('移到最前').click();
 await expect(names).toHaveText(['Remote B','Remote A']);
 await names.first().hover();await click('在项目中新建任务：Remote B');
 await expect.poll(()=>page.evaluate(()=>(window as any).__lastOpen.id)).toBe('p1');
 await expect(page.getByRole('textbox',{name:'任务内容'})).toHaveValue('');
 await click('项目');await expect(page.locator('.project-tree-name')).toHaveText(['Ordinary']);
 await click('Remote');
 await expect(names).toHaveText(['Remote B','Remote A']);
 await page.mouse.move(900,80);
 await page.locator('.provider-nav').screenshot({path:info.outputPath('provider-navigation.png')});
 expect(errors).toEqual([]);
});

for(const denied of ['forbidden','signed-out','revoked'])test('directory refresh preserves the project surface only for transient failures: '+denied,async({page})=>{
 await openProvider(page);
 await page.locator('.provider-nav .project-tree-name').getByText('Remote A').click();
 await page.getByRole('button',{name:'Project page',exact:true}).first().click();
 const surface=page.locator('.provider-page .extension-surface');
 await expect(surface).toBeVisible();
 const get=()=>page.evaluate(()=>{const w=window as any;return {opens:w.__surfaceOpens,closes:w.__surfaceCloses}});
 await expect.poll(async()=>(await get()).opens.length).toBe(1);
 const initial=await get();
 const refresh=(mode:string)=>page.evaluate(mode=>{const w=window as any;w.__directoryMode=mode;w.__directoryChanged()},mode);
 const notice=page.locator('.provider-page').getByRole('status');
 await refresh('transient');await expect(notice).toHaveText('目录同步失败，正在重试');
 await expect(surface).toBeVisible();expect(await get()).toEqual(initial);
 await refresh('ok');await expect(notice).toHaveCount(0);
 await expect(surface).toBeVisible();expect(await get()).toEqual(initial);
 await refresh(denied);await expect(surface).toHaveCount(0);
 await expect.poll(async()=>(await get()).closes.slice(initial.closes.length)).toEqual(initial.opens);
 await refresh('ok');await expect(page.getByRole('button',{name:'Project page',exact:true}).first()).toBeVisible();
 await expect(surface).toHaveCount(0);expect((await get()).opens).toEqual(initial.opens);
});

test('reopening a long provider task keeps its title inside the fade after focus moves',async({page})=>{
 await openProvider(page);
 const button=page.locator('.provider-nav .tree-task > button').filter({hasText:'A long task title'}).first();
 const text=button.locator('.nav-title-text');
 await text.click();
 await expect(button).toHaveAttribute('aria-current','page');
 await page.getByRole('textbox',{name:'任务内容'}).focus();
 await page.mouse.move(850,440);
 await text.evaluate(el=>el.scrollIntoView({inline:'center',block:'nearest'}));
 const metrics=await text.evaluate(el=>{
   const box=el.parentElement!;
   return {offset:box.scrollLeft,delta:el.getBoundingClientRect().left-box.getBoundingClientRect().left,
           width:box.clientWidth,content:el.scrollWidth,visible:el.getBoundingClientRect().width};
 });
 expect(metrics.content).toBeGreaterThan(metrics.width*2);
 expect(metrics.width).toBeGreaterThan(40);
 expect(metrics.visible).toBeLessThanOrEqual(metrics.width+0.5);
 expect(metrics.offset).toBe(0);
 expect(metrics.delta).toBeCloseTo(0);
 await expect(text).toHaveCSS('mask-image',/linear-gradient/);
});
