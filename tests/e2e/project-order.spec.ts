import {expect,test} from '@playwright/test';

test('create, drag and move projects while preserving task groups and saved positions',async({page})=>{
 await page.addInitScript(()=>{
  if(localStorage.getItem('atelier.workspace.v1'))return;
  const createdAt='2026-01-01';
  localStorage.setItem('atelier.workspace.v1',JSON.stringify({
   theme:'light',language:'zh-CN',layoutMode:'classic',
   projects:['Alpha','Beta'].map(id=>({id,name:id,path:'/tmp/'+id,createdAt})),
   tasks:[{id:'task',title:'Beta draft',prompt:'',projectId:'Beta',status:'draft',modelId:'',createdAt}]
  }));
 });
 await page.goto('/');
 const titles=page.locator('.project-tree-title');
 await expect(titles).toHaveText(['Alpha','Beta']);
 await page.getByRole('button',{name:'新建项目',exact:true}).first().click();
 await page.getByLabel('项目名称',{exact:true}).fill('Gamma');
 await page.getByLabel('工作目录',{exact:true}).fill('/tmp/Gamma');
 await page.getByRole('button',{name:'保存项目',exact:true}).click();
 await expect(titles).toHaveText(['Gamma','Alpha','Beta']);
 const project=(name:string)=>page.locator('.project-tree').filter({has:titles.filter({hasText:name})});
 const toggle=project('Beta').locator('.tree-toggle');
 const draft=project('Beta').getByText('Beta draft');
 await toggle.click();
 await expect(draft).toBeHidden();
 await toggle.click();
 await expect(draft).toBeVisible();
 await toggle.hover();
 await page.mouse.down();
 const box=(await toggle.boundingBox())!;
 await page.mouse.move(box.x+box.width+16,box.y+box.height/2,{steps:8});
 await expect(draft).toBeHidden();
 await page.mouse.move(900,100);
 await page.mouse.up();
 await expect(draft).toBeVisible();
 await expect(titles).toHaveText(['Gamma','Alpha','Beta']);
 const reveal=project('Beta').locator('.project-drag-reveal');
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect(reveal).toHaveCSS('transition-duration','0s');
 await page.emulateMedia({reducedMotion:'no-preference'});
 // Sample the actual layout during release, including the following project's position.
 const verifyDrop=async(source:string,target:string,side:'before'|'after',order:string[])=>{
  const group=project(source);
  const panelLocator=group.locator('.project-drag-reveal');
  await panelLocator.evaluate(panel=>{
   panel.removeAttribute('data-test-samples');
   panel.addEventListener('transitionstart',()=>{
    const rows=Array.from(document.querySelectorAll('.project-tree'));
    const next=rows[rows.indexOf(panel.closest('.project-tree')!)+1];
    const samples:{height:number;nextTop:number}[]=[];
    function sample(){
     samples.push({height:panel.clientHeight,nextTop:next.getBoundingClientRect().top});
     if(panel.getAnimations().length)requestAnimationFrame(sample);
     else panel.setAttribute('data-test-samples',JSON.stringify(samples));
    }
    sample();
   },{once:true});
  });
  await group.locator('.tree-toggle').hover();
  await page.mouse.down();
  const grip=(await group.locator('.tree-toggle').boundingBox())!;
  await page.mouse.move(grip.x+grip.width+12,grip.y+grip.height/2,{steps:6});
  const row=project(target).locator('.project-tree-row');
  const bounds=(await row.boundingBox())!;
  await page.mouse.move(bounds.x+30,bounds.y+(side==='before'?3:bounds.height-3),{steps:5});
  await page.mouse.move(bounds.x+31,bounds.y+(side==='before'?3:bounds.height-3));
  const marker=page.locator('.project-tree[data-drop-side]');
  await expect(marker).toHaveCount(1);
  await expect(marker).toHaveCSS('transform',/matrix\(1, 0, 0, 1, 0, (5|-5)\)/);
  await page.mouse.up();
  await expect(titles).toHaveText(order);
  await expect(panelLocator).toHaveAttribute('data-test-samples',/.+/);
  const samples:{height:number;nextTop:number}[]=JSON.parse((await panelLocator.getAttribute('data-test-samples'))!);
  expect(new Set(samples.map(sample=>sample.height)).size).toBeGreaterThan(2);
  expect(samples.at(-1)!.nextTop).toBeGreaterThan(samples[0].nextTop);
 };
 await verifyDrop('Beta','Gamma','before',['Beta','Gamma','Alpha']);
 await verifyDrop('Beta','Gamma','after',['Gamma','Beta','Alpha']);
 await verifyDrop('Beta','Gamma','before',['Beta','Gamma','Alpha']);
 await project('Alpha').getByRole('button',{name:'管理项目：Alpha'}).click();
 const dialog=page.getByRole('dialog');
 await expect(dialog.getByRole('group',{name:'项目顺序'})).toHaveCount(0);
 await dialog.getByRole('button',{name:'更多操作'}).click();
 await page.getByRole('menuitem',{name:'删除项目'}).click();
 await dialog.getByRole('button',{name:'取消删除'}).click();
 await dialog.getByRole('button',{name:'取消',exact:true}).click();
 const card=page.getByRole('region',{name:'项目信息',exact:true});
 const hoverProject=async(name:string)=>{
  await project(name).locator('.project-tree-name').hover();
  await expect(card.locator('strong')).toHaveText(name);
 };
 await hoverProject('Alpha');
 await expect(card.getByRole('button',{name:'下移'})).toBeDisabled();
 await card.getByRole('button',{name:'移到最前'}).click();
 await expect(titles).toHaveText(['Alpha','Beta','Gamma']);
 await hoverProject('Alpha');
 await expect(card.getByRole('button',{name:'上移'})).toBeDisabled();
 await card.getByRole('button',{name:'下移'}).click();
 await expect(titles).toHaveText(['Beta','Alpha','Gamma']);
 await hoverProject('Alpha');
 await card.getByRole('button',{name:'上移'}).click();
 await page.reload();
 await expect(titles).toHaveText(['Alpha','Beta','Gamma']);
});
