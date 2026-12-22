import {test,expect,type Page} from '@playwright/test';
async function setup(page:Page,existing=false,longHistory:boolean|number=false,interrupted=false,longLastAnswer=false){
 await page.addInitScript(({existing,longHistory,interrupted,longLastAnswer})=>{
  const w=window as any,provider={id:'p',name:'Fixture',configured:true,model:'fixture',models:['fixture'],baseUrl:'http://localhost/v1'};
  const run={id:'run',title:'已有任务',providerId:'p',model:'fixture',baseUrl:provider.baseUrl,status:interrupted?'interrupted':'completed',error:interrupted?'已停止，请核实结果后继续。':'',createdAt:new Date().toISOString(),messages:[{id:'u',role:'user',text:'之前的问题'},{id:'a',role:'assistant',phase:'final_answer',text:'之前的回复'}],tools:[],approvals:[],questions:[]};
  if(longHistory)run.messages=Array.from({length:typeof longHistory==='number'?longHistory:12},(_,i)=>[{id:'u'+i,role:'user',text:'历史问题 '+i},{id:'a'+i,role:'assistant',phase:'final_answer',text:('历史回答 '+i+'\n\n').repeat(12)}]).flat();
  if(longLastAnswer)run.messages.at(-1)!.text='很长的上一轮回答。\n\n'.repeat(180);
  let listener:any;w.__calls=0;
  w.desktop={getProvider:async()=>provider,listProviders:async()=>({defaultId:'p',providers:[provider]}),getDevice:async()=>({name:'Test',memoryGB:32}),readWorkspace:async()=>({layoutMode:'classic',projects:[],tasks:[],theme:'light'}),saveWorkspace:async()=>{},listRuns:async()=>existing?[run]:[],onRun:(fn:any)=>{listener=fn;return()=>{};},onCommand:()=>()=>{},skills:{list:async()=>[]},extensions:{list:async()=>({capabilities:{},installed:[]})},
   startRun:(input:any)=>{w.__calls++;w.__input=input;return new Promise((resolve,reject)=>{w.__reject=()=>reject(Error('测试发送失败'));w.__accept=(detailDelay=0,rollPage=false)=>{
     const messages=[...(existing?run.messages:[]),{id:'new',role:'user',text:input.prompt}];
     // The desktop host opens a new history generation with the latest 30 turns.
     const page=rollPage?messages.slice(-(29*2+1)):messages;
     const next={...run,status:'running',error:'',messages:page,...(rollPage?{
       historyGeneration:'next',historyBefore:page[0].id,turnOffset:(messages.length-page.length)/2,
     }:{})};
     if(detailDelay)setTimeout(()=>listener(next),detailDelay);else listener(next);
     w.__reply=(text:string)=>listener({...next,messages:[...next.messages,{id:"reply",role:"assistant",phase:"final_answer",text}]});
     w.__executor=(text?:string,phase?:string,done=false)=>listener({...next,status:done?'completed':'running',messages:[
       ...next.messages,{id:'conversation:new',role:'assistant',agentRole:'conversation',phase:'commentary',text:'正在核对记录。'},
       ...(text!==undefined?[{id:'worker',role:'assistant',phase,status:phase?'completed':'running',text}]:[]),
     ]});
     resolve(next);};});},stopRun:async()=>{}
  };
 },{existing,longHistory,interrupted,longLastAnswer});await page.goto('/');if(existing){await page.getByRole('navigation',{name:'分组导航'}).getByRole('button',{name:'任务',exact:true}).click();await page.locator('.tree-task > button:first-child').filter({hasText:'已有任务'}).click();}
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

test('the send icon stays busy until the acknowledged follow-up is visible',async({page})=>{
 await setup(page,true);
 const input=page.getByRole('textbox',{name:'继续对话'});
 const busyButton=page.getByRole('button',{name:'正在发送…',exact:true});
 await input.fill('检查回执交接');await input.press('Enter');
 await expect(busyButton).toBeVisible();
 const bounds=await busyButton.boundingBox();
 await page.evaluate(()=>(window as any).__accept(400));
 await input.fill('下一条草稿');await input.press('Enter');
 await expect(busyButton).toBeDisabled();
 await expect(input).toHaveValue('下一条草稿');
 await expect(page.getByRole('button',{name:'停止',exact:true})).toBeVisible();
 expect(await page.getByRole('button',{name:'停止',exact:true}).boundingBox()).toEqual(bounds);
 expect(await page.evaluate(()=>(window as any).__calls)).toBe(1);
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

for(const scenario of [
 {history:30,delay:60,lines:1},
 {history:60,delay:60,lines:1},
 {history:30,delay:500,lines:36},
 {history:30,delay:0,lines:1,fromAnswer:true},
])test(`a rolling history page keeps the outgoing bubble on screen (${scenario.history} turns, ${scenario.lines} lines, ${scenario.delay}ms)`,async({page})=>{
 await setup(page,true,scenario.history,false,scenario.fromAnswer);
 const viewport=page.locator('.conversation-scroll:visible');
 const input=page.getByRole('textbox',{name:'继续对话'});
 await input.fill(Array.from({length:scenario.lines},(_,i)=>'继续分析第 '+i+' 行').join('\n'));
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(2);
 if(scenario.fromAnswer){
  await viewport.evaluate(el=>{el.scrollTop-=4500;});
  await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeGreaterThan(4000);
  await expect(viewport.locator('[data-turn-id="u29"]')).toBeInViewport();
 }
 await viewport.evaluate(el=>{
  const w=window as any;
  w.positions=[];
  const sample=()=>{
   const bubble=el.querySelector('.pending-message [data-slot=bubble-content], [data-turn-id="new"] [data-slot=bubble-content]');
   if(bubble||w.positions.length)w.positions.push(bubble?.getBoundingClientRect().top??null);
   if(!w.done)requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
 });
 await input.press('Enter');
 await page.waitForFunction(()=>!!(window as any).__accept&&(window as any).positions.length>=1);
 await page.evaluate(delay=>(window as any).__accept(delay,true),scenario.delay);
 const turn=viewport.locator('[data-turn-id="new"]');
 await expect(turn).toBeInViewport();
 const positions=await viewport.evaluate(async el=>{
  const w=window as any;
  for(let i=0;i<30;i++)await new Promise(requestAnimationFrame);
  w.done=true;
  const bounds=el.getBoundingClientRect();
  return {ys:w.positions as number[],top:bounds.top,bottom:bounds.bottom};
 });
 const {ys,top,bottom}=positions;
 expect(ys).not.toContain(null);
 expect(new Set(ys).size).toBeGreaterThan(3);
 expect(ys.every((y,i)=>!i||y<=ys[i-1]+2),JSON.stringify(ys)).toBe(true);
 expect(ys.at(-1)!).toBeGreaterThanOrEqual(top);
 expect(ys.at(-1)!).toBeLessThan(scenario.lines>1?top+55:bottom-80);
 if(scenario.lines===1)expect(await viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(2);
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

for(const history of [12,60])test(`manual scrolling during send takes precedence over the acknowledgement (${history} turns)`,async({page})=>{
 await setup(page,true,history);
 const viewport=page.locator('.conversation-scroll:visible'),input=page.getByRole('textbox',{name:'继续对话'});
 await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(1000);
 await viewport.hover();
 if(history>24){
  await viewport.evaluate(el=>el.scrollTop=0);
  await expect(page.locator('[data-turn-id="u0"]')).toBeInViewport();
  await expect(page.locator('[data-turn-id="u59"]')).toHaveCount(0);
 }else await page.mouse.wheel(0,-1100);
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeGreaterThan(800);
 await input.fill('查看上一轮');await input.press('Enter');
 if(history>24)await expect(page.getByLabel('正在发送的消息')).toBeInViewport();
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

for(const scenario of [
 {name:'one line',text:'单行续聊'},
 {name:'explicit newlines',text:Array.from({length:18},(_,i)=>'第 '+(i+1)+' 行').join('\n')},
 {name:'taller than the viewport',text:Array.from({length:38},(_,i)=>'超长消息第 '+(i+1)+' 行').join('\n'),width:760,tall:true},
 {name:'windowed history',text:Array.from({length:34},(_,i)=>'分行续聊 '+i).join('\n'),width:760,tall:true,historyTurns:32},
 {name:'wrapped at narrow width',text:'这段消息会随窗口宽度自动换行。'.repeat(12),width:720},
 {name:'after an interruption',text:'请继续上一轮\n并整理结论',interrupted:true},
])test(`settled bubble stays in place through a late receipt: ${scenario.name}`,async({page})=>{
 await setup(page,true,scenario.historyTurns||true,scenario.interrupted);
 if(scenario.width)await page.setViewportSize({width:scenario.width,height:740});
 const input=page.getByRole('textbox',{name:'继续对话'});
 const viewport=page.locator('.conversation-scroll:visible');
 await expect(input).toBeVisible();
 await input.fill(scenario.text);
 await input.press('Enter');
 const pending=page.getByLabel('正在发送的消息');
 await expect(pending).toContainText(scenario.text);
 await expect(pending.getByRole('status')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'正在发送…',exact:true}).locator('[data-slot=spinner]')).toBeVisible();
 await expect(page.getByText('正在确认发送结果…',{exact:true})).toHaveCount(0);
 if(scenario.tall){
  const bubble=pending.locator('[data-slot=bubble-content]');
  const frame=(await viewport.boundingBox())!;
  await expect.poll(async()=>(await bubble.boundingBox())!.y-frame.y).toBeLessThan(55);
  expect((await bubble.boundingBox())!.y).toBeGreaterThanOrEqual(frame.y);
 }else{
  await expect.poll(()=>viewport.evaluate(el=>Math.abs(el.scrollHeight-el.scrollTop-el.clientHeight))).toBeLessThan(1);
 }
 await page.waitForFunction(()=>!document.getAnimations().some(a=>(a.effect as KeyframeEffect)?.target?.matches('[data-slot=message-content]')));
 const positions=await page.evaluate(async text=>{
  const frames:(number|null)[]=[];
  let savedFrames=0;
  const pending=document.querySelector<HTMLElement>('.pending-message [data-slot=bubble-content]')!;
  let top=pending.getBoundingClientRect().top;
  let still=0;
  for(let i=0;i<120&&still<4;i++){
   await new Promise(requestAnimationFrame);
   const next=pending.getBoundingClientRect().top;
   still=next===top?still+1:0;
   top=next;
  }
  if(still<4)throw Error('Outgoing message did not settle');
  frames.push(top);
  (window as any).__accept(80);
  while(savedFrames<4&&frames.length<150){
   await new Promise(requestAnimationFrame);
   const bubbles=[...document.querySelectorAll<HTMLElement>('[data-slot=bubble-content]')].filter(el=>el.textContent===text&&el.getClientRects().length);
   frames.push(bubbles.length===1?bubbles[0].getBoundingClientRect().top:null);
   if(bubbles[0]?.closest('[data-turn-id="new"]'))savedFrames++;
  }
  return {frames,savedFrames};
 },scenario.text);
 expect(positions.savedFrames).toBe(4);
 expect(positions.frames).not.toContain(null);
 const ys=positions.frames as number[];
 expect(Math.max(...ys)-Math.min(...ys)).toBeLessThanOrEqual(1);
 await expect(input).toHaveValue('');
});

for(const history of [0,12,24,32])test(`narrow chat keeps the outgoing bubble painted through the first answer (${history} turns)`,async({page})=>{
 await page.setViewportSize({width:680,height:780});
 const existing=history>0;
 await setup(page,existing,history);
 const input=page.getByRole('textbox',{name:existing?'继续对话':'任务内容',exact:true});
 const text='请帮我核对这份记录。';
 await input.fill(text);
 await page.evaluate(text=>{
  const w=window as any;
  w.samples=[];
  function sample(){
   const bubble=[...document.querySelectorAll<HTMLElement>('[data-slot=bubble-content]')].find(el=>el.textContent===text&&el.getClientRects().length);
   const viewport=bubble?.closest('.conversation-scroll');
   w.samples.push(bubble&&viewport?{y:Math.round(bubble.getBoundingClientRect().top),visible:getComputedStyle(bubble).visibility,answer:!!viewport.querySelector('[data-answer-id="reply"]')}:null);
   if(w.samples.length<180)requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
 },text);
 await input.press('Enter');
 await page.waitForFunction(()=>(window as any).samples.some((s:any)=>s?.visible==='visible'));
 await page.evaluate(()=>{const w=window as any;w.__accept();setTimeout(()=>w.__reply('第一段回复。'.repeat(16)),80);});
 await expect(page.locator('[data-answer-id="reply"]')).toBeVisible();
 await page.waitForFunction(()=>(window as any).samples.filter((s:any)=>s?.answer).length>=25);
 const all=await page.evaluate(()=>(window as any).samples);
 const frames=all.slice(all.findIndex((s:any)=>s?.visible==='visible'));
 expect(new Set(frames.map((s:any)=>s?.y)).size).toBeGreaterThan(3);
 expect(frames.every((s:any)=>s?.visible==='visible')).toBeTruthy();
 const rebounds=frames.flatMap((s:any,i:number)=>i&&s.y>frames[i-1].y+2?[{i,from:frames[i-1],to:s}]:[]);
 expect(rebounds).toEqual([]);
});

test('a streamed executor answer stays mounted through phase promotion and completion on a rolling page',async({page})=>{
 await setup(page,true,30);
 const input=page.getByRole('textbox',{name:'继续对话'});
 await input.fill('核对记录');await input.press('Enter');
 await page.evaluate(()=>{const w=window as any;w.__accept(0,true);w.__executor();});
 const turn=page.locator('[data-turn-id="new"]');
 await expect(turn.getByText('正在核对记录。')).toBeInViewport();
 await page.evaluate(()=>(window as any).__executor(''));
 await expect(turn.locator('[data-answer-id=worker]')).toHaveCount(1);
 await page.evaluate(()=>(window as any).__executor('### 核对结果\n\n第一条记录'));
 const heading=turn.getByRole('heading',{name:'核对结果'});
 await expect(heading).toBeInViewport();
 const samples=await heading.evaluate(async title=>{
  const row=title.closest('[data-turn-id]')!,prompt=row.querySelector('[data-slot=bubble-content]')!;
  const points=[];
  const body='### 核对结果\n\n'+'第一条记录。\n\n'.repeat(36);
  const start=performance.now();
  let phase=0;
  while(performance.now()-start<1400){
   const elapsed=performance.now()-start;
   if(phase===0&&elapsed>150){(window as any).__executor(body);phase++;}
   if(phase===1&&elapsed>900){(window as any).__executor(body,'final_answer');phase++;}
   if(phase===2&&elapsed>1000){(window as any).__executor(body,'final_answer',true);phase++;}
   await new Promise(requestAnimationFrame);
   if(!title.isConnected||!prompt.isConnected)throw Error('Remounted a visible message');
   points.push([prompt.getBoundingClientRect().top,title.getBoundingClientRect().top,elapsed]);
  }
  return points;
 });
 for(const col of [0,1]){
  const positions=samples.map(p=>p[col]);
  expect(positions.every((y,i)=>!i||y<=positions[i-1]+2)).toBe(true);
  expect(positions[0]-positions.at(-1)!).toBeGreaterThan(150);
  const ys=samples.filter(p=>p[2]>850).map(p=>p[col]);
  expect(Math.max(...ys)-Math.min(...ys)).toBeLessThan(3);
 }
 await turn.locator('.turn-progress-toggle').click();
 await expect(turn.getByText('正在核对记录。')).toBeVisible();
});

test('a visible reply opening stays put when its next lines arrive',async({page})=>{
 await page.setViewportSize({width:680,height:780});
 await setup(page,true,true);
 const input=page.getByRole('textbox',{name:'继续对话'});
 await input.fill('第一行问题\n第二行补充');await input.press('Enter');
 await page.evaluate(()=>(window as any).__accept());
 const turn=page.locator('[data-turn-id="new"]');
 await expect(turn).toBeInViewport();
 await expect.poll(()=>turn.evaluate(el=>el.closest<HTMLElement>('.conversation-scroll')!.style.scrollBehavior)).not.toBe('smooth');
 await page.evaluate(()=>(window as any).__reply('第一行答案。'));
 const answer=turn.locator('[data-answer-id="reply"]');
 await expect(answer).toBeInViewport();
 const offsets=await answer.evaluate(async el=>{
  const y=()=>el.getBoundingClientRect().top;
  const points=[y()];
  (window as any).__reply('第一行答案。\n\n'+'这里是逐步展开的说明。'.repeat(20));
  for(let i=0;i<30;i++){await new Promise(requestAnimationFrame);points.push(y());}
  return points;
 });
 expect(Math.max(...offsets)-Math.min(...offsets)).toBeLessThanOrEqual(2);
});
