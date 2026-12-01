import {test,expect,type Page} from '@playwright/test';

for(const width of [1280,390,800])test(`streaming host follows the end without moving readers at ${width}`,async({page})=>{
 await page.setViewportSize({width:width===800?1280:width,height:850});
 await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{
  const qa=(window as any).spaceQA,r=qa.snapshot.requests.find((r:any)=>r.id==='discussion');
  r.participants=[];
  r.host={status:'running',revision:1,model:'Test model',steps:[{id:'response',action:'reply',text:'正在核对项目关系与验收标准。\n\n'.repeat(70)}]};
  qa.emit();
 });
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();
 await page.getByRole('tab',{name:'讨论',exact:true}).click();
 const scroll=page.locator('.qa-scroll'),host=page.getByRole('region',{name:'主持人回复',exact:true});
 await expect(host).toContainText('正在核对项目关系与验收标准。');
 if(width===800){
  await expect(page.locator('.wf-discussion-layout')).toHaveAttribute('data-narrow','false');
  await page.setViewportSize({width,height:850});
  await expect(page.locator('.wf-discussion-layout')).toHaveAttribute('data-narrow','true');
 }
 const distance=()=>scroll.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop);
 await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight;});
 await expect.poll(distance).toBeLessThan(5);
 for(let i=0;i<3;i++){
  await page.evaluate(i=>{const qa=(window as any).spaceQA,h=qa.snapshot.requests.find((r:any)=>r.id==='discussion').host;h.steps[0].text+=`\n\n流式更新 ${i}\n\n`+'新的执行信息。\n\n'.repeat(5);h.revision++;qa.emit();},i);
  await expect(host).toContainText(`流式更新 ${i}`);
  await expect.poll(distance).toBeLessThan(5);
 }
 await scroll.evaluate(el=>{el.scrollTop=500;});
 await expect(page.getByRole('button',{name:'回到最新消息',exact:true})).toBeVisible();
 const before=await scroll.evaluate(el=>el.scrollTop);
 await page.evaluate(()=>{const qa=(window as any).spaceQA,h=qa.snapshot.requests.find((r:any)=>r.id==='discussion').host;h.steps[0].text+='\n\n阅读历史期间的新内容';h.revision++;qa.emit();});
 await expect(host).toContainText('阅读历史期间的新内容');
 expect(await scroll.evaluate(el=>el.scrollTop)).toBeCloseTo(before,0);
 await page.getByRole('button',{name:'回到最新消息',exact:true}).click();
 await expect.poll(distance).toBeLessThan(5);
 await page.evaluate(()=>{const qa=(window as any).spaceQA,h=qa.snapshot.requests.find((r:any)=>r.id==='discussion').host;h.steps[0].text+='\n\n本轮最终结果';h.status='completed';h.revision++;qa.emit();});
 await expect(host).toContainText('本轮最终结果');
 await expect.poll(distance).toBeLessThan(5);
});

test('sending a discussion follow-up moves smoothly from older history',async({page})=>{
 await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{
  const qa=(window as any).spaceQA,r=qa.snapshot.requests.find((r:any)=>r.id==='discussion');
  r.participants=[];r.host={status:'completed',revision:1,steps:[{id:'last',action:'reply',text:'上一轮结论。\n\n'.repeat(100)}]};
  window.desktop!.spaces!.coordinateDiscussion=async()=>new Promise(()=>{});
  qa.emit();
 });
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();
 await page.getByRole('tab',{name:'讨论',exact:true}).click();
 const viewport=page.locator('.qa-scroll'),input=page.getByLabel('这次想推进什么？');
 await expect(page.getByRole('region',{name:'主持人回复',exact:true}).locator('.markdown p')).toHaveCount(100);
 await input.fill('继续讨论');
 const start=await viewport.evaluate(el=>{
  el.scrollTop=el.scrollHeight-el.clientHeight-850;
  const points:number[]=[];(window as any).sendSamples=points;
  const sample=()=>{points.push(el.scrollTop);if(points.length<120)requestAnimationFrame(sample);};
  requestAnimationFrame(sample);return el.scrollTop;
 });
 await input.press('Enter');
 await expect(page.getByLabel('正在发送的消息')).toBeInViewport();
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(3);
 const end=await viewport.evaluate(el=>el.scrollTop);
 const samples:number[]=await page.evaluate(()=>(window as any).sendSamples);
 expect(new Set(samples.filter(y=>y>start+3&&y<end-30)).size,JSON.stringify({start,end,samples})).toBeGreaterThan(2);
});

test('an in-flight multiline follow-up stays in place as the preceding reply grows',async({page})=>{
 await page.setViewportSize({width:800,height:850});
 await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{
  const qa=(window as any).spaceQA,r=qa.snapshot.requests.find((r:any)=>r.id==='discussion');
  r.participants=[];
  r.host={status:'running',revision:1,steps:[{id:'reply',action:'reply',text:'已确认的规则。\n\n'.repeat(80)}]};
  window.desktop!.spaces!.followupDiscussion=async input=>{
   await new Promise<void>(resolve=>document.addEventListener('receive-followup',()=>resolve(),{once:true}));
   r.followups=[{id:input.clientRequestId,text:input.prompt,state:'processing',deliveries:[]}];
   qa.emit();return structuredClone(qa.snapshot);
  };
  qa.emit();
 });
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();
 await page.getByRole('tab',{name:'讨论',exact:true}).click();
 const input=page.getByLabel('这次想推进什么？'),viewport=page.locator('.qa-scroll');
 await input.fill('请补充说明\n举两个例子\n给出预期结果');
 await viewport.evaluate(el=>{el.scrollTop=el.scrollHeight;});
 await input.press('Enter');
 const pending=page.getByLabel('正在发送的消息',{exact:true});
 const bubble=await pending.locator('[data-slot=bubble-content]').elementHandle();
 const samples=await bubble!.evaluate(async el=>{
  const qa=(window as any).spaceQA,r=qa.snapshot.requests.find((r:any)=>r.id==='discussion');
  const y=[el.getBoundingClientRect().top];
  document.dispatchEvent(new Event('receive-followup'));
  for(let i=0;i<18;i++){
   if(i===3||i===8){r.host.steps[0].text+='新增的多行回复。\n\n'.repeat(6);r.host.revision++;qa.emit();}
   await new Promise(requestAnimationFrame);
   y.push(el.getBoundingClientRect().top);
  }
  return y;
 });
 await expect(page.getByLabel('讨论追问',{exact:true})).toContainText('给出预期结果');
 expect(await bubble!.evaluate(el=>el.isConnected)).toBe(true);
 expect(Math.max(...samples.map((y,i)=>y-Math.min(...samples.slice(0,i+1))))).toBeLessThanOrEqual(1);
});

async function followDiscussion(page:Page){
 const viewport=page.locator('.qa-scroll');
 await expect(page.locator('#wf-request-discussion')).toBeVisible();
 // The responsive layout mounts its viewport after the tab becomes active.
 await expect.poll(()=>viewport.evaluate(async el=>{
  el.scrollTop=el.scrollHeight;
  await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);
  return el.scrollHeight-el.clientHeight-el.scrollTop;
 })).toBeLessThan(3);
}

for(const speaker of ['host','expert'] as const)test(`visible ${speaker} answer stays in place as it grows in a narrow discussion`,async({page})=>{
 await page.setViewportSize({width:800,height:840});
 await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(speaker=>{
  const qa=(window as any).spaceQA,r=qa.snapshot.requests.find((r:any)=>r.id==='discussion');
  r.prompt='此前已经确认的工单规则。\n'.repeat(75);
  r.participants=speaker==='expert'?[{employeeId:'writer',status:'running',output:''}]:[];
  r.host=speaker==='host'?{status:'running',revision:1,steps:[]}:undefined;
  qa.emit();
 },speaker);
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();
 await page.getByRole('tab',{name:'讨论',exact:true}).click();
 await followDiscussion(page);
 const append=async(count:number)=>page.evaluate(({speaker,count})=>{
  const qa=(window as any).spaceQA,r=qa.snapshot.requests.find((r:any)=>r.id==='discussion');
  const text=Array.from({length:count},(_,i)=>'验收记录第 '+i+' 段。').join('\n\n');
  if(speaker==='host'){r.host.steps=[{id:'answer',action:'reply',text}];r.host.revision++;}
  else r.participants[0].output=text;
  qa.emit();
 },{speaker,count});
 await append(4);
 const first=page.locator('#wf-request-discussion [data-discussion-answer] p').first();
 await expect(first).toBeInViewport();
 await expect.poll(async()=>first.evaluate(p=>p.getBoundingClientRect().bottom<=document.querySelector('.wf-discussion-footer')!.getBoundingClientRect().top)).toBe(true);
 await page.waitForTimeout(320);
 const top=await first.evaluate(p=>p.getBoundingClientRect().top);
 await append(65);
 await expect(page.getByText('验收记录第 64 段。')).toBeAttached();
 await page.waitForTimeout(350);
 expect(Math.abs(await first.evaluate(p=>p.getBoundingClientRect().top)-top)).toBeLessThan(2);
});

test('folding earlier host steps preserves the paragraph being read in a long answer',async({page})=>{
 await page.setViewportSize({width:800,height:840});
 await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{
  const qa=(window as any).spaceQA,r=qa.snapshot.requests.find((r:any)=>r.id==='discussion');
  r.participants=[];r.host={status:'running',revision:1,steps:[{id:'progress',action:'delegate',text:'协调记录。\n\n'.repeat(28)},
   {id:'final',action:'reply',text:Array.from({length:80},(_,i)=>'正在阅读第 '+i+' 段。').join('\n\n')}]};qa.emit();
 });
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();await page.getByRole('tab',{name:'讨论',exact:true}).click();
 const p=page.getByText('正在阅读第 34 段。',{exact:true});
 await p.evaluate(el=>el.scrollIntoView({block:'center'}));await p.hover();await page.mouse.wheel(0,-75);
 await page.waitForTimeout(180);
 const top=await p.evaluate(el=>el.getBoundingClientRect().top);
 await page.evaluate(()=>{const qa=(window as any).spaceQA,h=qa.snapshot.requests.find((r:any)=>r.id==='discussion').host;h.status='completed';h.revision++;qa.emit();});
 await expect(page.getByRole('button',{name:/查看协调过程/})).toBeVisible();
 await page.waitForTimeout(200);
 expect(Math.abs(await p.evaluate(el=>el.getBoundingClientRect().top)-top)).toBeLessThan(2);
});

for(const reduced of [false,true])test(`a complete discussion reply outside the reading area aligns once (reduce motion: ${reduced})`,async({page})=>{
 await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
 await page.setViewportSize({width:800,height:840});await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{
  const qa=(window as any).spaceQA,r=qa.snapshot.requests.find((r:any)=>r.id==='discussion');
  r.prompt='之前的问题。\n'.repeat(80);r.participants=[];r.host={status:'running',revision:1,steps:[]};qa.emit();
 });
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();await page.getByRole('tab',{name:'讨论',exact:true}).click();
 await followDiscussion(page);
 const result=await page.evaluate(async()=>{
  const qa=(window as any).spaceQA,h=qa.snapshot.requests.find((r:any)=>r.id==='discussion').host;
  h.steps=[{id:'prior',action:'delegate',text:'上一阶段的进展。\n\n'.repeat(45)},{id:'answer',action:'reply',text:'最终结论。\n\n'.repeat(60)}];h.revision++;qa.emit();
  const samples:number[]=[];const start=performance.now();
  while(performance.now()-start<550){
   await new Promise(requestAnimationFrame);
   const p=document.querySelector('[data-discussion-answer="answer"] p');
   if(p)samples.push(p.getBoundingClientRect().top);
  }
  return {samples,footer:document.querySelector('.wf-discussion-footer')!.getBoundingClientRect().top};
 });
 expect(result.samples.at(-1)!).toBeLessThan(result.footer-48);
 expect(result.samples.at(-1)!).toBeGreaterThan(0);
 const distinct=new Set(result.samples.map(Math.round));
 if(reduced)expect(distinct.size).toBe(1);
 else expect(distinct.size).toBeGreaterThan(3);
});
