import {test,expect,type Page} from '@playwright/test';
async function setup(page:Page,existing=false,longHistory=false,interrupted=false){
 await page.addInitScript(({existing,longHistory,interrupted})=>{
  const w=window as any,provider={id:'p',name:'Fixture',configured:true,model:'fixture',models:['fixture'],baseUrl:'http://localhost/v1'};
  const run={id:'run',title:'已有任务',providerId:'p',model:'fixture',baseUrl:provider.baseUrl,status:interrupted?'interrupted':'completed',error:interrupted?'已停止，请核实结果后继续。':'',createdAt:new Date().toISOString(),messages:[{id:'u',role:'user',text:'之前的问题'},{id:'a',role:'assistant',phase:'final_answer',text:'之前的回复'}],tools:[],approvals:[],questions:[]};
  if(longHistory)run.messages=Array.from({length:12},(_,i)=>[{id:'u'+i,role:'user',text:'历史问题 '+i},{id:'a'+i,role:'assistant',phase:'final_answer',text:('历史回答 '+i+'\n\n').repeat(12)}]).flat();
  let listener:any;w.__calls=0;
  w.desktop={getProvider:async()=>provider,listProviders:async()=>({defaultId:'p',providers:[provider]}),getDevice:async()=>({name:'Test',memoryGB:32}),readWorkspace:async()=>({layoutMode:'classic',projects:[],tasks:[],theme:'light'}),saveWorkspace:async()=>{},listRuns:async()=>existing?[run]:[],onRun:(fn:any)=>{listener=fn;return()=>{};},onCommand:()=>()=>{},skills:{list:async()=>[]},extensions:{list:async()=>({capabilities:{},installed:[]})},
   startRun:(input:any)=>{w.__calls++;w.__input=input;return new Promise((resolve,reject)=>{w.__reject=()=>reject(Error('测试发送失败'));w.__accept=(detailDelay=0)=>{const next={...run,status:'running',error:'',messages:[...(existing?run.messages:[]),{id:'new',role:'user',text:input.prompt}]};if(detailDelay)setTimeout(()=>listener(next),detailDelay);else listener(next);resolve(next);};});},stopRun:async()=>{}
  };
 },{existing,longHistory,interrupted});await page.goto('/');if(existing){await page.getByRole('navigation',{name:'分组导航'}).getByRole('button',{name:'任务',exact:true}).click();await page.locator('.tree-task > button:first-child').filter({hasText:'已有任务'}).click();}
}
test('new task immediately shows a bubble, clears the draft and animates without duplicate sends',async({page})=>{
 await setup(page);const input=page.getByRole('textbox',{name:'任务内容',exact:true});await input.fill('帮我整理方案');const color=await page.getByRole('button',{name:'发送任务',exact:true}).evaluate(e=>({background:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color}));await input.press('Enter');
 await expect(input).toHaveValue('');await expect(page.getByLabel('正在发送的消息')).toContainText('帮我整理方案');const button=page.getByRole('button',{name:'正在发送…',exact:true});await expect(button).toBeDisabled();await expect(button.locator('[data-slot=spinner]')).toBeVisible();
 await expect.poll(()=>button.evaluate(e=>({background:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color}))).toEqual(color);await expect(button).toHaveCSS('opacity','0.5');expect(await page.evaluate(()=>(window as any).__calls)).toBe(1);await page.screenshot({path:'test-results/new-task-sending.png'});
 await page.evaluate(()=>(window as any).__accept());await expect(page.getByLabel('正在发送的消息')).toHaveCount(0);await expect(page.getByLabel('你的消息',{exact:true})).toHaveCount(1);await expect(page.getByRole('button',{name:'停止',exact:true})).toBeVisible();
});
test('failed initial send restores the draft and enables retry',async({page})=>{
 await setup(page);const input=page.getByRole('textbox',{name:'任务内容',exact:true});await input.fill('保留这段输入');await page.getByRole('button',{name:'发送任务',exact:true}).click();await expect(input).toHaveValue('');await page.evaluate(()=>(window as any).__reject());await expect(input).toHaveValue('保留这段输入');await expect(page.getByLabel('正在发送的消息')).toHaveCount(0);await expect(page.getByRole('button',{name:'发送任务',exact:true})).toBeEnabled();
});
test('follow-up clears immediately and failure preserves both submitted and newly typed drafts',async({page})=>{
 await setup(page,true);const input=page.locator('.followup textarea');await input.fill('继续分析');await input.press('Enter');await expect(input).toHaveValue('');await expect(page.getByLabel('正在发送的消息')).toContainText('继续分析');await expect(page.getByRole('button',{name:'正在发送…',exact:true})).toBeDisabled();
 await input.fill('再补充一点');await page.evaluate(()=>(window as any).__reject());await expect(input).toHaveValue('继续分析\n\n再补充一点');await expect(page.getByLabel('正在发送的消息')).toHaveCount(0);
});
test('acknowledged follow-up replaces the placeholder once and retains the next draft',async({page})=>{
 await setup(page,true);await page.emulateMedia({reducedMotion:'reduce'});await page.evaluate(()=>document.documentElement.dataset.theme='dark');const input=page.locator('.followup textarea');await input.fill('继续分析');await input.press('Enter');await expect(page.getByLabel('正在发送的消息')).toBeVisible();await input.fill('下一条草稿');await page.screenshot({path:'test-results/followup-sending-dark.png',animations:'disabled'});await page.evaluate(()=>(window as any).__accept());await expect(page.getByLabel('正在发送的消息')).toHaveCount(0);await expect(page.getByLabel('你的消息',{exact:true})).toHaveCount(2);await expect(input).toHaveValue('下一条草稿');
});

for(const interrupted of [false,true])test(`long conversation stays at the latest message during send and acknowledgement (interrupted=${interrupted})`,async({page})=>{
 await setup(page,true,true,interrupted);
 const viewport=page.locator('.conversation-scroll:visible');
 const input=page.getByRole('textbox',{name:'继续对话'});
 await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(1000);
 await input.fill('最新的问题');await input.press('Enter');
 await expect(page.getByLabel('正在发送的消息')).toBeVisible();
 await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(1000);
 await page.evaluate(()=>(window as any).__accept());
 await expect(page.getByLabel('正在发送的消息')).toHaveCount(0);
 await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(1000);
 await expect(page.locator('[data-turn-id="new"]')).toBeInViewport();
});

test('sending from older history and restoring a failed draft does not jump back to the first turn',async({page})=>{
 await setup(page,true,true);
 const viewport=page.locator('.conversation-scroll:visible');
 await viewport.hover();await page.mouse.wheel(0,-800);
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeGreaterThan(200);
 const input=page.getByRole('textbox',{name:'继续对话'});await input.fill('从历史继续');await input.press('Enter');
 await expect(page.getByLabel('正在发送的消息')).toBeInViewport();
 await page.evaluate(()=>(window as any).__reject());await expect(input).toHaveValue('从历史继续');
 await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(1000);
});

for(const reduced of [false,true])test(`send scrolls continuously through acknowledgement (reduced motion=${reduced})`,async({page})=>{
 await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
 await setup(page,true,true);
 const viewport=page.locator('.conversation-scroll:visible'),input=page.getByRole('textbox',{name:'继续对话'});
 await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(1000);
 await viewport.hover();await page.mouse.wheel(0,-800);
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeGreaterThan(650);
 await input.fill('检查发送动效');
 const initial=await viewport.evaluate(el=>{
  const state=window as typeof window & {sendPositions:number[]};state.sendPositions=[];
  const frame=()=>{state.sendPositions.push(el.scrollTop);if(state.sendPositions.length<100)requestAnimationFrame(frame);};
  requestAnimationFrame(frame);return el.scrollTop;
 });
 await input.press('Enter');
 await page.waitForFunction(()=>!!(window as any).__accept);
 await page.evaluate(()=>(window as any).__accept());
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(3);
 const end=await viewport.evaluate(el=>el.scrollTop);
 const positions:number[]=await page.evaluate(()=>(window as any).sendPositions);
 const intermediate=new Set(positions.filter(y=>y>initial+3&&y<end-180));
 if(reduced)expect(intermediate.size).toBe(0);else expect(intermediate.size).toBeGreaterThan(2);
});

test('manual scrolling during send takes precedence over the acknowledgement',async({page})=>{
 await setup(page,true,true);
 const viewport=page.locator('.conversation-scroll:visible'),input=page.getByRole('textbox',{name:'继续对话'});
 await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(1000);
 await viewport.hover();await page.mouse.wheel(0,-1100);
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeGreaterThan(800);
 await input.fill('查看上一轮');await input.press('Enter');
 await viewport.hover();await page.mouse.wheel(0,-350);
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeGreaterThan(200);
 await page.evaluate(()=>(window as any).__accept());
 await expect(page.getByLabel('正在发送的消息')).toHaveCount(0);
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeGreaterThan(200);
});

for(const mode of ['new','short','bottom'] as const)test(`Enter moves the bubble continuously through a receipt in a ${mode} chat`,async({page})=>{
 await setup(page,mode!=='new',mode==='bottom');
 const input=page.getByRole('textbox',{name:mode==='new'?'任务内容':'继续对话',exact:true});
 const text='验证气泡连续上移';
 await input.fill(text);
 if(mode==='bottom')await expect.poll(()=>page.locator('.conversation-scroll:visible').evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(3);
 await page.evaluate(text=>{
  const frames:(number|null)[]=[];
  (window as any).bubbleFrames=frames;
  function sample(){
   const bubble=Array.from(document.querySelectorAll('[data-slot=bubble-content]')).find(el=>el.textContent===text&&el.getClientRects().length);
   frames.push(bubble?Math.round(bubble.getBoundingClientRect().top):null);
   if(frames.length<120)requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
 },text);
 await input.press('Enter');
 await page.waitForFunction(()=>(window as any).bubbleFrames.filter((y:unknown)=>y!==null).length>=2);
 await page.evaluate(()=>(window as any).__accept(80));
 await expect(page.locator('[data-turn-id="new"]')).toBeVisible();
 await page.waitForFunction(()=>document.getAnimations().every(animation=>!(animation.effect as KeyframeEffect)?.target?.matches('[data-slot=message-content]')));
 const samples:(number|null)[]=await page.evaluate(()=>(window as any).bubbleFrames);
 const visible=samples.slice(samples.findIndex(y=>y!==null));
 expect(visible).not.toContain(null);
 const positions=visible as number[];
 expect(new Set(positions).size).toBeGreaterThan(2);
 expect(positions[0]-positions.at(-1)!).toBeGreaterThan(15);
 expect(positions.every((y,i)=>i===0||y<=positions[i-1]+2)).toBe(true);
});
