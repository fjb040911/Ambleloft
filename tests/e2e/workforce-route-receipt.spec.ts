import {expect,test} from '@playwright/test';

test('supply the missing route from delivery review without rerunning the node',async({page})=>{
 await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{
  const qa=(window as any).spaceQA,plan=qa.snapshot.plans[0],node=plan.packages[0];
  node.status='failed';node.definition.branches=[{label:'sdk',targetId:'bundle'}];
  Object.assign(node.attempts[0],{requiresRouteReceipt:true,routeError:'等待补交'});
  window.desktop!.spaces!.reviewPlan=async input=>{qa.calls.push({action:'review',input});node.status='review';delete node.attempts[0].routeError;qa.emit();return plan;};
  qa.emit();
 });
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();
 await page.getByRole('tab',{name:'任务',exact:true}).click();
 await page.locator('.wf-graph-node[data-package-id="copy"]').click();
 const send=page.getByRole('button',{name:'补交回执并进入验收'});
 await expect(send).toBeDisabled();
 await page.getByRole('checkbox',{name:'sdk',exact:true}).check();await send.click();
 await expect(send).toHaveCount(0);
 const actions=await page.evaluate(()=>(window as any).spaceQA.calls.filter((c:any)=>['review','control','start'].includes(c.action)));
 expect(actions).toMatchObject([{action:'review',input:{action:'supply-route',attemptId:'attempt1',resultHash:'result-hash',route:['sdk']}}]);
});
