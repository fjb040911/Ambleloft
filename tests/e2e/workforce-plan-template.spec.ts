import {expect,test} from '@playwright/test';

test('save a completed version as a template and reopen its independent editable draft',async({page})=>{
 await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{
  const qa=(window as any).spaceQA,plan=qa.snapshot.plans[0],api=window.desktop!.spaces!;
  plan.status='completed';
  for(const node of plan.packages){node.status='accepted';node.stale=false;node.acceptance={accepted:true,source:'user-review'};}
  api.savePlanTemplate=async({revision})=>{plan.templates=[{revision,name:plan.name}];qa.emit();};
  api.planTemplateDraft=async()=>({name:plan.name,goal:'',packages:[{...plan.packages[0].definition,projectId:null,documentRefs:[],dependencies:[]}]});
  qa.emit();
 });
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();
 await page.getByRole('tab',{name:'任务',exact:true}).click();
 await page.getByRole('button',{name:/的计划操作/}).click();
 await page.getByRole('menuitem',{name:'保存为计划模板'}).click();
 const open=async()=>{
  await page.getByRole('button',{name:'从模板制定计划'}).click();
  await page.getByRole('menuitem',{name:/v\d+/}).click();
 };
 await open();
 const dialog=page.getByRole('dialog');
 await expect(dialog.getByRole('button',{name:'继续分配工作'})).toBeDisabled();
 await dialog.locator('textarea').first().fill('为下一次发版校验 SDK');
 await dialog.getByRole('button',{name:'保留草稿并关闭'}).click();
 await open();
 await expect(dialog.locator('textarea').first()).toHaveValue('为下一次发版校验 SDK');
 await expect(dialog.getByRole('button',{name:'继续分配工作'})).toBeEnabled();
 expect(await page.evaluate(()=>(window as any).spaceQA.calls.filter((c:any)=>['control','start','savePlan'].includes(c.action)))).toEqual([]);
});
