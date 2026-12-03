import {test,expect} from '@playwright/test';
test('one center owns installed tools, settings and local installation',async({page})=>{
 await page.addInitScript(()=>{
  const extensions=[{manifest:{id:'demo',name:'示例扩展',description:'整理资料',version:'1',contributes:{}},enabled:true},{manifest:{id:'off',name:'停用扩展',description:'其他工具',version:'1',contributes:{}},enabled:false}];
  const skills=[{id:'skill',name:'写作技能',description:'整理文字',enabled:true,version:1,updatedAt:new Date().toISOString()}];
  (window as any).desktop={readWorkspace:async()=>({tasks:[],projects:[],theme:'light'}),getDevice:async()=>({mode:'desktop'}),getProvider:async()=>({configured:false}),listRuns:async()=>[],onRun:()=>()=>{},onCommand:()=>()=>{},extensions:{install:async()=>null,list:async()=>({installed:extensions,capabilities:{}}),enable:async({id,enabled}:any)=>{extensions.find(x=>x.manifest.id===id)!.enabled=enabled;}},skills:{list:async()=>skills,import:async(options:any)=>{if(!options)return {duplicate:skills[0],token:'selected-folder'};(window as any).__importOptions=options;return {skill:skills[0]};}}};
 });
 await page.goto('/');
 await page.getByRole('button',{name:'设置',exact:true}).click();
 const settings=page.getByRole('navigation',{name:'设置导航'});
 await expect(settings.getByRole('button',{name:'技能',exact:true})).toHaveCount(0);
 await expect(settings.getByRole('button',{name:'扩展',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'返回应用'}).click();
 await page.locator('.activity-rail').getByRole('button',{name:'扩展',exact:true}).click();await page.getByRole('button',{name:'技能与扩展',exact:true}).click();
 const center=page.locator('.skill-extension-center');await expect(center).toBeVisible();
 await expect(center.getByRole('tab')).toHaveText(['已安装 3','发现','我的创作']);
 await expect(center.getByRole('tab',{name:'已安装 3'})).toHaveAttribute('aria-selected','true');
 await expect(page.locator('.extension-nav-row')).toHaveCount(0);
 await center.getByRole('searchbox').fill('整理资料');await expect(center.locator('.store-installed-row')).toHaveCount(1);
 await center.getByRole('button',{name:'管理 示例扩展',exact:true}).click();
 await expect(page.locator('.extension-list-card')).toHaveCount(0);
 await page.getByRole('button',{name:'停用',exact:true}).click();
 await page.getByRole('button',{name:'返回已安装'}).click();
 await expect(center.locator('[data-tool-id="extension:demo"]').getByRole('button',{name:'设置与权限'})).toBeFocused();
 await expect(center.getByRole('searchbox')).toHaveValue('整理资料');await expect(center.locator('.store-installed-row')).toHaveCount(1);
 await expect(center.locator('.store-installed-row')).toContainText('已停用');
 await center.getByRole('searchbox').fill('');await center.getByRole('button',{name:'从本地安装',exact:true}).click();
 const menu=page.getByRole('menu',{name:'从本地安装'});
 await expect(menu.getByRole('menuitem')).toHaveCount(3);
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await menu.screenshot({path:'test-results/local-install-menu.png',animations:'disabled'});
 await page.setViewportSize({width:480,height:720});
 await page.evaluate(()=>document.documentElement.dataset.theme='dark');
 await expect.poll(()=>menu.evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(480);
 expect((await menu.boundingBox())!.x).toBeGreaterThanOrEqual(0);
 await menu.screenshot({path:'test-results/local-install-menu-dark.png',animations:'disabled'});
 await page.keyboard.press('Escape');
 await expect(center.getByRole('button',{name:'从本地安装',exact:true})).toBeFocused();
 await page.setViewportSize({width:1240,height:840});
 await page.evaluate(()=>document.documentElement.dataset.theme='light');
 await center.getByRole('button',{name:'从本地安装',exact:true}).click();
 await menu.getByRole('menuitem',{name:/技能文件夹/}).click();
 await page.getByRole('button',{name:'另存为新技能'}).click();
 expect(await page.evaluate(()=>(window as any).__importOptions)).toEqual({asNew:true,token:'selected-folder'});
 await center.getByRole('tab',{name:'发现',exact:true}).click();await expect(center.getByRole('heading',{name:'让现有软件，拥有新的交互入口。',exact:true})).toBeVisible();await expect(center.locator('.store-feature')).toBeVisible();await expect(center.getByRole('button',{name:'描述你想做的事',exact:true})).toHaveCount(1);await expect(center.getByRole('button',{name:'创建技能 / 扩展',exact:true})).toHaveCount(0);await page.screenshot({path:'test-results/discover-feature-restored.png'});
 await center.getByRole('tab',{name:'我的创作',exact:true}).click();await expect(center.getByRole('button',{name:'创建技能 / 扩展',exact:true})).toHaveCount(1);
 await center.getByRole('tab',{name:'已安装 3'}).click();await page.screenshot({path:'test-results/unified-center-desktop.png'});
 await page.setViewportSize({width:720,height:900});await page.evaluate(()=>document.documentElement.dataset.theme='dark');await expect.poll(()=>center.getByRole('button',{name:'全部类型',exact:true}).evaluate(el=>{const rgb=getComputedStyle(el).color.match(/\d+/g)!.slice(0,3).map(Number);return Math.min(...rgb);})).toBeGreaterThan(180);expect(await center.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);await page.screenshot({path:'test-results/unified-center-narrow.png'});
});

test('connection cards show their source and offer details, installation and management',async({page})=>{
 await page.addInitScript(()=>{
  const label=(text:string)=>({zh:text,en:text});
  const items=['资料库','文档助手'].map((name,i)=>({
   id:'listing-'+i,entityName:'connector-'+i,kind:'connector',publisher:'示例团队',title:label(name),
   summary:label('连接本机应用'),description:label('查看资料'),runtime:label('本机'),setup:label('启动应用'),
   trialPrompt:label('读取资料'),release:{status:'published',version:'1.0'},
  }));
  (window as any).desktop={
   readWorkspace:async()=>({tasks:[],projects:[],theme:'light'}),getDevice:async()=>({mode:'desktop'}),
   getProvider:async()=>({configured:false}),listRuns:async()=>[],onRun:()=>()=>{},onCommand:()=>()=>{},
   extensions:{list:async()=>({capabilities:{},installed:[{manifest:{id:'connector-0',name:'资料库',description:'查看资料',version:'1.0',contributes:{}},enabled:true}]})},
   store:{
    onOpen:()=>()=>{},pendingOpen:async()=>null,onChanged:()=>()=>{},catalog:async()=>({source:{id:'example',title:'示例市场'},items,stale:false,busy:[],
     installed:[{kind:'connector',entityId:'connector-0',sourceId:'example',origin:{publisher:'示例团队'}}]}),
    install:async(input:unknown)=>{(window as any).__install=input;return {cancelled:true};},
   },
  };
 });
 await page.goto('/');
 await page.getByRole('button',{name:'设置',exact:true}).click();
 await page.getByRole('navigation',{name:'设置导航'}).getByRole('button',{name:'连接',exact:true}).click();
 const catalog=page.locator('.connector-catalog');
 const cards=catalog.locator('[data-slot="card"]');
 const fresh=cards.filter({hasText:'文档助手'});
 await expect(cards).toHaveCount(2);
 await expect(fresh.locator('[data-slot="card-footer"]')).toContainText('示例团队');
 const details=fresh.getByRole('button',{name:'查看详情：文档助手'});
 await details.click();
 await expect(page.getByRole('dialog')).toContainText('读取资料');
 await page.keyboard.press('Escape');
 await expect(details).toBeFocused();
 await fresh.getByRole('button',{name:'安装',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__install)).toMatchObject({listingId:'listing-1',sourceId:'example'});
 const grid=catalog.locator('.store-grid:visible');
 const columns=()=>grid.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
 await expect.poll(columns).toBe(2);
 await grid.screenshot({animations:'disabled',path:test.info().outputPath('market.png')});
 await catalog.evaluate(el=>{el.style.maxWidth='500px';});
 await expect.poll(columns).toBe(1);
 await catalog.getByRole('tab',{name:'已安装'}).click();
 await expect(cards).toHaveCount(1);
 await expect(cards).toContainText('已启用');
 await page.evaluate(()=>document.documentElement.dataset.theme='dark');
 await grid.screenshot({animations:'disabled',path:test.info().outputPath('installed-dark.png')});
 await expect(cards.locator('[data-slot="card-footer"]')).toContainText('示例团队');
 await cards.getByRole('button',{name:'管理',exact:true}).click();
 await page.getByRole('button',{name:'返回连接列表'}).click();
 await expect(catalog.getByRole('tab',{name:'已安装'})).toHaveAttribute('aria-selected','true');
});
