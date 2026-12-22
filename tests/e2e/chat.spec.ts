import { test, expect } from '@playwright/test';
import {createRequire} from 'node:module';

test('silent model preserves the shadcn shimmer, readable status and editable draft',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='running';r.approvals=[];r.questions=[];r.tools=[];r.lastEventAt=new Date(Date.now()-30000).toISOString();r.messages=[{id:'u',role:'user',text:'Wait for the model',timing:{startedAt:r.lastEventAt}}];w.__emit();});
 await expect(page.locator('.run-activity')).toHaveCount(0);
 const pending=page.getByRole('region',{name:'任务执行过程'});await expect(pending).toContainText('等待模型响应');
 const labels=page.locator('.process-entry [data-slot="marker-content"]');
 await expect(labels).toHaveCount(1);
 await expect(labels).toHaveText('等待模型响应');
 await expect(labels).toHaveCSS('animation-name','tw-shimmer');
 await expect(labels).toHaveCSS('background-clip','text');
 const initial=await labels.evaluate(el=>getComputedStyle(el).backgroundPosition);
 await expect.poll(()=>labels.evaluate(el=>getComputedStyle(el).backgroundPosition)).not.toBe(initial);
 await expect(pending.locator('[data-slot=spinner]')).toBeVisible();
 const composer=page.getByRole('textbox',{name:'继续对话',exact:true});await composer.fill('Unsent while the model is silent');await expect(composer).toHaveValue('Unsent while the model is silent');
});
const xml = '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="开始" vertex="1" parent="1" style="rounded=1;"><mxGeometry x="20" y="20" width="120" height="60" as="geometry"/></mxCell><mxCell id="b" value="完成" vertex="1" parent="1"><mxGeometry x="240" y="20" width="120" height="60" as="geometry"/></mxCell><mxCell id="e" edge="1" source="a" target="b" parent="1"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel>';
const rich = '# 渲染验收\n\n**重点内容** 和 `inline`。\n\n| 项目 | 结果 |\n|---|---|\n| 测试 | 成功 |\n\n- [x] 已完成\n\n公式：$E=mc^2$\n\n```typescript\nconst hello = "world";\n```\n\n```mermaid\nflowchart LR\n A[输入] --> B[输出]\n```\n\n```echarts\n{"xAxis":{"type":"category","data":["A","B"]},"yAxis":{},"series":[{"type":"bar","data":[3,7]}]}\n```\n\n```drawio\n'+xml+'\n```\n\n```svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><rect width="200" height="60" fill="#e3ecfa"/><text x="20" y="35">Vector preview</text></svg>\n```';
async function prepare(page: import('@playwright/test').Page, text = rich, language: 'zh-CN'|'en' = 'zh-CN') {
  await page.addInitScript(({ text, language }) => {
    sessionStorage.setItem('atelier.active-view.v1',JSON.stringify({page:'home',activeGroup:'chats'}));
    const run: any = { id:'demo', title:'任务体验验收', model:'fixture', baseUrl:'http://127.0.0.1/v1', cwd:'/fixture', createdAt:new Date().toISOString(), status:'waiting', error:'', tools:[], approvals:[{id:'approve',method:'item/commandExecution/requestApproval',detail:JSON.stringify({command:'echo approved',cwd:'/fixture',reason:'确认本次操作'})}], messages:[{id:'u',role:'user',text:'请展示结果'},{id:'r',role:'assistant',kind:'reasoning',status:'completed',text:'先检查输入，再整理结果。'},{id:'a',role:'assistant',phase:'final_answer',text}] };
    (window as any).__formReads=0;(window as any).__formSubscriptions=0;
    let callback: any;
    (window as any).__demoRun = run;
    (window as any).__emit = () => callback(structuredClone(run));
    (window as any).__emitEvent = (event:any) => callback(event);
    (window as any).desktop = {
      getProvider:async()=>({configured:true,baseUrl:run.baseUrl,model:'fixture',executable:'',hasKey:false}),
      getDevice:async()=>({name:'Test Mac',memoryGB:64,mode:'desktop'}),readWorkspace:async()=>({language,layoutMode:'classic',tasks:[],projects:[],theme:'light'}),
      listRuns:async()=>[structuredClone(run)],onRun:(fn:any)=>{callback=fn;return()=>{}},onCommand:()=>()=>{},
      approveRun:async(input:any)=>{(window as any).__decision=input;run.approvals=[];run.status='completed';callback(structuredClone(run));},
      forms:{list:async()=>{(window as any).__formReads++;return[];},onChanged:(fn:any)=>{(window as any).__formsChanged=fn;(window as any).__formSubscriptions++;return()=>{(window as any).__formSubscriptions--;};}},
      copyText:async(text:string)=>{(window as any).__copiedText=text;},
      saveWorkspace:async()=>{},stopRun:async()=>{},
    };
  }, {text,language});
  await page.goto('/');
  await page.locator('.tree-task > button:first-child').filter({hasText:'任务体验验收'}).click();
  // Lazy route effects must subscribe before the fixture emits a form update.
  await page.waitForFunction(()=>typeof (window as any).__formsChanged==='function');
}
test('background SSH execution does not mount unseen transcripts and visited drafts survive switching',async({page})=>{
 await prepare(page,'Initial answer');
 const composer=page.getByRole('textbox',{name:'继续对话',exact:true});await composer.fill('keep selected draft');
 await page.evaluate(()=>{const w=window as any;w.__emitEvent({...structuredClone(w.__demoRun),id:'background-ssh',title:'Background SSH wait',status:'running',approvals:[],questions:[],messages:[{id:'ssh-user',role:'user',text:'Wait for SSH'}]});});
 await expect(page.locator('.tree-task > button:first-child').filter({hasText:'Background SSH wait'})).toBeVisible();
 await expect(page.locator('.conversation-page')).toHaveCount(1);
 await page.locator('.tree-task > button:first-child').filter({hasText:'Background SSH wait'}).click();
 await expect(composer).toHaveValue('');await composer.fill('SSH draft');
 await page.locator('.tree-task > button:first-child').filter({hasText:'任务体验验收'}).click();
 await expect(composer).toHaveValue('keep selected draft');
 await expect(page.locator('.conversation-page')).toHaveCount(2);
});

test('medium history keeps measured Markdown and remains navigable',async({page})=>{
 await prepare(page,'Initial answer');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='completed';r.approvals=[];r.messages=Array.from({length:12},(_,i)=>[{id:'medium-u'+i,role:'user',text:'Question '+i},{id:'medium-a'+i,role:'assistant',phase:'final_answer',text:('**Answer '+i+'**\n\n'+('Long historical paragraph 中文. '.repeat(20))+'\n\n').repeat(12)}]).flat();w.__emit();});
 await expect(page.locator('[data-turn-id="medium-u11"] .markdown strong').first()).toHaveText('Answer 11');
 await expect(page.locator('[data-turn-id="medium-u0"] .markdown strong').first()).toHaveText('Answer 0');
 await page.getByRole('navigation',{name:'对话轮次导航'}).getByRole('button',{name:/^第 1 轮：/}).click();
 await expect(page.locator('[data-turn-id="medium-u0"] .markdown strong').first()).toHaveText('Answer 0');
 await expect(page.getByRole('textbox',{name:'继续对话',exact:true})).toBeVisible();
});

test('upward scrolling stays stable through a medium-length rich transcript',async({page})=>{
 await prepare(page,'Initial answer');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;r.status='completed';r.approvals=[];r.tools=[];
  r.messages=Array.from({length:12},(_,i)=>[
   {id:'wheel-u'+i,role:'user',text:'Question '+i},
   {id:'wheel-a'+i,role:'assistant',phase:'final_answer',text:Array.from({length:32},(_,j)=>`Paragraph ${i}.${j} with historical content.\n\n`).join('')},
  ]).flat();w.__emit();
 });
 const viewport=page.locator('.conversation-scroll:visible');
 await expect(page.locator('[data-turn-id="wheel-u11"] .markdown')).toBeVisible();
 await expect(page.locator('[data-turn-id="wheel-u0"] .markdown p')).toHaveCount(32);
 const result=await viewport.evaluate(async el=>{
  const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
  let maximum=0;
  for(let step=0;step<48;step++){
   el.scrollTop-=85;
   const top=el.getBoundingClientRect().top;
   const anchor=[...el.querySelectorAll<HTMLElement>('[data-turn-id]')].find(node=>node.getBoundingClientRect().bottom>top&& !node.querySelector('[data-virtualized=placeholder]'));
   const offset=anchor?.getBoundingClientRect().top;
   await frame();await frame();await frame();
   if(anchor?.isConnected&&offset!==undefined)maximum=Math.max(maximum,Math.abs(anchor.getBoundingClientRect().top-offset));
  }
  return maximum;
 });
 expect(result).toBeLessThan(4);
});

async function openLongHistory(page:import('@playwright/test').Page,headingsIn=-1){
 await prepare(page,'Initial answer');
 await page.evaluate(headingsIn=>{
  const w=window as any,r=w.__demoRun;r.status='completed';r.approvals=[];r.tools=[];
  r.messages=Array.from({length:60},(_,i)=>[
   {id:'edge-u'+i,role:'user',text:'Question '+i},
   {id:'edge-a'+i,role:'assistant',phase:'final_answer',text:Array.from({length:i===headingsIn?30:[8,40,17,30,6][i%5]},(_,j)=>
    i===headingsIn&&j%3===0?`### 章节 ${j}\n\n`:`**历史记录 ${i}.${j}** ${'逐项检查并汇总 Markdown 内容。'.repeat(8)}\n\n`).join('')},
  ]).flat();w.__emit();
 },headingsIn);
 const viewport=page.locator('.conversation-scroll:visible');
 await expect(viewport.locator('[data-turn-id="edge-u59"] .markdown')).toBeVisible();
 return viewport;
}

for(const [scenario,headingsIn] of [['paragraphs',-1],['headings above the prompt',58],['inside a long answer',59]] as const)
test(`immediate upward wheel in a cold long history retains the reading position (${scenario})`,async({page})=>{
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 await page.route('**/MarkdownContent.tsx*',async route=>{await gate;await route.continue();});
 try{
  const viewport=await openLongHistory(page,headingsIn);
  const last=viewport.locator('[data-turn-id="edge-u59"]');
  const distance=()=>viewport.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop);
  await expect.poll(distance).toBeLessThan(2);
  await viewport.hover();
  await page.mouse.wheel(0,-170);
  await expect.poll(distance).toBeGreaterThan(150);
  const blocks=last.locator('.markdown > *');
  const marker=headingsIn===59?blocks.nth(await blocks.evaluateAll(nodes=>{
   const top=nodes[0].closest('.conversation-scroll')!.getBoundingClientRect().top;
   return nodes.findIndex(node=>node.getBoundingClientRect().bottom>top);
  })):last;
  await expect(marker).toBeInViewport();
  const offset=()=>marker.evaluate(el=>el.getBoundingClientRect().top-el.closest('.conversation-scroll')!.getBoundingClientRect().top);
  const before=await offset();
  release();
  await expect(last.locator('.markdown strong').first()).toHaveText(headingsIn===59?'历史记录 59.1':'历史记录 59.0');
  await viewport.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  expect(Math.abs(await offset()-before)).toBeLessThan(4);
  expect(await distance()).toBeGreaterThan(150);
 }finally{release();}
});

test('long history preserves the visible turn across measured window changes',async({page})=>{
 const viewport=await openLongHistory(page);
 const result=await viewport.evaluate(async el=>{
  const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
  const rows=()=>[...el.querySelectorAll<HTMLElement>('[data-turn-id]')];
  let maximum=0,boundaries=0;
  const seen=new Set<string>();
  for(let step=0;step<110&&el.scrollTop>0;step++){
   const before=rows();el.scrollTop-=85;
   const bounds=el.getBoundingClientRect();
   const anchor=before.find(row=>{const r=row.getBoundingClientRect();return r.bottom>bounds.top&&r.top<bounds.bottom;});
   const offset=anchor?.getBoundingClientRect().top;
   if(anchor?.dataset.turnId)seen.add(anchor.dataset.turnId);
   for(let i=0;i<3;i++){
    await frame();
    if(anchor?.isConnected&&offset!==undefined)maximum=Math.max(maximum,Math.abs(anchor.getBoundingClientRect().top-offset));
   }
   const after=rows();
   if(before[0]!==after[0]||before.at(-1)!==after.at(-1))boundaries++;
  }
  return {maximum,boundaries,visibleTurns:seen.size};
 });
 expect(result.boundaries).toBeGreaterThan(0);
 expect(result.visibleTurns).toBeGreaterThan(2);
 expect(result.maximum).toBeLessThan(4);
});

test('scrolling down from the first turn keeps adjacent historical messages together',async({page})=>{
 await prepare(page,'Initial answer');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='completed';r.approvals=[];r.tools=[];
  r.messages=Array.from({length:80},(_,i)=>[
   {id:'down-u'+i,role:'user',text:'Question '+i},
   {id:'down-a'+i,role:'assistant',phase:'final_answer',text:Array.from({length:i%8===0?24:2},(_,j)=>'**Answer '+i+'.'+j+'**').join('\n\n')},
  ]).flat();
  w.__emit();
 });
 const viewport=page.locator('.conversation-scroll:visible');
 await expect(viewport.locator('[data-turn-id="down-u79"] .markdown')).toBeVisible();
 const rail=page.getByRole('navigation',{name:'对话轮次导航'});
 await clickTurn(rail,1);
 await expect(viewport.locator('[data-turn-id="down-u0"] .markdown')).toBeInViewport();
 await viewport.hover();
 for(let i=0;i<4;i++)await page.mouse.wheel(0,-600);
 await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBe(0);
 await expect(viewport).toHaveCSS('overscroll-behavior-y','none');
 const result=await viewport.evaluate(async el=>{
  const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
  const seen=new Set<string>();
  let emptyTurns=0,emptyViews=0,maxGap=0;
  for(let step=0;step<38;step++){
   el.scrollTop+=el.clientHeight*(step%5===0?1.25:0.35);
   await frame();await frame();
   const bounds=el.getBoundingClientRect();
   const rows=[...el.querySelectorAll<HTMLElement>('[data-turn-id]')].filter(row=>{
    const rect=row.getBoundingClientRect();
    return rect.top<bounds.bottom&&rect.bottom>bounds.top;
   });
   if(!rows.length)emptyViews++;
   for(const row of rows){
    seen.add(row.dataset.turnId!);
    const prompt=row.querySelector('[data-message-role=user]');
    const answer=row.querySelector('[data-answer-id]');
    if(!prompt||!answer){emptyTurns++;continue;}
    const next=row.nextElementSibling?.querySelector('[data-message-role=user]');
    if(next)maxGap=Math.max(maxGap,next.getBoundingClientRect().top-answer.getBoundingClientRect().bottom);
   }
  }
  return {emptyTurns,emptyViews,maxGap,visited:seen.size};
 });
 expect(result.visited).toBeGreaterThan(16);
 expect(result.emptyTurns).toBe(0);
 expect(result.emptyViews).toBe(0);
 expect(result.maxGap).toBeLessThan(160);
});

test('delayed Markdown loading keeps escaped content and composer focus',async({page})=>{
 let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);
 await page.route('**/src/MarkdownContent.tsx*',async route=>{await gate;await route.continue();});
 try{await prepare(page,'**Formatted result**\n\n<img src=x onerror="window.__unsafe=true">');
 const composer=page.getByRole('textbox',{name:'继续对话',exact:true});await composer.fill('Draft while parser loads');
 await expect(page.locator('.markdown').last()).toContainText('<img');
 expect(await page.evaluate(()=>(window as any).__unsafe)).toBeUndefined();
 release();await expect(page.locator('.markdown strong')).toHaveText('Formatted result');
 await expect(composer).toHaveValue('Draft while parser loads');await expect(composer).toBeFocused();
 }finally{release();}
});

test('streaming preserves existing markdown table and link DOM instead of flashing and resetting scroll',async({page})=>{
 await prepare(page,'| 名称 | 说明 |\n|---|---|\n| 数据 | '+('很长的内容'.repeat(80))+' |\n\n[参考资料](https://example.com)\n\n继续输出');
 await expect(page.locator('[data-slot=table-container]')).toBeVisible();
 await page.evaluate(()=>{const table=document.querySelector('[data-slot=table-container]')!;const link=document.querySelector<HTMLAnchorElement>('.markdown a')!;(window as any).__markdownNodes={table,link};table.scrollLeft=120;link.focus();});
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages.at(-1).text+='，新增一段文字';w.__emit();});
 await expect(page.locator('.markdown')).toContainText('新增一段文字');
 expect(await page.evaluate(()=>{const {table,link}=(window as any).__markdownNodes;return {tableRetained:table===document.querySelector('[data-slot=table-container]'),linkRetained:link===document.querySelector('.markdown a'),focused:document.activeElement===link};})).toEqual({tableRetained:true,linkRetained:true,focused:true});
});
test('rolling history snapshots preserve the reader and mounted turns after the thirtieth turn',async({page})=>{
 await prepare(page,'完成');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;r.status='completed';r.approvals=[];r.tools=[];
  r.messages=Array.from({length:30},(_,i)=>[{id:`u${i}`,role:'user',text:`问题 ${i}`},{id:`a${i}`,role:'assistant',phase:'final_answer',text:('历史回答 '+i+'\n\n').repeat(12)}]).flat();
  r.turnOffset=0;r.historyBefore=null;r.totalTurns=30;w.__emit();
 });
 await page.getByRole('navigation',{name:'对话轮次导航'}).getByRole('button',{name:/^第 21 轮：/}).click();
 const anchor=page.locator('[data-turn-id="u20"]'),viewport=page.getByRole('region',{name:'任务消息'});
 // Navigation is scheduled by the scroller. Establish the reader position
 // before measuring whether the next snapshot preserves it.
 await expect.poll(()=>anchor.evaluate(el=>Math.abs(el.getBoundingClientRect().top-el.closest('.conversation-scroll')!.getBoundingClientRect().top-14))).toBeLessThan(2);
 const top=await anchor.evaluate(el=>el.getBoundingClientRect().top);
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;w.__readerNode=document.querySelector('[data-turn-id="u20"]');w.__readerViewport=document.querySelector('.conversation-scroll');
  // The host publishes only its last 30 turns; the frontend must not discard
  // the already displayed prefix or mistake this sliding window for new anchors.
  r.messages=[...r.messages.slice(2),{id:'u30',role:'user',text:'后台新增一轮'},{id:'a30',role:'assistant',phase:'final_answer',text:'继续输出'}];
  r.turnOffset=1;r.historyBefore='u1';r.totalTurns=31;r.status='running';w.__emit();
 });
 await expect(page.getByRole('navigation',{name:'对话轮次导航'}).getByRole('button')).toHaveCount(31);
 await expect.poll(()=>page.locator('[data-turn-id]').count()).toBeLessThan(24);
 await expect.poll(async()=>Math.abs((await anchor.boundingBox())!.y-top)).toBeLessThan(2);
 expect(await viewport.evaluate(el=>el===(window as any).__readerViewport)).toBeTruthy();
 expect(await anchor.evaluate(el=>el===(window as any).__readerNode)).toBeTruthy();
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages.at(-1).text+='，第二次推送';w.__emit();});
 await expect(page.getByRole('navigation',{name:'对话轮次导航'}).getByRole('button')).toHaveCount(31);
 await expect.poll(()=>page.locator('[data-turn-id]').count()).toBeLessThan(24);
 await expect.poll(async()=>Math.abs((await anchor.boundingBox())!.y-top)).toBeLessThan(2);
 await page.getByRole('button',{name:'回到最新消息'}).click();
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages.at(-1).text+=('\n\n继续流式输出').repeat(40);w.__emit();});
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(2);
});
test('final answers render while unfinished execution stays visible', async ({page})=>{
  await prepare(page);
  await expect(page.getByRole('region',{name:'任务执行过程'})).toBeVisible();
  await expect(page.locator('.markdown h1')).toHaveText('渲染验收');
  await expect(page.locator('.markdown table td')).toHaveCount(2);
  await expect(page.locator('.katex')).toHaveCount(1);
  await expect(page.locator('.hljs-keyword')).toHaveCount(1);
  await page.locator('.artifact').nth(0).scrollIntoViewIfNeeded();
  await expect(page.getByAltText('Mermaid 图表')).toHaveCount(1);
  await page.locator('.artifact').nth(1).scrollIntoViewIfNeeded();
  await expect(page.locator('.chart-canvas svg')).toHaveCount(1);
  await page.locator('.artifact').nth(2).scrollIntoViewIfNeeded();
  await expect(page.getByRole('img',{name:'draw.io 基础图形'})).toHaveCount(1);
  await page.locator('.artifact').nth(3).scrollIntoViewIfNeeded();
  await expect(page.getByAltText('SVG 图形')).toHaveCount(1);
  await page.locator('.artifact').first().getByRole('button',{name:'源码',exact:true}).click();
  await expect(page.locator('.artifact').first().locator('pre')).toContainText('flowchart');
});
test('approval stays above composer while history scrolls; decision clears it', async ({page})=>{
  await prepare(page, Array.from({length:50},(_,i)=>`段落 ${i}\n\n`).join(''));
  const composer=page.getByRole('textbox',{name:'继续对话'});
  const before=await composer.boundingBox();
  await page.locator('.conversation-scroll').evaluate(el=>{el.scrollTop=0});
  await expect(page.getByRole('button',{name:'批准本次',exact:true})).toBeVisible();
  const after=await composer.boundingBox();
  expect(Math.abs(before!.y-after!.y)).toBeLessThan(2);
  const approval=await page.getByRole('region',{name:'执行授权'}).boundingBox();
  expect(approval!.y+approval!.height).toBeLessThanOrEqual(after!.y);
  await expect(page.getByRole('button',{name:'回到最新消息'})).toBeVisible();
  await page.getByRole('button',{name:'拒绝',exact:true}).click();
  await expect(page.getByRole('region',{name:'执行授权'})).toHaveCount(0);
  expect(await page.evaluate(()=>(window as any).__decision.decision)).toBe('decline');
});
test('broken and executable content falls back without running',async({page})=>{
  await prepare(page,'<script>window.pwned=true</script>\n\n```echarts\n{"series":[{"type":"custom","renderItem":"alert(1)"}]}\n```\n\n```mermaid\ninvalid !!!\n```');
  const chart = page.getByRole('region', { name: 'echarts 图表' });
  const diagram = page.getByRole('region', { name: 'mermaid 图表' });
  await expect(chart.getByRole('alert')).toBeVisible();
  await diagram.scrollIntoViewIfNeeded();
  await expect(diagram.getByRole('alert')).toBeVisible({ timeout: 15000 });
  expect(await page.evaluate(()=>(window as any).pwned)).toBeUndefined();
  await page.setViewportSize({width:800,height:600});
  const box=await page.getByRole('textbox',{name:'继续对话'}).boundingBox();
  expect(box!.y+box!.height).toBeLessThan(600);
});

test('user bubble contains only text and each finished turn has its own duration',async({page})=>{
 await prepare(page,'第一轮回答');
 await expect(page.locator('[data-message-role=user] .message-label')).toHaveCount(0);
 await expect(page.locator('[data-message-role=user]')).toHaveText('请展示结果');
 await expect(page.locator('.trace-duration')).toHaveCount(0);
 await page.evaluate(()=>{
  const run=(window as any).__demoRun;
  run.messages[0].timing={startedAt:'2026-09-10T00:00:00Z',durationMs:65000,outcome:'completed'};
  run.messages.push({id:'u2',role:'user',text:'第二个问题',timing:{startedAt:'2026-09-10T00:02:00Z',durationMs:5000,outcome:'completed'}},{id:'a2',role:'assistant',text:'第二轮回答'});
  run.status='completed';run.approvals=[];(window as any).__emit();
 });
 await expect(page.locator('.trace-duration')).toHaveText(['用时 1 分 5 秒','用时 0 分 5 秒']);
 const items=await page.locator('.conversation-turn .trace-duration, .conversation-turn [data-slot=message], .conversation-turn [data-message-role=user]').allTextContents();
 expect(items.findIndex(t=>t.includes('用时 1 分 5 秒'))).toBeLessThan(items.findIndex(t=>t.includes('第一轮回答')));
});


test('Mermaid arithmetic labels survive sanitization and copy returns exact source',async({page})=>{
 const source='---\nconfig:\n  htmlLabels: true\n---\nflowchart LR\n A["输入：17 × 23"] -->|计算| B["输出：391"]';
 await prepare(page,'```mermaid\n'+source+'\n```');
 const img=page.getByAltText('Mermaid 图表');await expect(img).toHaveCount(1);
 const labels=await img.evaluate(el=>{
  const svg=decodeURIComponent((el as HTMLImageElement).src.split(',').slice(1).join(','));
  const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
  return {text:[...doc.querySelectorAll('text')].map(n=>n.textContent).join(' '),html:doc.querySelectorAll('foreignObject').length};
 });
 expect(labels.text).toContain('17 × 23');expect(labels.text).toContain('391');expect(labels.text).toContain('计算');expect(labels.html).toBe(0);
 await page.locator('.artifact').getByRole('button',{name:'复制',exact:true}).click();
 await expect(page.locator('.artifact').getByRole('button',{name:'已复制',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).__copiedText)).toBe(source);
});

test('Mermaid instruction example renders quoted placeholders and literal quotes with the host renderer',async({page})=>{
 const {handle}=createRequire(process.cwd()+'/package.json')('./electron/plan-server.cjs');
 const guide=handle({id:1,method:'resources/read',params:{uri:'amble://guides/mermaid'}}).result.contents[0].text as string;
 const examples=[...guide.matchAll(/```mermaid\n([\s\S]*?)```/g)].map(match=>match[1].trim());
 expect(examples).toHaveLength(1);
 const invalid='flowchart LR\n A[文档写入] --> C[正文按 sha256 落盘<br/>documents/{space}/{doc}/{hash}.md]';
 await prepare(page,'```mermaid\n'+invalid+'\n```\n\n```mermaid\n'+examples[0]+'\n```');
 await expect(page.getByRole('alert')).toHaveCount(1);
 await expect(page.getByRole('alert')).toContainText('Parse error');
 const image=page.getByAltText('Mermaid 图表');await expect(image).toHaveCount(1);
 const labels=await image.evaluate(el=>{
  const doc=new DOMParser().parseFromString(decodeURIComponent((el as HTMLImageElement).src.split(',').slice(1).join(',')),'image/svg+xml');
  return [...doc.querySelectorAll('text')].map(n=>n.textContent).join(' ');
 });
 expect(labels).toContain('documents/{space}/{doc}/{hash}.md');
 expect(labels).toContain('workforce.spaces.v1');expect(labels).toContain('“引用”');expect(labels).toContain('完成');
});

async function clickTurn(nav:import('@playwright/test').Locator,number:number){
 const turn=nav.getByRole('button',{name:new RegExp('^第 '+number+' 轮：')});
 for(let step=0;step<20 && !await turn.count();step++){
  const first=Number(await nav.locator('.turn-anchor').first().getAttribute('data-turn-number'))+1;
  await nav.getByRole('button',{name:number<first?'上一组轮次':'下一组轮次'}).click();
 }
 await turn.click();
}

test('compact turn navigation pages without scrollbars or moving the transcript',async({page})=>{
 await page.setViewportSize({width:830,height:610});
 await prepare(page,'初始回答');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;r.status='completed';r.approvals=[];r.tools=[];
  r.messages=Array.from({length:90},(_,i)=>[{id:'u'+i,role:'user',text:'轮次问题 '+i},
   {id:'a'+i,role:'assistant',phase:'final_answer',text:('回答 '+i+'\n\n').repeat(12)}]).flat();w.__emit();
 });
 const nav=page.getByRole('navigation',{name:'对话轮次导航'});
 const viewport=page.getByRole('region',{name:'任务消息'});
 const marker=nav.locator('.turn-anchor'),earlier=nav.getByRole('button',{name:'上一组轮次'});
 await expect(marker.last()).toHaveAttribute('data-turn-number','89');
 await clickTurn(nav,82);
 await expect.poll(()=>page.locator('[data-turn-id=u81]').evaluate(el=>Math.round(el.getBoundingClientRect().top-el.closest('.conversation-scroll')!.getBoundingClientRect().top))).toBe(14);
 const top=await viewport.evaluate(el=>el.scrollTop);
 await earlier.click();
 const firstNumber=Number(await marker.first().getAttribute('data-turn-number'));
 const lastNumber=Number(await marker.last().getAttribute('data-turn-number'));
 expect(lastNumber).toBeLessThan(89);
 await marker.first().hover({position:{x:29,y:2}});
 await expect(page.getByRole('tooltip')).toContainText('回答 '+firstNumber);
 await marker.nth(1).hover({position:{x:29,y:2}});
 await expect(page.getByRole('tooltip')).toContainText('轮次问题 '+(firstNumber+1));
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='running';w.__demoRun.messages.at(-1).text+='追加';w.__emit();});
 await expect(marker.last()).toHaveAttribute('data-turn-number',String(lastNumber));
 expect(await viewport.evaluate(el=>el.scrollTop)).toBeCloseTo(top,0);
 for(const size of [{width:830,height:610},{width:1050,height:780}]){
  await page.setViewportSize(size);
  await expect.poll(()=>nav.evaluate(el=>[getComputedStyle(el).overflowX,getComputedStyle(el).overflowY,el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight])).toEqual(['clip','clip',0,0]);
 }
 const id=Number(await marker.nth(2).getAttribute('data-turn-number'));
 await nav.locator('[data-turn-number="'+id+'"]').focus();await page.keyboard.press('ArrowDown');
 await expect(nav.locator('[data-turn-number="'+(id+1)+'"]')).toBeFocused();await page.keyboard.press('Enter');
 await expect(page.locator('[data-turn-id=u'+(Number(id)+1)+']')).toBeVisible();
});

test('turn anchors preview the question and jump without moving the composer',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>{
  const run=(window as any).__demoRun;run.status='completed';run.approvals=[];
  run.messages=Array.from({length:15},(_,i)=>[
   {id:'u'+i,role:'user',text:`问题 ${i+1}：请详细说明设计方案`},
   {id:'a'+i,role:'assistant',text:Array.from({length:8},()=>`第 ${i+1} 轮的详细回答。\n\n`).join('')},
  ]).flat();(window as any).__emit();
 });
 const nav=page.getByRole('navigation',{name:'对话轮次导航'});
 await expect(nav.getByRole('button')).toHaveCount(15);
 const composer=await page.getByRole('textbox',{name:'继续对话'}).boundingBox();
 await nav.getByRole('button').first().hover();
 await expect(page.getByRole('tooltip')).toContainText('问题 1：请详细说明设计方案');
 await nav.getByRole('button').first().click();
 await expect(page.getByRole('tooltip')).toHaveCount(0);
 await expect.poll(()=>page.locator('[data-turn-id="u0"]').evaluate(el=>Math.round(el.getBoundingClientRect().top-el.closest('.conversation-scroll')!.getBoundingClientRect().top))).toBe(14);
 await nav.getByRole('button').nth(9).focus();
 await expect(page.getByRole('tooltip')).toContainText('问题 10：');
 await page.keyboard.press('Enter');
 await expect.poll(()=>page.locator('[data-turn-id="u9"]').evaluate(el=>Math.round(el.getBoundingClientRect().top-el.closest('.conversation-scroll')!.getBoundingClientRect().top))).toBe(14);
 expect((await page.getByRole('textbox',{name:'继续对话'}).boundingBox())!.y).toBe(composer!.y);
 await page.setViewportSize({width:800,height:600});
 const box=await page.getByRole('textbox',{name:'继续对话'}).boundingBox();expect(box!.y+box!.height).toBeLessThan(600);
});

test('live steps clear on completion and can be reopened alongside plans and files',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>{
  const run=(window as any).__demoRun;run.status='running';run.approvals=[];
  run.messages=[{id:'u',role:'user',text:'制作文档'},{id:'r',role:'assistant',kind:'reasoning',text:'检查可用环境',order:1},{id:'p',role:'assistant',phase:'commentary',text:'有个 Python 3.11 可用。',order:2},{id:'p2',role:'assistant',phase:'commentary',text:'安装进行中，等待完成。',order:4}];
  run.tools=[{id:'t',turnKey:'u',order:3,type:'commandExecution',label:'uv pip install python-docx',status:'inProgress',detail:'Downloading python-docx'}];(window as any).__emit();
 });
 const panel=page.getByRole('region',{name:'任务执行过程'});
 await expect(panel).toContainText('有个 Python 3.11 可用。');
 await panel.locator('.commandExecution [data-slot=trace-collapsible-trigger]').click();
 await expect(panel).toContainText('Downloading python-docx');
 await expect(panel.locator('.thinking-window')).toHaveCount(0);
 await expect(panel.locator('.reasoning')).toHaveCount(0);
 await page.evaluate(()=>{(window as any).__demoRun.tools[0].status='completed';(window as any).__emit();});
 await expect(panel.locator('.commandExecution')).toHaveCount(0);
 await expect(panel.locator('.process-milestone')).toHaveText(['有个 Python 3.11 可用。','安装进行中，等待完成。']);
 await expect(panel.getByRole('button',{name:/查看已完成操作/})).toHaveCount(0);
 await expect(page.locator('[data-slot=message][data-align=start]')).toHaveCount(0);
 await page.screenshot({path:'test-results/turn-process.png'});
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.messages.push({id:'f',role:'assistant',phase:'final_answer',text:'## 文档已完成'});(window as any).__emit();});
 await expect(panel).toBeVisible();await expect(page.locator('.markdown h2')).toHaveText('文档已完成');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.plans=[{turnKey:'u',explanation:'整理结果',steps:[{step:'调研资料',status:'completed'},{step:'撰写文档',status:'inProgress'}]}];(window as any).__emit();});
 await expect(page.getByLabel('任务清单')).toContainText('撰写文档');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='completed';run.artifacts=[{id:'file',turnKey:'u',kind:'delivery',name:'report.md',path:'/fixture/report.md',size:1024}];(window as any).desktop.accessArtifact=async()=>({name:'report.md',text:'# 可预览的结果'});(window as any).__emit();});
 await expect(panel).toBeHidden();await expect(page.getByLabel('交付文件')).toContainText('report.md');
 await page.locator('.turn-progress-toggle').click();await expect(panel).toBeVisible();await page.getByLabel('任务清单').locator('[data-slot=trace-collapsible-trigger]').click();await expect(page.getByLabel('任务清单')).toContainText('未确认完成');await expect(panel.locator('.thinking-window')).toHaveCount(0);await expect(panel).not.toContainText('检查可用环境');
 const traceBody=panel.locator('.process-milestone .trace-markdown').first();
 expect(await traceBody.evaluate(el=>getComputedStyle(el).fontSize)).toBe(await panel.locator('[data-slot=trace-line]').first().evaluate(el=>getComputedStyle(el).fontSize));
 const traceDetail=page.locator('[data-slot=trace-collapsible-content-inner]').first();
 expect(await traceDetail.evaluate(el=>getComputedStyle(el).borderLeftColor)).not.toBe(await traceDetail.evaluate(el=>getComputedStyle(el).color));

 await expect(panel.locator('.commandExecution [data-slot=trace-collapsible-trigger]')).toBeVisible();await expect(panel).toContainText('有个 Python 3.11 可用。');await expect(panel).toContainText('安装进行中，等待完成。');
 await page.locator('.turn-progress-toggle').click();await expect(panel).toBeHidden();await expect(page.locator('.markdown h2')).toHaveText('文档已完成');await expect(page.getByLabel('交付文件')).toBeVisible();await page.locator('.turn-progress-toggle').click();
 await page.getByRole('button',{name:'预览 report.md',exact:true}).click();await expect(page.getByRole('dialog')).toContainText('可预览的结果');await page.getByRole('button',{name:'关闭',exact:true}).click();
 await page.screenshot({path:'test-results/progress-completed.png'});
 expect(await page.evaluate(()=>(window as any).__demoRun.messages.length)).toBe(5);
});

test('unclassified providers resolve on completion; failed turns retain their process',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='running';run.approvals=[];delete run.messages[2].phase;run.messages[2].text='正在安装';(window as any).__emit();});
 await expect(page.locator('.process-panel')).toContainText('正在安装');
 await page.locator('.turn-progress-toggle').click();
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='failed';run.error='安装失败';(window as any).__emit();});
 await expect(page.locator('.process-panel')).toBeVisible();await expect(page.getByRole('alert')).toContainText('安装失败');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='completed';run.error='';run.messages.push({id:'last',role:'assistant',text:'安装完成，文档已生成。'});(window as any).__emit();});
 await expect(page.locator('.process-panel')).toBeHidden();await expect(page.locator('[data-slot=message][data-align=start]')).toContainText('安装完成，文档已生成。');
});

test('folded process leaves the composer clear and restores tool details on expansion',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const w=(window as any),run=w.__demoRun;run.status='running';run.approvals=[];run.tools=[{id:'t',turnKey:'u',type:'commandExecution',label:'python report.py',status:'inProgress',detail:''}];w.__emit();});
 const summary=page.locator('.turn-progress-toggle');
 await summary.click();
 await expect(page.locator('.process-panel')).toBeHidden();
 await expect(page.locator('.run-activity')).toHaveCount(0);
 await summary.click();
 await expect(page.locator('.activity-tool-summary')).toContainText('report.py');
});

test('thinking scrolls independently, disappears after interruption, and tools stop shimmering',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='running';run.approvals=[];run.messages=[{id:'u',role:'user',text:'研究任务'},{id:'a',role:'assistant',phase:'commentary',text:'**核实关键前提**',order:1},{id:'r',role:'assistant',kind:'reasoning',text:Array.from({length:60},(_,i)=>'分析步骤 '+i).join('\n'),order:2}];run.tools=[];(window as any).__emit();});
 await page.locator('.reasoning [data-slot=trace-collapsible-trigger]').click();
 const window=page.locator('.thinking-window');
 await expect(page.locator('.process-milestone strong')).toHaveText('核实关键前提');
 expect((await window.boundingBox())!.height).toBeLessThanOrEqual(180);
 await expect.poll(()=>window.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(2);
 await window.evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll',{bubbles:true}));});
 await page.evaluate(()=>{(window as any).__demoRun.messages[2].text+='\n更多分析';(window as any).__emit();});
 await expect.poll(()=>window.evaluate(el=>el.scrollTop)).toBe(0);
 await page.evaluate(()=>{const run=(globalThis.window as any).__demoRun;run.tools=[{id:'t',turnKey:'u',order:3,type:'commandExecution',label:'pwd',status:'inProgress',detail:''}];(globalThis.window as any).__emit();});
 const tool=page.locator('.process-entry.commandExecution [data-slot=trace-collapsible-trigger]');
 expect(await tool.evaluate(el=>getComputedStyle(el,'::before').animationName)).toBe('none');
 await expect(tool.locator('[data-trace-sweeping]')).toHaveCSS('animation-name','tw-shimmer');
 await expect(tool.locator('[data-slot=spinner]')).toBeVisible();
 await page.emulateMedia({reducedMotion:'reduce'});
 expect(await tool.evaluate(el=>getComputedStyle(el,'::before').animationName)).toBe('none');
 await page.screenshot({path:'test-results/process-abc.png'});
 await page.evaluate(()=>{(window as any).__demoRun.status='interrupted';(window as any).__emit();});
 await expect(page.locator('.process-panel')).toBeHidden();await page.locator('.turn-progress-toggle').click();
 await expect(window).toHaveCount(0);await expect(page.locator('.process-milestone')).toBeVisible();await expect(tool).toBeVisible();
 expect(await tool.evaluate(el=>getComputedStyle(el,'::before').animationName)).toBe('none');
 await page.locator('.turn-progress-toggle').click();await page.locator('.turn-progress-toggle').click();await expect(window).toHaveCount(0);
});

test('clarification collects explicit answers and retry state offers recovery without replaying work',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='waiting';run.approvals=[];run.questions=[{id:'q',blocking:true,questions:[{id:'audience',header:'受众',question:'面向谁？',options:[{label:'设计师',description:'设计工作'},{label:'开发者',description:'工程工作'}]}]}];(window as any).desktop.answerRun=async(value:any)=>{(window as any).__answer=value;run.questions=[];run.status='running';(window as any).__emit();};(window as any).__emit();});
 await expect(page.getByRole('form',{name:'任务澄清'})).toBeVisible();
 await expect(page.getByRole('button',{name:'提交回答'})).toBeDisabled();await page.screenshot({path:'test-results/task-question.png'});
 await page.getByRole('radio',{name:'设计师 设计工作'}).check();await page.getByRole('button',{name:'提交回答'}).click();
 await expect(page.getByRole('form',{name:'任务澄清'})).toHaveCount(0);
 expect(await page.evaluate(()=>(window as any).__answer.answers)).toEqual({audience:'设计师'});
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.retrying=true;run.error='连接中断';(window as any).__emit();});
 await expect(page.getByRole('alert')).toContainText('正在重试');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.retrying=false;run.status='failed';(window as any).__emit();});
 await page.getByRole('button',{name:'准备继续任务'}).click();
 await expect(page.getByRole('textbox',{name:'继续对话'})).toHaveValue('请核实当前任务已完成的操作，并从未完成的步骤继续。');
 await expect(page.getByRole('button',{name:'发送后续消息'})).toBeEnabled();
});


for(const end of [50,60])test(`older turns load by cursor and preserve the reader with ${end-30} initial turns`,async({page})=>{
 await prepare(page,'');
 await page.evaluate(end=>{
  const run=(window as any).__demoRun;run.status='completed';run.approvals=[];
  const messages=(start:number,end:number)=>Array.from({length:end-start},(_,j)=>{const i=j+start;return [{id:'u'+i,role:'user',text:'问题 '+i},{id:'a'+i,role:'assistant',phase:'final_answer',text:('回答 '+i+'\n\n').repeat(15)}];}).flat();
  run.messages=messages(30,end);run.tools=[];run.historyBefore='u30';run.turnOffset=30;
  (window as any).desktop.getRunPage=async(input:any)=>{(window as any).__historyInput=input;return {...run,messages:messages(0,30),historyBefore:null,turnOffset:0};};
  (window as any).__emit();
 },end);
 const nav=page.getByRole('navigation',{name:'对话轮次导航'});
 await expect(nav.locator('.turn-anchor').first()).toHaveAttribute('aria-label',/第 31 轮/);
 await clickTurn(nav,31);
 const anchorTop=()=>page.locator('[data-turn-id="u30"]').evaluate(el=>el.getBoundingClientRect().top-el.closest('.conversation-scroll')!.getBoundingClientRect().top);
 await expect.poll(async()=>Math.abs(await anchorTop()-14)).toBeLessThan(1);
 await nav.getByRole('button',{name:'上一组轮次'}).click();
 await expect.poll(async()=>Math.abs(await anchorTop()-14)).toBeLessThan(1);
 expect(await page.evaluate(()=>(window as any).__historyInput.before)).toBe('u30');
 await expect.poll(()=>page.locator('.conversation-turn').count()).toBeLessThan(20);
 await expect(page.locator('[data-turn-id="u0"]')).toHaveCount(0);
 await clickTurn(nav,1);
 await expect(page.locator('[data-turn-id="u0"] [data-slot=message][data-align=start]')).toBeVisible();
 await page.getByRole('button',{name:'回到最新消息'}).click();
 await expect(page.locator(`[data-turn-id="u${end-1}"] [data-slot=message][data-align=start]`)).toBeVisible();
});


test('a completed protocol turn does not claim the user objective was achieved', async ({page}) => {
  await prepare(page, '当前资料尚未取得。');
  await expect(page.getByRole('button',{name:'批准本次',exact:true})).toBeVisible();
  await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='completed';run.approvals=[];(window as any).__emit();});
  await expect(page.locator('.turn-progress-toggle')).toContainText('本轮已结束');
  await expect(page.locator('.turn-progress-toggle')).not.toContainText('已完成');
  await expect(page.getByRole('button',{name:'批准本次',exact:true})).toHaveCount(0);
  await expect(page.locator('.markdown')).toContainText('当前资料尚未取得。');
});

test('switching away from a running task preserves each conversation draft',async({page})=>{
 await prepare(page,'第一项结果');
 await page.getByRole('textbox',{name:'继续对话'}).fill('第一项草稿');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.id='second';run.title='另一项任务';run.status='completed';run.approvals=[];run.messages=[{id:'u2',role:'user',text:'另一项提问'}];(window as any).__emit();});
 await page.locator('.tree-task > button:first-child').filter({hasText:'另一项任务'}).click();
 await page.getByRole('textbox',{name:'继续对话'}).fill('第二项草稿');
 await page.locator('.tree-task > button:first-child').filter({hasText:'任务体验验收'}).click();
 await expect(page.getByRole('textbox',{name:'继续对话'})).toHaveValue('第一项草稿');
 await page.locator('.tree-task > button:first-child').filter({hasText:'另一项任务'}).click();
 await expect(page.getByRole('textbox',{name:'继续对话'})).toHaveValue('第二项草稿');
});

test('background task never occupies chat viewport and another chat can send',async({page})=>{
 await prepare(page,'第一项结果');
 await page.evaluate(()=>{
  const original=(window as any).__demoRun;
  original.status='running';original.approvals=[];(window as any).__emit();
  original.id='parallel';original.title='并行任务';original.status='completed';original.messages=[{id:'p-user',role:'user',text:'第二项任务'}];(window as any).__emit();
  (window as any).desktop.startRun=async(input:any)=>{
   (window as any).__parallelInput=input;
   original.status='running';(window as any).__emit();return structuredClone(original);
  };
 });
 const first=page.locator('.tree-task').filter({hasText:'任务体验验收'});
 await expect(first.getByRole('img',{name:'运行中'})).toBeVisible();
 await page.locator('.tree-task > button:first-child').filter({hasText:'并行任务'}).click();
 await expect(page.locator('.running-banner')).toHaveCount(0);
 const input=page.getByRole('textbox',{name:'继续对话'});
 const main=await page.locator('main.chat-main').boundingBox();
 const box=await input.boundingBox();
 expect(box!.width).toBeGreaterThan(main!.width*.6);
 await input.fill('开始第二项');
 await page.getByRole('button',{name:'发送后续消息'}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__parallelInput?.runId)).toBe('parallel');
 await expect(page.locator('.tree-task').filter({hasText:'并行任务'}).getByRole('img',{name:'运行中'})).toBeVisible();
 await expect(first.getByRole('img',{name:'运行中'})).toBeVisible();
});

test('background updates and switching preserve a scrolled-up conversation',async({page})=>{
 await prepare(page,Array.from({length:100},(_,i)=>'段落 '+i+'\n\n').join(''));
 const viewport=page.locator('.conversation-scroll:visible');
 await viewport.evaluate(el=>{el.scrollTop=250;el.dispatchEvent(new Event('scroll'));});
 await page.waitForTimeout(100);
 const before=await viewport.evaluate(el=>el.scrollTop);
 await page.evaluate(()=>{
  const run=(window as any).__demoRun;run.id='background';run.title='后台滚动测试';run.status='running';run.approvals=[];run.messages=[{id:'bg-user',role:'user',text:'后台任务'},{id:'bg-answer',role:'assistant',text:'后台输出'}];(window as any).__emit();
 });
 await page.waitForTimeout(100);
 expect(Math.abs(await viewport.evaluate(el=>el.scrollTop)-before)).toBeLessThan(3);
 await page.locator('.tree-task > button:first-child').filter({hasText:'后台滚动测试'}).click();
 await page.evaluate(()=>{for(let i=0;i<8;i++){(window as any).__demoRun.messages[1].text+='\n更多输出';(window as any).__emit();}});
 await page.locator('.tree-task > button:first-child').filter({hasText:'任务体验验收'}).click();
 await page.waitForTimeout(150);
 expect(Math.abs(await viewport.evaluate(el=>el.scrollTop)-before)).toBeLessThan(3);
});

test('delivered preview maximizes, zooms content and restores focus',async({page})=>{
 await prepare(page,'文档已生成');
 await page.evaluate(()=>{
  const run=(window as any).__demoRun;run.status='completed';run.approvals=[];
  run.artifacts=[{id:'code',turnKey:'u',kind:'delivery',name:'sample.ts',path:'/fixture/sample.ts',size:100}];
  (window as any).desktop.accessArtifact=async()=>({name:'sample.ts',text:Array.from({length:200},(_,i)=>`const value${i} = ${i};`).join('\n')});
  (window as any).__emit();
 });
 const eye=page.getByRole('button',{name:'预览 sample.ts',exact:true});await eye.click();
 const dialog=page.getByRole('dialog');await expect(dialog.locator('.cm-editor')).toBeVisible();
 await expect(dialog.locator('.preview-token-keyword').first()).toBeVisible();
 await dialog.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
 const initial=await dialog.boundingBox();expect(initial!.width).toBeGreaterThan(560);
 await dialog.locator('.cm-scroller').evaluate(el=>{el.scrollTop=200;});
 await dialog.getByRole('button',{name:'最大化',exact:true}).click();
 await expect.poll(async()=>Math.round((await dialog.boundingBox())!.width)).toBe(page.viewportSize()!.width);
 await expect.poll(async()=>Math.round((await dialog.boundingBox())!.height)).toBe(page.viewportSize()!.height);
 expect(await dialog.locator('.cm-scroller').evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 await dialog.getByRole('button',{name:'放大',exact:true}).click();await expect(dialog.locator('output')).toHaveText('110%');
 expect(await dialog.locator('.artifact-preview-content').evaluate(el=>getComputedStyle(el).zoom)).toBe('1.1');
 await dialog.getByRole('button',{name:'缩小',exact:true}).click();await expect(dialog.locator('output')).toHaveText('100%');
 await dialog.getByRole('button',{name:'放大',exact:true}).click();await dialog.getByRole('button',{name:'还原尺寸',exact:true}).click();await expect(dialog.locator('output')).toHaveText('100%');
 await page.evaluate(()=>{document.documentElement.dataset.theme='dark';});
 await page.screenshot({path:'test-results/artifact-preview-dark.png'});
 await dialog.getByRole('button',{name:'退出最大化',exact:true}).click();
 await expect.poll(async()=>Math.round((await dialog.boundingBox())!.width)).toBe(Math.round(initial!.width));
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(eye).toBeFocused();
 const editorRuleCount=()=>page.evaluate(()=>Array.from(document.querySelectorAll('style'))
  .filter(style=>style.textContent.includes('.cm-scroller'))
  .reduce((count,style)=>count+(style.sheet?.cssRules.length??0),0));
 const firstCount=await editorRuleCount();
 expect(firstCount).toBeGreaterThan(0);
 await page.setViewportSize({width:390,height:720});await page.emulateMedia({reducedMotion:'reduce'});await eye.click();
 await expect(dialog.locator('.preview-token-keyword').first()).toBeVisible();
 expect(await editorRuleCount()).toBe(firstCount);
 await dialog.getByRole('button',{name:'最大化',exact:true}).click();
 await expect(dialog.getByRole('button',{name:'关闭',exact:true})).toBeInViewport();
 await page.screenshot({path:'test-results/artifact-preview-narrow.png'});
});

test('preview eyes only appear for supported files within size limit and text formats render',async({page})=>{
 await prepare(page,'文件已生成');
 await page.evaluate(()=>{
  const run=(window as any).__demoRun;run.status='completed';run.approvals=[];
  const names=['report.md','data.json','notes.txt','table.csv','app.log','main.py','report.pdf','report.docx','image.png','archive.zip','large.txt'];
  run.artifacts=names.map(name=>({id:name,turnKey:'u',kind:'delivery',name,path:'/fixture/'+name,size:name==='large.txt'?1048577:100}));
  (window as any).desktop.accessArtifact=async({id}:any)=>({name:id,text:id==='report.md'?'# Preview':'Preview content'});
  (window as any).__emit();
 });
 for(const name of ['report.pdf','report.docx','image.png','archive.zip','large.txt'])await expect(page.getByRole('button',{name:'预览 '+name,exact:true})).toHaveCount(0);
 for(const name of ['report.md','data.json','notes.txt','table.csv','app.log','main.py']){
  await page.getByRole('button',{name:'预览 '+name,exact:true}).click();
  const dialog=page.getByRole('dialog');await expect(dialog.locator(name.endsWith('.md')?'.markdown':'.cm-editor')).toContainText('Preview');
  await dialog.getByRole('button',{name:'关闭',exact:true}).click();
 }
});

test('markdown file dialog follows dark, light and system themes in both sizes',async({page})=>{
 await prepare(page,'报告已生成');
 await page.evaluate(()=>{
  const run=(window as any).__demoRun;run.status='completed';run.approvals=[];
  run.artifacts=[{id:'md',turnKey:'u',kind:'delivery',name:'theme.md',path:'/fixture/theme.md',size:100}];
  (window as any).desktop.accessArtifact=async()=>({name:'theme.md',text:'# 主题预览\n\n正文与 **重点** 和 `inline`。\n\n> 引用文字\n\n| 项目 | 结果 |\n|---|---|\n| 主题 | 正常 |\n\n```js\nconst value = "hello";\n```'});
  (window as any).__emit();
 });
 await page.getByRole('button',{name:'预览 theme.md',exact:true}).click();const dialog=page.getByRole('dialog');
 for(const theme of ['dark','light','system']){
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;},theme);
  const dark=theme!=='light';
  await expect.poll(()=>dialog.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe(dark?'rgb(36, 36, 36)':'rgb(255, 255, 255)');
  await expect.poll(()=>dialog.locator('.markdown').evaluate(el=>getComputedStyle(el).color)).toBe(dark?'rgb(237, 237, 237)':'rgb(41, 41, 41)');
  await expect.poll(()=>dialog.locator('.hljs-keyword').evaluate(el=>getComputedStyle(el).color)).toBe(dark?'rgb(213, 165, 245)':'rgb(128, 64, 160)');
  await dialog.getByRole('button',{name:'最大化',exact:true}).click();
  await expect.poll(()=>dialog.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe(dark?'rgb(36, 36, 36)':'rgb(255, 255, 255)');
  if(theme==='dark')await page.screenshot({path:'test-results/markdown-preview-dark.png'});
  await dialog.getByRole('button',{name:'退出最大化',exact:true}).click();
 }
});

test('preview maximize motion reverses from its visible bounds and respects reduced motion',async({page})=>{
 await prepare(page,'预览');
 await page.evaluate(()=>{
  const run=(window as any).__demoRun;run.status='completed';run.approvals=[];
  run.artifacts=[{id:'md',turnKey:'u',kind:'delivery',name:'motion.md',path:'/fixture/motion.md',size:100}];
  (window as any).desktop.accessArtifact=async()=>({name:'motion.md',text:'# 动效'});(window as any).__emit();
 });
 await page.getByRole('button',{name:'预览 motion.md',exact:true}).click();
 const dialog=page.getByRole('dialog');await dialog.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
 const before=await dialog.boundingBox();
 await dialog.getByRole('button',{name:'最大化',exact:true}).evaluate(el=>(el as HTMLButtonElement).click());
 await dialog.evaluate(el=>{const animation=el.getAnimations()[0];animation.pause();animation.currentTime=110;});
 const middle=await dialog.boundingBox();expect(middle!.width).toBeGreaterThan(before!.width);expect(middle!.width).toBeLessThan(page.viewportSize()!.width);
 await dialog.getByRole('button',{name:'退出最大化',exact:true}).evaluate(el=>(el as HTMLButtonElement).click());
 await dialog.evaluate(el=>{const animation=el.getAnimations()[0];animation.pause();animation.currentTime=0;});
 const reversed=await dialog.boundingBox();expect(Math.abs(reversed!.width-middle!.width)).toBeLessThan(2);expect(Math.abs(reversed!.x-middle!.x)).toBeLessThan(2);
 await dialog.evaluate(el=>el.getAnimations().forEach(a=>a.finish()));
 await page.emulateMedia({reducedMotion:'reduce'});
 await dialog.getByRole('button',{name:'最大化',exact:true}).click();
 expect(await dialog.evaluate(el=>el.getAnimations().filter(a=>a.playState==='running').length)).toBe(0);
 expect(Math.round((await dialog.boundingBox())!.width)).toBe(page.viewportSize()!.width);
});

test('Mermaid opens a maximized preview with zoom, restore and focus return',async({page})=>{
 await prepare(page,'```mermaid\nflowchart LR\n A[输入] --> B[输出]\n```');
 const maximize=page.getByRole('button',{name:'最大化 Mermaid 图表'});
 await expect(page.getByAltText('Mermaid 图表')).toBeVisible();
 await maximize.click();const dialog=page.getByRole('dialog',{name:'Mermaid 图表'});
 await expect(dialog.getByAltText('Mermaid 图表')).toBeVisible();
 await expect.poll(async()=>Math.round((await dialog.boundingBox())!.width)).toBe(page.viewportSize()!.width);
 const original=await dialog.getByAltText('Mermaid 图表').boundingBox();
 await dialog.getByRole('button',{name:'放大',exact:true}).click();
 await expect(dialog.locator('output')).toHaveText('110%');
 const enlarged=await dialog.getByAltText('Mermaid 图表').boundingBox();expect(enlarged!.width/original!.width).toBeCloseTo(1.1,1);
 await dialog.getByRole('button',{name:'缩小',exact:true}).click();await expect(dialog.locator('output')).toHaveText('100%');
 await dialog.getByRole('button',{name:'放大',exact:true}).click();await dialog.getByRole('button',{name:'还原尺寸',exact:true}).click();await expect(dialog.locator('output')).toHaveText('100%');
 await page.evaluate(()=>{document.documentElement.dataset.theme='dark';});
 await page.screenshot({path:'test-results/mermaid-maximized.png'});
 await expect(dialog.getByRole('button',{name:'退出最大化',exact:true})).toHaveCount(0);
 await expect(dialog.getByRole('button',{name:'最大化',exact:true})).toHaveCount(0);
 const fit=await dialog.locator('.artifact-preview-body').evaluate(el=>({width:el.clientWidth,height:el.clientHeight,scrollWidth:el.scrollWidth,scrollHeight:el.scrollHeight}));
 expect(fit.scrollWidth).toBeLessThanOrEqual(fit.width+1);expect(fit.scrollHeight).toBeLessThanOrEqual(fit.height+1);
 await page.setViewportSize({width:800,height:600});
 await expect.poll(()=>dialog.locator('.artifact-preview-content').evaluate(el=>Math.round(el.getBoundingClientRect().width))).toBe(752);
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(maximize).toBeFocused();
 await expect(page.getByAltText('Mermaid 图表')).toBeVisible();
});

test('nested Mermaid preview isolates document zoom and returns to the parent modal',async({page})=>{
 await prepare(page,'文档已生成');
 await page.evaluate(()=>{
  const run=(window as any).__demoRun;run.status='completed';run.approvals=[];
  run.artifacts=[{id:'nested',turnKey:'u',kind:'delivery',name:'nested.md',path:'/fixture/nested.md',size:100}];
  (window as any).desktop.accessArtifact=async()=>({name:'nested.md',text:'# 嵌套预览\n\n'+('文档正文。\n\n'.repeat(12))+'```mermaid\nflowchart LR\n A[输入] --> B[输出]\n```\n\n'+('后续内容。\n\n'.repeat(20))});
  (window as any).__emit();
 });
 const eye=page.getByRole('button',{name:'预览 nested.md',exact:true});await eye.click();
 const parent=page.locator('dialog').filter({has:page.getByRole('heading',{name:'nested.md',exact:true})});
 await parent.getByRole('button',{name:'最大化',exact:true}).click();
 for(const zoom of [150,200]){
  for(let i=0;i<5;i++)await parent.getByRole('button',{name:'放大',exact:true}).click();
  await expect(parent.locator('output')).toHaveText(zoom+'%');
  const trigger=parent.getByRole('button',{name:'最大化 Mermaid 图表'});await trigger.scrollIntoViewIfNeeded();
  const scroll=await parent.locator('.artifact-preview-body').evaluate(el=>el.scrollTop);
  await trigger.click();const child=page.getByRole('dialog',{name:'Mermaid 图表',exact:true});
  await expect(child.getByAltText('Mermaid 图表')).toBeVisible();await expect(child.locator('output')).toHaveText('100%');
  expect(await child.evaluate(el=>el.parentElement===document.body)).toBe(true);
  for(const viewport of [{width:1240,height:840},{width:800,height:600}]){
   await page.setViewportSize(viewport);
   const bounds=await child.boundingBox();expect(Math.round(bounds!.width)).toBe(viewport.width);expect(Math.round(bounds!.height)).toBe(viewport.height);
   for(const name of ['放大','还原尺寸','关闭']){const button=await child.getByRole('button',{name,exact:true}).boundingBox();expect(button!.x).toBeGreaterThanOrEqual(0);expect(button!.x+button!.width).toBeLessThanOrEqual(viewport.width);expect(button!.y+button!.height).toBeLessThanOrEqual(viewport.height);}
  }
  await child.getByRole('button',{name:'放大',exact:true}).click();await child.getByRole('button',{name:'还原尺寸',exact:true}).click();await expect(child.locator('output')).toHaveText('100%');
  await page.setViewportSize({width:1240,height:840});
  if(zoom===150)await page.keyboard.press('Escape');else await child.getByRole('button',{name:'关闭',exact:true}).click();
  await expect(child).toHaveCount(0);await expect(parent).toBeVisible();await expect(parent.locator('output')).toHaveText(zoom+'%');await expect(trigger).toBeFocused();
  expect(Math.abs(await parent.locator('.artifact-preview-body').evaluate(el=>el.scrollTop)-scroll)).toBeLessThan(3);
 }
 await page.keyboard.press('Escape');await expect(parent).toHaveCount(0);await expect(eye).toBeFocused();
});

test('turn file changes open a readonly panel with text diff and Office status',async({page})=>{
 await prepare(page,'文件已更新');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='completed';w.__demoRun.approvals=[];w.__demoRun.fileChanges=[{turnKey:'u',files:[{id:'md',path:'README.md',status:'modified',additions:1,deletions:1,hunks:[{oldStart:1,oldLines:1,newStart:1,newLines:1,lines:['-old heading','+new heading']}]},{id:'xlsx',path:'report.xlsx',status:'added',reason:'此文件类型仅展示变更状态'},{id:'pptx',path:'slides.pptx',status:'modified',reason:'此文件类型仅展示变更状态'}]}];w.__demoRun.tools.push({id:'writes',turnKey:'u',type:'fileChange',label:'文件变更',status:'completed',detail:JSON.stringify(['README.md','report.xlsx','slides.pptx'].map(path=>({path,kind:'update'})))});w.__emit();});
 await page.getByRole('button',{name:'查看本轮变更',exact:true}).click();
 const panel=page.getByRole('complementary',{name:'本轮文件变更'});
 await expect(panel).toBeVisible();
 await panel.getByRole('button').filter({hasText:'README.md'}).click();
 await expect(panel.locator('.addition')).toContainText('+new heading');await expect(panel.locator('.deletion')).toContainText('-old heading');
 await panel.getByRole('button').filter({hasText:'report.xlsx'}).click();
 await expect(panel).toContainText('此文件类型仅展示变更状态');
 await expect(panel.getByRole('button').filter({hasText:'slides.pptx'})).toContainText('已修改');
 await panel.getByRole('button',{name:'展开面板'}).click();await expect(panel).toHaveClass(/expanded/);
 await page.setViewportSize({width:800,height:600});
 const close=panel.getByRole('button',{name:'关闭变更面板'});const rect=await close.boundingBox();expect(rect!.x+rect!.width).toBeLessThanOrEqual(800);
 await close.click();await expect(panel).toBeHidden();await expect(page.getByRole('textbox',{name:'继续对话'})).toBeVisible();
});

test('finished turns expose copy, optional skills and their own model',async({page})=>{
 await prepare(page,'第一轮回答');
 await expect(page.locator('.turn-actions')).toHaveCount(0);
 await page.evaluate(()=>{
  const w=window as any;const run=w.__demoRun;
  run.messages[0].model='first-model';
  run.messages[0].skills=[{id:'writing',name:'写作',description:'写作技能',version:1,body:'整理内容',hash:'fixture',path:'/fixture'}];
  run.messages.push({id:'u2',role:'user',text:'继续',model:'second-model'},{id:'a2',role:'assistant',text:'第二轮回答'});
  run.model='second-model';run.status='completed';run.approvals=[];w.__emit();
 });
 const actions=page.locator('.turn-actions');await expect(actions).toHaveCount(2);
 await expect(actions.first()).toContainText('first-model');await expect(actions.last()).toContainText('second-model');
 await expect(actions.last().getByRole('button',{name:'skills'})).toHaveCount(0);
 await actions.first().getByRole('button',{name:'拷贝',exact:true}).click();
 expect(await page.evaluate(()=>(window as any).__copiedText)).toBe('第一轮回答');
 await actions.first().getByRole('button',{name:'技能 1'}).click();
 await expect(page.getByRole('dialog')).toContainText('写作');
 await page.keyboard.press('Escape');
 await actions.last().getByRole('button',{name:'second-model'}).click();
 await expect(page.getByRole('dialog')).toContainText('second-model');
 await page.keyboard.press('Escape');
 await page.screenshot({path:'test-results/turn-actions.png'});
});

test('archive confirmation stays usable while another task waits for approval',async({page})=>{
 await prepare(page,'等待审批');
 await page.evaluate(()=>{
  const w=window as any;
  const other={...structuredClone(w.__demoRun),id:'other',title:'待归档任务',status:'completed',approvals:[]};
  w.__archiveFails=true;
  w.desktop.editRun=async(input:any)=>{
   if(w.__archiveFails)throw new Error('保存失败，请重试');
   w.__archiveInput=input;other.archivedAt=new Date().toISOString();
   return [structuredClone(w.__demoRun),other].map(run=>({...run,messages:[],tools:[],approvals:[],summaryOnly:true}));
  };
  w.desktop.listRuns=async()=>[structuredClone(w.__demoRun),other];
  // Feed the second task through the same subscription used for runtime updates.
  const original=w.__demoRun;w.__demoRun=other;
  // The fixture emitter closes over its run; temporarily replace its fields instead.
  const saved=structuredClone(original);Object.assign(original,other);w.__emit();Object.assign(original,saved);w.__demoRun=original;
 });
 await page.getByRole('button',{name:'管理任务：待归档任务',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'管理任务'});
 await dialog.getByRole('button',{name:'归档任务',exact:true}).click();
 await dialog.getByRole('button',{name:'确认归档任务',exact:true}).click();
 await expect(dialog.getByRole('alert')).toHaveText('保存失败，请重试');
 await page.evaluate(()=>{(window as any).__archiveFails=false;});
 await dialog.getByRole('button',{name:'确认归档任务',exact:true}).click();
 await expect(dialog).toHaveCount(0);
 await expect(page.getByRole('button',{name:'管理任务：待归档任务',exact:true})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'批准本次',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>(window as any).__archiveInput)).toEqual({id:'other',archived:true});
});

test('standalone Office delivery previews use a scoped artifact and keep controls outside zoom',async({page})=>{
 await prepare(page,'表格已生成');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='completed';w.__demoRun.approvals=[];w.__demoRun.artifacts=[{id:'sheet',turnKey:'u',kind:'delivery',path:'/fixture/book.xlsx',name:'book.xlsx',size:2048,modifiedAt:'2026-09-24'}];w.desktop.projectFiles={context:async(input:any)=>{w.__officeContext=input;return {root:'/fixture',baseUrl:'atelier-preview://fixture/',artifactPath:'book.xlsx'};},read:async()=>({path:'book.xlsx',name:'book.xlsx',kind:'spreadsheet',size:2048,version:'v1',truncated:false}),office:async()=>({version:'v1',asset:'fixture',kind:'spreadsheet',truncated:false,sheets:[{name:'Overview',columns:2,rows:[['Name','Value'],['Alpha','42']],truncated:false}]})};w.__emit();});
 const previewStarted=Date.now();await page.getByRole('button',{name:'预览 book.xlsx',exact:true}).click();const dialog=page.getByRole('dialog',{name:'book.xlsx',exact:true});await expect(dialog.getByRole('table',{name:'Overview'})).toContainText('Alpha',{timeout:15000});await test.info().attach('office-preview-timing',{body:JSON.stringify({readyMs:Date.now()-previewStarted}),contentType:'application/json'});
 expect(await page.evaluate(()=>(window as any).__officeContext)).toEqual({runId:'demo',artifactId:'sheet'});
 await dialog.getByRole('button',{name:'最大化',exact:true}).click();await expect(dialog.getByRole('button',{name:'放大',exact:true})).toHaveCount(0);await expect(dialog.getByRole('button',{name:'刷新文件',exact:true})).toBeVisible();await dialog.getByRole('button',{name:'关闭',exact:true}).click();await expect(dialog).toHaveCount(0);
});

test('parallel streaming keeps sidebar order and selection stable after pointer leaves',async({page})=>{
 await page.addInitScript(()=>{
  const make=(id:string,startedAt:string)=>({id,title:'并行任务 '+id,model:'fixture',baseUrl:'http://127.0.0.1/v1',cwd:'/fixture/'+id,createdAt:startedAt,updatedAt:startedAt,status:'running',error:'',tools:[],approvals:[],messages:[{id:'u'+id,role:'user',text:'问题 '+id,timing:{startedAt}},{id:'a'+id,role:'assistant',phase:'commentary',text:'处理中'}]});
  const runs=[make('A','2026-09-24T00:00:00Z'),make('B','2026-09-24T00:01:00Z')];
  let emit:any;const w=window as any;
  w.__stream=(id:string,index:number)=>{const run=runs.find(r=>r.id===id)!;run.updatedAt=new Date(Date.UTC(2026,8,24,0,2,index)).toISOString();run.messages[1].text+='更新';emit(structuredClone(run));};
  sessionStorage.setItem('atelier.active-view.v1',JSON.stringify({page:'home',activeGroup:'chats'}));
  w.desktop={getProvider:async()=>({configured:true,model:'fixture',baseUrl:runs[0].baseUrl}),getDevice:async()=>({mode:'desktop'}),readWorkspace:async()=>({language:'zh-CN',layoutMode:'classic',tasks:[],projects:[],theme:'light'}),listRuns:async()=>structuredClone(runs),onRun:(fn:any)=>{emit=fn;return()=>{};},onCommand:()=>()=>{},saveWorkspace:async()=>{}};
 });
 await page.goto('/');
 const rows=page.locator('.tree-task > button:first-child');
 await expect(rows).toHaveCount(2);
 const initial=await rows.allTextContents();
 for(const selected of ['A','B']){
  await rows.filter({hasText:'并行任务 '+selected}).click();await page.mouse.move(1000,50);
  const row=page.locator('.tree-task.selected');const top=(await row.boundingBox())!.y;
  for(let index=0;index<6;index++){
   await page.evaluate(({id,index})=>(window as any).__stream(id,index),{id:index%2?'B':'A',index});
   await expect(rows).toHaveText(initial);
   await expect(row).toHaveCount(1);await expect(row).toContainText('并行任务 '+selected);
   await expect(row.locator('button').first()).toHaveAttribute('aria-current','page');
   expect((await row.boundingBox())!.y).toBe(top);
  }
 }
});

test('sidebar peer categories toggle without changing the current chat',async({page})=>{
 await prepare(page,'保持当前任务');
 await page.getByRole('button',{name:'隐藏侧栏',exact:true}).click();
 await expect(page.locator('#workspace-sidebar')).toHaveAttribute('aria-hidden','true');
 await expect.poll(async()=>{const box=await page.locator('#workspace-sidebar').boundingBox();return box!.x+box!.width;}).toBeLessThanOrEqual(0);
 await expect.poll(async()=>(await page.locator('.main-shell').boundingBox())!.width).toBeGreaterThan(1000);
 await expect(page.getByRole('textbox',{name:'继续对话'})).toBeVisible();
 await page.getByRole('button',{name:'显示侧栏',exact:true}).click();
 await expect(page.locator('#workspace-sidebar')).toBeVisible();
 await expect.poll(async()=>Math.round((await page.locator('#workspace-sidebar').boundingBox())!.width)).toBe(256);
 const navigation=page.getByRole('navigation',{name:'分组导航'});
 for(const name of ['项目','任务','协作工作平台','扩展'])await expect(navigation.getByRole('button',{name,exact:true})).toBeVisible();
 // Never-visited categories must not mount their trees and layout effects.
 await expect(page.locator('.workspace-navigation > [data-slot="sidebar-group"]')).toHaveCount(1);
 await page.screenshot({path:'test-results/task-sidebar.png'});
 for(const name of ['项目','任务','项目','任务']){
  const group=navigation.getByRole('button',{name,exact:true});
  await group.click();await expect(group).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.workspace-navigation > [data-slot="sidebar-group"]:visible')).toHaveCount(1);
  await expect(navigation.locator('[aria-pressed=true]')).toHaveCount(1);
  await expect(page.locator('[data-slot=message][data-align=start]')).toContainText('保持当前任务');
  await expect(page.getByRole('textbox',{name:'继续对话'})).toBeVisible();
 }
 await expect(page.locator('.tree-task.selected')).toContainText('任务体验验收');
});

test('latest commentary shimmers in place without a running label above the composer',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  document.documentElement.dataset.theme='dark';
  const w=window as any, run=w.__demoRun;
  run.status='running';run.approvals=[];run.messages=run.messages.slice(0,1);
  run.tools=Array.from({length:60},(_,i)=>({id:'read-'+i,turnKey:'u',type:'commandExecution',label:'read file',status:'completed',detail:'done',order:i+1}));
  run.messages.push({id:'progress',role:'assistant',phase:'commentary',text:'正在汇总审查结果。'.repeat(30),turnKey:'u',order:61});
  w.__emit();
 });
 const dockLabel=page.locator('.conversation-dock').getByText('执行中',{exact:true});
 await expect(dockLabel).toHaveCount(0);
 const progress=page.locator('.process-milestone').filter({hasText:'正在汇总审查结果'});
 const prose=progress;
 const animation=()=>prose.evaluate(el=>getComputedStyle(el).animationName);
 await expect.poll(animation).toBe('tw-shimmer');
 await expect(prose).toHaveCSS('background-clip','text');
 expect(await prose.evaluate(el=>el.getBoundingClientRect().height/parseFloat(getComputedStyle(el).lineHeight))).toBeGreaterThan(1);
 const atPhase=async(ms:number)=>{
  await prose.evaluate((el,time)=>{const sweep=el.getAnimations()[0];sweep.pause();sweep.currentTime=time;},ms);
  return prose.screenshot();
 };
 const first=await atPhase(250),middle=await atPhase(1200);
 expect(first.equals(middle)).toBe(false);
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect.poll(animation).toBe('none');
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='waiting';w.__emit();});
 await expect.poll(animation).toBe('none');
});

test('activity and thinking sweeps preserve text, stop on attention and respect reduced motion',async({page})=>{
 await prepare(page,'完成');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='running';r.approvals=[];r.lastEventAt=new Date().toISOString();r.messages=r.messages.slice(0,1);w.__emit();});
 const status=page.locator('.turn-progress-toggle');await expect(status).toContainText('执行中');
 await expect(status.locator('[data-trace-sweeping]')).toHaveCount(0);
 const label=page.locator('.live-trace-activity [data-slot=marker-content]');
 await expect(label).toHaveCSS('animation-name','tw-shimmer');
 // A competing !important background-position can freeze a running animation.
 const atPhase=async(time:number)=>{
  await label.evaluate((el,ms)=>{const animation=el.getAnimations()[0];animation.pause();animation.currentTime=ms;},time);
  return label.screenshot();
 };
 expect((await atPhase(0)).equals(await atPhase(1000))).toBe(false);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages.push({id:'thinking',role:'assistant',kind:'reasoning',reasoningFormat:'text',text:'正在分析输入'});w.__emit();});
 const thinking=page.locator('.process-entry.reasoning [data-slot="trace-line"]'),title=thinking.locator('[data-slot="trace-title"]');
 await expect(title).toContainText('思考中');
 await page.evaluate(()=>document.documentElement.dataset.theme='dark');
 await expect(title).toHaveCSS('animation-name','tw-shimmer');
 await expect(title).toHaveCSS('-webkit-text-fill-color','rgba(0, 0, 0, 0)');
 for(const media of [{reducedMotion:'reduce'},{reducedMotion:'no-preference',forcedColors:'active'}] as const){
  await page.emulateMedia(media);
  await expect(title).toHaveCSS('animation-name','none');
  await expect(title).toHaveCSS('background-image','none');
  expect(await title.evaluate(el=>getComputedStyle(el).webkitTextFillColor)).not.toBe('rgba(0, 0, 0, 0)');
 }
 await page.emulateMedia({forcedColors:'none',reducedMotion:'no-preference'});
 await expect(title).toHaveCSS('animation-name','tw-shimmer');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='waiting';w.__emit();});
 await expect(status).toContainText('等待审批');await expect(page.locator('[data-trace-sweeping]')).toHaveCount(0);await expect(status.locator('[data-slot="spinner"]')).toHaveCount(0);
});

test('finishing a short reply closes the space between the prompt and the duration',async({page})=>{
 await page.setViewportSize({width:1280,height:1000});
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,run=w.__demoRun;
  run.status='running';run.approvals=[];
  run.tools=Array.from({length:6},(_,i)=>({id:'check-'+i,type:'commandExecution',turnKey:'u',order:i+1,label:'check '+i,status:'completed',detail:''}));
  run.messages=[run.messages[0],{id:'conversation:u',role:'assistant',agentRole:'conversation',phase:'commentary',text:'核对日历。\n\n'.repeat(5)},{id:'calendar-result',role:'assistant',order:8,text:'已创建并验证，日历应用也已打开。'}];
  w.__emit();
 });
 const turn=page.locator('[data-turn-id="u"]'),summary=turn.locator('.turn-progress-toggle');
 await expect(turn.locator('.process-panel [data-answer-id="calendar-result"]')).toBeInViewport();
 await expect(turn.locator('[data-answer-id="conversation:u"] p')).toHaveCount(5);
 await page.evaluate(()=>{
  const w=window as any,run=w.__demoRun;
  run.status='completed';run.messages[0].timing={durationMs:28000,outcome:'completed'};
  run.messages.at(-1).phase='final_answer';w.__emit();
 });
 await expect(summary).toHaveAccessibleName(/用时.*28.*秒/);
 const gap=()=>turn.evaluate(el=>el.querySelector('.turn-progress-toggle')!.getBoundingClientRect().top-el.querySelector('[data-slot=bubble-content]')!.getBoundingClientRect().bottom);
 await expect.poll(gap).toBeLessThan(48);
 await summary.click();
 await expect(turn.locator('.process-panel')).toBeVisible();
 await summary.click();
 await expect.poll(gap).toBeLessThan(48);
});

test('a long direct reply keeps its opening in view through completion and delayed Markdown layout',async({page})=>{
 let release!:()=>void;
 const markdownReady=new Promise<void>(resolve=>{release=resolve;});
 await page.route('**/MarkdownContent.tsx*',async route=>{await markdownReady;await route.continue();});
 try{
  await prepare(page,'');
  await page.evaluate(()=>{
   const w=window as any,r=w.__demoRun;
   r.status='running';r.approvals=[];r.messages=[r.messages[0]];w.__emit();
  });
  await expect(page.locator('[data-answer-id]')).toHaveCount(0);
  await page.evaluate(()=>{
   const w=window as any;
   w.__demoRun.messages.push({id:'direct',role:'assistant',agentRole:'conversation',phase:'commentary',text:'### 阅读起点\n\n'+'一段正文。\n\n'.repeat(80)});
   w.__emit();
  });
  const answer=page.locator('[data-answer-id="direct"]');
  const offset=()=>answer.evaluate(el=>el.getBoundingClientRect().top-el.closest('.conversation-scroll')!.getBoundingClientRect().top);
  await expect(answer).toContainText('### 阅读起点');
  const initial=await offset();
  expect(initial).toBeGreaterThanOrEqual(-1);expect(initial).toBeLessThan(await page.locator('.conversation-scroll').evaluate(el=>el.clientHeight-48));
  await page.evaluate(()=>{const w=window as any;w.__demoRun.messages.at(-1).phase='final_answer';w.__demoRun.status='completed';w.__emit();});
  release();
  await expect(answer.getByRole('heading',{name:'阅读起点'})).toBeVisible();
  await page.waitForTimeout(300); // Allow the end-of-turn trace collapse to finish.
  expect(Math.abs(await offset()-initial)).toBeLessThan(2);
  await page.getByRole('button',{name:'回到最新消息'}).click();
  await expect.poll(()=>page.locator('.conversation-scroll').evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(3);
 }finally{release();}
});

test('streamed tool prose keeps its reading position when promoted to the final answer',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='running';r.approvals=[];r.tools=[{id:'tool',type:'commandExecution',label:'cat fixture.txt',status:'completed',turnKey:'u'}];
  r.messages=[r.messages[0],{id:'worker',role:'assistant',text:'文件内容如下。',status:'inProgress'}];w.__emit();
 });
 const prose=page.locator('[data-answer-id="worker"]');
 const offset=()=>prose.evaluate(el=>el.getBoundingClientRect().top-el.closest('.conversation-scroll')!.getBoundingClientRect().top);
 await expect(prose).toContainText('文件内容如下');
 for(const count of [12,35]){
  await page.evaluate(count=>{const w=window as any;w.__demoRun.messages.at(-1).text+='\n\n'+('文件里的一段观察。\n\n').repeat(count);w.__emit();},count);
  await expect(prose).toContainText('文件里的一段观察');
  await page.waitForTimeout(100);
 }
 const before=await offset();
 expect(before).toBeGreaterThanOrEqual(-1);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages.at(-1).text+='结束。';w.__demoRun.messages.at(-1).phase='final_answer';w.__demoRun.status='completed';w.__emit();});
 await expect(prose).toContainText('结束。');
 await page.waitForTimeout(300);
 // Folding can move the paragraph above its old position even at scrollTop=0.
 // Its previous offset is preserved whenever that position is reachable.
 const topmostOffset=await prose.evaluate(el=>{
  const viewport=el.closest('.conversation-scroll')!;
  return el.getBoundingClientRect().top-viewport.getBoundingClientRect().top+viewport.scrollTop;
 });
 expect(Math.abs(await offset()-Math.min(before,topmostOffset))).toBeLessThan(2);
});

for(const resume of ['button','wheel'] as const)test(`message scroller follows output, pauses for reading, and resumes at the latest message via ${resume}`,async({page})=>{
 await prepare(page,('初始回答\n\n').repeat(80));
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='running';run.approvals=[];(window as any).__emit();});
 const viewport=page.locator('.conversation-scroll:visible');
 const distance=()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight);
 await expect.poll(distance).toBeLessThan(3);
 await viewport.hover();await page.mouse.wheel(0,-500);
 await expect.poll(distance).toBeGreaterThan(200);
 const top=await viewport.evaluate(el=>el.scrollTop);
 await page.evaluate(()=>{(window as any).__demoRun.messages.at(-1).text+='\n\n'+('新输出\n\n').repeat(40);(window as any).__emit();});
 await page.waitForTimeout(150);
 expect(Math.abs(await viewport.evaluate(el=>el.scrollTop)-top)).toBeLessThan(3);
 if(resume==='button')await page.getByRole('button',{name:'回到最新消息'}).click();
 else await page.mouse.wheel(0,100000);
 await expect.poll(distance).toBeLessThan(3);
 for(let i=0;i<3;i++){
  await page.evaluate(()=>{(window as any).__demoRun.messages.at(-1).text+='\n\n'+('继续输出\n\n').repeat(20);(window as any).__emit();});
  await expect.poll(distance).toBeLessThan(3);
 }
 // Resuming must not prevent the reader from pausing the next stream again.
 await viewport.hover();await page.mouse.wheel(0,-500);
 await expect.poll(distance).toBeGreaterThan(200);
 const paused=await viewport.evaluate(el=>el.scrollTop);
 await page.evaluate(()=>{(window as any).__demoRun.messages.at(-1).text+='\n\n'+('后续输出\n\n').repeat(20);(window as any).__emit();});
 await expect(viewport).toContainText('后续输出');
 await page.waitForTimeout(200);
 expect(Math.abs(await viewport.evaluate(el=>el.scrollTop)-paused)).toBeLessThan(3);
});

test('tool summaries describe actions while commands and output remain expandable',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='running';run.approvals=[];run.tools=[
 {id:'read',turnKey:'u',type:'commandExecution',label:"/bin/zsh -lc 'cat docs/design.md'",status:'completed',detail:'file contents',commandActions:[{type:'read',name:'design.md',path:'docs/design.md'}]},
 {id:'legacy',turnKey:'u',type:'commandExecution',label:"/bin/zsh -lc 'cat docs/old.md'",status:'completed',detail:'older content'},
 {id:'unknown',turnKey:'u',type:'commandExecution',label:'cat a.md && rm b.md',status:'completed',detail:'mixed commands'},
 {id:'compact',turnKey:'u',type:'contextCompaction',label:'上下文压缩',status:'inProgress',detail:''}
 ];(window as any).__emit();});
 await expect(page.locator('.process-entry.contextCompaction')).toContainText('正在压缩上下文');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.tools.at(-1).status='completed';w.__emit();});
 await expect(page.locator('.process-entry.contextCompaction')).toHaveCount(0);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='completed';w.__emit();});
 await expect(page.locator('.process-panel')).toBeHidden();
 await page.locator('.turn-progress-toggle').click();
 const rows=page.locator('.process-entry.commandExecution');
 await expect(rows.nth(0).locator('[data-slot=trace-collapsible-trigger]')).toContainText('读取文件');
 await expect(rows.nth(0).locator('[data-slot=trace-collapsible-trigger]')).toContainText('design.md');
 await expect(rows.nth(0).locator('[data-slot=trace-collapsible-trigger]')).not.toContainText('/bin/zsh');
 await expect(rows.nth(0).locator('pre').first()).not.toBeVisible();
 await rows.nth(0).locator('[data-slot=trace-collapsible-trigger]').click();
 await expect(rows.nth(0).locator('[data-slot=trace-collapsible-trigger] [data-slot=trace-line]')).toHaveAttribute('title',"/bin/zsh -lc 'cat docs/design.md'");
 await expect(rows.nth(0).locator('pre').last()).toHaveText('file contents');
 await expect(rows.nth(1).locator('[data-slot=trace-collapsible-trigger]')).toContainText('读取文件');
 await expect(rows.nth(2).locator('[data-slot=trace-collapsible-trigger]')).toContainText('cat a.md && rm b.md');
 await expect(page.locator('.process-entry.contextCompaction')).toContainText('上下文已压缩');
});

test('subagent replay shares reasoning, terminal, stack and MCP details with the main transcript',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='completed';r.approvals=[];r.messages=r.messages.slice(0,1);
  r.tools=[{id:'child',type:'analysis',label:'Reviewer',status:'completed',turnKey:'u',detail:'Review complete',nativeActivity:[
   {id:'thought',title:'Reasoning',status:'completed',text:'Preview',textPreview:true,textVersion:'saved'},
   {id:'cmd',title:'/bin/zsh -lc "npm test"',status:'completed',text:'All passed'},
   {id:'error',type:'commandExecution',title:'npm lint',status:'failed',text:'TypeError: bad input\n    at lint (/src/check.js:1:3)'},
   {id:'lookup',type:'mcpToolCall',title:'lookup',status:'completed',text:JSON.stringify({arguments:{query:'index'},result:'found'})},
  ]}];
  w.__activityReads=[];
  w.desktop.getToolText=async(input:any)=>{w.__activityReads.push(input);return {text:'Saved child reasoning',offset:0,total:21,version:'saved'};};
  w.__emit();
 });
 const panel=page.locator('.analysis-agent').first();
 await panel.getByRole('button',{name:/Reviewer/}).click();
 expect(await page.evaluate(()=>(window as any).__activityReads)).toHaveLength(0);
 await panel.getByRole('button',{name:'思考过程'}).click();
 const reasoning=panel.getByRole('region',{name:'思考过程'});
 await expect(reasoning).toHaveText('Saved child reasoning');
 await expect(reasoning).toHaveCSS('overscroll-behavior-y','auto');
 expect(await page.evaluate(()=>(window as any).__activityReads[0])).toMatchObject({id:'demo',toolId:'child',activityId:'thought'});
 await panel.getByRole('button',{name:/已运行.*npm test/}).click();
 await expect(panel.locator('[data-slot=terminal] [aria-label="工具输出"]')).toHaveText('All passed');
 await panel.getByRole('button',{name:/npm lint/}).click();
 await expect(panel.locator('pre[aria-label="错误调用栈"]')).toContainText('/src/check.js:1:3');
 await panel.getByRole('button',{name:/lookup/}).click();
 await expect(panel.getByLabel('工具输入',{exact:true})).toContainText('index');
 await expect(panel.getByText('found',{exact:true})).toBeVisible();
});

test('wheel over reasoning scrolls the chat for short text and at both boundaries of long text',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  const paragraph='Reading the conversation.\n\n'.repeat(100);
  r.status='interrupted';r.approvals=[];r.tools=[];
  r.messages=[
   {id:'u',role:'user',text:'Check progress'},
   {id:'before',role:'assistant',phase:'commentary',text:paragraph,order:1},
   {id:'thought',role:'assistant',kind:'reasoning',text:'Short thought',order:2},
   {id:'after',role:'assistant',phase:'commentary',text:paragraph,order:3},
  ];
  w.__emit();
 });
 await expect(page.locator('.process-panel')).toBeHidden();
 await page.locator('.turn-progress-toggle').click();
 await page.locator('.reasoning [data-slot=trace-collapsible-trigger]').click();
 const thought=page.locator('.thinking-window'),chat=page.locator('.conversation-scroll:visible');
 const chatTop=()=>chat.evaluate(el=>el.scrollTop);
 const centerThought=async()=>{
  await thought.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await thought.hover();
 };
 await centerThought();
 const start=await chatTop();
 await page.mouse.wheel(0,100);
 await expect.poll(chatTop).toBeGreaterThan(start+50);
 await page.evaluate(()=>{
  const w=window as any;w.__demoRun.messages[2].text='Long thought\n'.repeat(100);w.__emit();
 });
 await expect.poll(()=>thought.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeGreaterThan(300);
 await centerThought();
 const baseline=await chatTop();
 await thought.evaluate(el=>{el.scrollTop=200;});
 await page.mouse.wheel(0,-80);
 await expect.poll(()=>thought.evaluate(el=>el.scrollTop)).toBeLessThan(190);
 expect(await chatTop()).toBe(baseline);
 await thought.evaluate(el=>{el.scrollTop=0;});
 await page.mouse.wheel(0,-100);
 await expect.poll(chatTop).toBeLessThan(baseline-50);
 await centerThought();
 await thought.evaluate(el=>{el.scrollTop=el.scrollHeight;});
 const end=await chatTop();
 await page.mouse.wheel(0,100);
 await expect.poll(chatTop).toBeGreaterThan(end+50);
});

test('thinking follows rapid output and hidden updates, but respects reading older lines',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='running';run.approvals=[];run.messages=[{id:'u',role:'user',text:'分析任务'},{id:'r',role:'assistant',kind:'reasoning',text:('分析内容\n').repeat(80)}];(window as any).__emit();});
 await page.locator('.reasoning [data-slot=trace-collapsible-trigger]').click();
 const thinking=page.locator('.thinking-window');
 const distance=()=>thinking.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight);
 await expect.poll(distance).toBeLessThan(2);
 for(let i=0;i<5;i++)await page.evaluate(()=>{(window as any).__demoRun.messages[1].text+=('新分析\n').repeat(30);(window as any).__emit();});
 await expect.poll(distance).toBeLessThan(2);
 await page.getByRole('button',{name:/新建任务/}).first().click();
 await expect(thinking).not.toBeVisible();
 await page.evaluate(()=>{(window as any).__demoRun.messages[1].text+=('后台分析\n').repeat(80);(window as any).__emit();});
 await page.locator('.tree-task > button:first-child').filter({hasText:'任务体验验收'}).click();
 await expect.poll(distance).toBeLessThan(2);
 await thinking.evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll',{bubbles:true}));});
 await page.evaluate(()=>{(window as any).__demoRun.messages[1].text+=('继续分析\n').repeat(30);(window as any).__emit();});
 await expect.poll(()=>thinking.evaluate(el=>el.scrollTop)).toBe(0);
 await thinking.evaluate(el=>{el.scrollTop=el.scrollHeight;el.dispatchEvent(new Event('scroll',{bubbles:true}));});
 await page.evaluate(()=>{(window as any).__demoRun.messages[1].text+=('恢复跟随\n').repeat(30);(window as any).__emit();});
 await expect.poll(distance).toBeLessThan(2);
 await page.locator('.turn-progress-toggle').click();await page.locator('.turn-progress-toggle').click();
 await expect.poll(distance).toBeLessThan(2);
});

test('questionnaire preserves answers across steps and failed submissions',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.approvals=[];run.questions=[{id:'multi',blocking:true,questions:[{id:'audience',question:'面向谁？',options:[{label:'设计师',description:'设计工作'}]},{id:'detail',question:'补充要求？'},{id:'secret',question:'私密答案？',isSecret:true}]}];(window as any).__attempts=0;(window as any).desktop.answerRun=async(value:any)=>{(window as any).__attempts++;if((window as any).__attempts===1)throw new Error('提交失败，请重试');(window as any).__answer=value;run.questions=[];(window as any).__emit();};(window as any).__emit();});
 const form=page.getByRole('form',{name:'任务澄清'});
 await expect(form).toContainText('问题 1 / 3');
 await expect(form.getByRole('button',{name:'下一题'})).toBeDisabled();
 await form.getByRole('radio',{name:'设计师 设计工作'}).check();
 await form.getByRole('button',{name:'下一题'}).click();
 await expect(form).toContainText('问题 2 / 3');
 await expect(form.getByLabel('面向谁？')).not.toBeVisible();
 await form.getByLabel('补充要求？').fill('保留现有数据');
 await form.getByRole('button',{name:'上一题'}).click();
 await expect(form.getByRole('radio')).toBeChecked();
 await form.getByLabel('面向谁？').fill('产品经理');
 await form.getByRole('button',{name:'下一题'}).click();
 await expect(form.getByLabel('补充要求？')).toHaveValue('保留现有数据');
 await form.getByRole('button',{name:'下一题'}).click();
 await expect(form.getByLabel('私密答案？')).toHaveAttribute('type','password');
 await form.getByLabel('私密答案？').fill('private-value');
 expect(await page.evaluate(()=>(window as any).__attempts)).toBe(0);
 await form.getByRole('button',{name:'提交回答'}).click();
 await expect(form.getByRole('alert')).toContainText('提交失败');
 await expect(form.getByLabel('私密答案？')).toHaveValue('private-value');
 await page.screenshot({path:'test-results/questionnaire-multi.png'});
 await form.getByRole('button',{name:'提交回答'}).click();
 await expect(form).toHaveCount(0);
 expect(await page.evaluate(()=>(window as any).__answer.answers)).toEqual({audience:'产品经理',detail:'保留现有数据',secret:'private-value'});
});

test('task header exposes directory and permissions in a compact popover',async({page})=>{
 await prepare(page,'完成');
 const trigger=page.getByRole('button',{name:'项目信息：fixture',exact:true});
 await expect(trigger).toHaveAttribute('title','fixture');
 await expect(page.locator('.conversation-scope')).toHaveCount(0);
 await trigger.click();
 const card=page.getByRole('region',{name:'项目信息',exact:true});
 await expect(card).toBeVisible();await expect(card).toContainText('/fixture');await expect(card).toContainText('默认权限');
 await page.keyboard.press('Escape');await expect(card).not.toBeVisible();
});

test('long history shares one forms subscription and preserves expanded state offscreen',async({page})=>{
 await prepare(page,'完成');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;r.status='completed';r.approvals=[];
  r.messages=Array.from({length:60},(_,i)=>[{id:`u${i}`,role:'user',text:`历史问题 ${i}`},{id:`r${i}`,role:'assistant',kind:'reasoning',status:'completed',text:'保留展开内容'},{id:`a${i}`,role:'assistant',phase:'final_answer',text:'回答内容。'.repeat(50)}]).flat();w.__emit();
 });
 const navigation=page.getByRole('navigation',{name:'对话轮次导航'});
 await expect(navigation.getByRole('button',{name:/^第 60 轮：/})).toBeVisible();
 await expect.poll(()=>page.locator('[data-turn-id]').count()).toBeLessThan(24);
 const first=page.locator('[data-turn-id="u0"]'),toggle=first.locator('.turn-progress-toggle');
 await clickTurn(navigation,1);await toggle.click();await expect(toggle).toHaveAttribute('aria-expanded','true');
 const before=await page.evaluate(()=>(window as any).__formReads);
 await clickTurn(navigation,60);
 await expect(first).toHaveCount(0);
 await page.evaluate(()=>(window as any).__formsChanged());
 await expect.poll(()=>page.evaluate(()=>(window as any).__formReads)).toBe(before+1);
 expect(await page.evaluate(()=>(window as any).__formSubscriptions)).toBe(1);
 await clickTurn(navigation,1);await expect(toggle).toHaveAttribute('aria-expanded','true');
});

test('terminal approval copies exact commands and retains failed decisions for retry',async({page})=>{
 await prepare(page,'等待授权');
 const card=page.getByRole('region',{name:'执行授权'});
 await card.getByRole('button',{name:'复制命令'}).click();expect(await page.evaluate(()=>(window as any).__copiedText)).toBe('echo approved');
 await card.getByRole('button',{name:'查看请求详情'}).click();const details=card.getByRole('region',{name:'授权请求详情'});await expect(details).toContainText('echo approved');await expect(details).toContainText('不会开启完全访问');await expect(page.getByRole('dialog')).toHaveCount(0);await card.getByRole('button',{name:'收起请求详情'}).click();
 await page.evaluate(()=>{const w=window as any;w.__originalApprove=w.desktop.approveRun;w.__approvalCalls=0;w.desktop.approveRun=()=>{w.__approvalCalls++;return new Promise((resolve,reject)=>{w.__rejectApproval=reject;});};});
 await card.getByRole('button',{name:'拒绝',exact:true}).click();await expect(card.getByRole('button',{name:'正在拒绝…'})).toBeDisabled();await expect(card.getByRole('button',{name:'批准本次'})).toBeDisabled();expect(await page.evaluate(()=>(window as any).__approvalCalls)).toBe(1);
 await page.evaluate(()=>(window as any).__rejectApproval(new Error('连接暂时中断')));await expect(card.getByRole('alert')).toContainText('连接暂时中断');await expect(card.getByRole('button',{name:'拒绝',exact:true})).toBeEnabled();
 await page.setViewportSize({width:760,height:600});await page.screenshot({path:'test-results/terminal-approval.png'});
 await page.evaluate(()=>(window as any).desktop.approveRun=(window as any).__originalApprove);await card.getByRole('button',{name:'批准本次'}).click();await expect(card).toHaveCount(0);expect(await page.evaluate(()=>(window as any).__decision.decision)).toBe('accept');
});


test('transcript keeps long tool metadata and reply typography readable in narrow and dark views',async({page})=>{
 await prepare(page,'**重点内容** 和普通正文。');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='running';run.approvals=[];run.tools=[{id:'long',turnKey:'u',type:'commandExecution',label:'node scripts/verify-cross-platform-build-and-extension-contracts.mjs --platform windows,macos,linux',status:'inProgress',detail:'Checking contracts…\n'+ 'output '.repeat(180)}];(window as any).__emit();});
 const reply=page.getByRole('article',{name:'助手消息'});
 const strong=reply.locator('strong');
 expect(await strong.evaluate(el=>getComputedStyle(el).fontSize)).toBe(await strong.evaluate(el=>getComputedStyle(el.parentElement!).fontSize));
 const row=page.locator('.process-entry.commandExecution');
 await expect(row.locator('[data-slot=trace-collapsible-trigger]')).toHaveAttribute('aria-expanded','false');
 await row.locator('[data-slot=trace-collapsible-trigger]').click();
 await expect(row.locator('[data-slot=trace-collapsible-trigger]')).toHaveAttribute('aria-expanded','true');
 await expect(row.getByLabel('工具输出',{exact:true})).toBeVisible();
 for(const width of [1240,640]){
  await page.setViewportSize({width,height:840});
  await row.scrollIntoViewIfNeeded();
  const boxes=await row.locator('[data-slot=trace-collapsible-trigger]').evaluate(el=>{const title=el.querySelector('.activity-tool-title')!.getBoundingClientRect();const status=el.querySelector('.activity-tool-status')!.getBoundingClientRect();return {right:title.right,left:status.left,overflow:el.scrollWidth-el.clientWidth};});
  expect(boxes.right).toBeLessThanOrEqual(boxes.left);expect(boxes.overflow).toBeLessThanOrEqual(1);
  await expect(page.locator('.run-activity')).toHaveCount(0);
  await page.screenshot({path:'test-results/chat-layout-'+width+'.png'});
 }
 await page.evaluate(()=>{document.documentElement.dataset.theme='dark';document.documentElement.classList.add('dark');});
 await page.screenshot({path:'test-results/chat-layout-dark.png'});
 await row.locator('[data-slot=trace-collapsible-trigger]').focus();await page.keyboard.press('Enter');
 await expect(row.getByLabel('工具输出',{exact:true})).not.toBeVisible();
});

test('reconciled forms replace stale local errors with the confirmed submission result',async({page})=>{
 await prepare(page,'请核实提交结果。');
 await page.evaluate(()=>{
  const flow={id:'recovery',runId:'demo',turnKey:'u',revision:1,status:'unknown',step:0,error:'提交未完成：INTERNAL',drafts:{main:{amount:'1280'}},template:{title:'报销申请',steps:[{id:'main',title:'费用',fields:[{name:'amount',label:'金额',type:'text'}]}],submit:{label:'提交'}}};
  (window as any).__recovery=flow;
  (window as any).desktop.forms.list=async()=>[structuredClone(flow)];
  (window as any).desktop.forms.action=async()=>{throw Error('暂时无法连接');};
  (window as any).__formsChanged();
 });
 const card=page.getByLabel('报销申请',{exact:true});
 await expect(card.getByRole('alert')).toContainText('INTERNAL');
 // The shared authorization surface can be dismissed to work with transcript forms.
 await page.getByRole('region',{name:'处理任务请求',exact:true}).getByRole('button',{name:'收起请求',exact:true}).click();
 await card.getByRole('button',{name:'核实提交结果'}).click();
 await expect(card.getByRole('alert')).toContainText('暂时无法连接');
 await page.evaluate(()=>{const f=(window as any).__recovery;f.revision++;f.status='completed';delete f.error;f.results={main:{claimId:'CL-001',amount:'1280.00'}};(window as any).__formsChanged();});
 await expect(card.getByRole('alert')).toHaveCount(0);
 await expect(card.getByRole('region',{name:'提交结果'})).toContainText('CL-001');
 await expect(card.getByRole('button',{name:'核实提交结果'})).toHaveCount(0);
});

test('running summary exposes failures without overriding a manually folded process',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='running';run.approvals=[];run.messages=run.messages.slice(0,1);run.plans=[{turnKey:'u',explanation:'执行计划',steps:[{step:'读取资料',status:'completed'},{step:'生成报告',status:'inProgress'}]}];run.tools=[{id:'report',turnKey:'u',type:'commandExecution',label:'python report.py',status:'inProgress',detail:'Generating report'}];(window as any).__emit();});
 await expect(page.locator('.turn-progress-toggle')).toContainText('生成报告');await expect(page.locator('.turn-progress-toggle')).toContainText('1/2');await expect(page.locator('.process-panel')).toBeVisible();
 await page.locator('.turn-progress-toggle').click();await expect(page.locator('.process-panel')).toBeHidden();
 await page.evaluate(()=>{(window as any).__demoRun.tools[0].status='failed';(window as any).__demoRun.tools[0].detail='Report generation failed';(window as any).__emit();});
 await expect(page.locator('.process-panel')).toHaveCount(0);await expect(page.locator('.turn-progress-toggle')).toHaveAttribute('aria-expanded','false');
 await expect(page.locator('.turn-progress-toggle [data-slot=trace-line]')).toHaveAttribute('data-status','error');
 await page.locator('.turn-progress-toggle').click();
 await page.locator('.process-entry.commandExecution [data-slot=trace-collapsible-trigger]').click();await expect(page.locator('.process-panel')).toContainText('Report generation failed');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='completed';(window as any).__emit();});
 await expect(page.locator('.process-panel')).toBeHidden();await expect(page.locator('.turn-progress-toggle')).toHaveAttribute('aria-expanded','false');
 await page.locator('.turn-progress-toggle').click();await expect(page.locator('.process-panel')).toBeVisible();
 await page.evaluate(()=>{(window as any).__emit();});
 await expect(page.locator('.turn-progress-toggle')).toHaveAttribute('aria-expanded','true');
});

test('queued execution follows application language',async({page})=>{
 await prepare(page);
 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByLabel('界面语言').selectOption('en');await page.getByRole('button',{name:'Back to app',exact:true}).click();
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='preparing';run.queued=true;run.approvals=[];(window as any).__emit();});
 await expect(page.locator('p[role=status]').filter({hasText:/^Queued$/})).toBeVisible();
 await page.evaluate(()=>{const w=window as any;w.__demoRun.queueReason={kind:'workspace',tasks:['Build package']};w.__emit();});
 await expect(page.getByText('Queued · Waiting for the working directory · Build package',{exact:true})).toBeVisible();
});

test('project execution status and empty description are translated',async({page})=>{
 await prepare(page);
 await page.addInitScript(()=>{const api=(window as any).desktop;api.readWorkspace=async()=>({layoutMode:'classic',theme:'light',language:'en',tasks:[],projects:[{id:'p',name:'Demo',path:'/fixture',createdAt:new Date().toISOString()}]});const run=(window as any).__demoRun;run.projectId='p';run.status='completed';run.approvals=[];});
 await page.reload();await page.getByRole('navigation',{name:'Navigation groups'}).getByRole('button',{name:'Project',exact:true}).click();await page.locator('.project-tree-name').click();
 await expect(page.locator('.project-task-list small')).toHaveText('Turn ended');
 await expect(page.locator('.page-description')).toHaveText('Add a description to share context across project tasks.');
});

test('approval card keeps command and decisions readable across themes and narrow layouts',async({page})=>{
 await prepare(page,'等待审批');const card=page.getByRole('region',{name:'执行授权'});
 await expect(card).toContainText('允许执行此命令？');await page.screenshot({path:'test-results/approval-light.png'});
 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByLabel('界面语言').selectOption('en');await page.getByRole('button',{name:'Dark',exact:true}).click();await page.getByRole('button',{name:'Back to app',exact:true}).click();
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.approvals[0].detail=JSON.stringify({command:'node scripts/check-project-and-extension-permissions.mjs --directory /a/very/long/project/path --verbose',cwd:'/a/very/long/project/path/with/additional/nested/directories',reason:'Review the project permissions before continuing.'});(window as any).__emit();});
 await page.setViewportSize({width:640,height:800});const englishCard=page.getByRole('region',{name:'Execution approval'});
 await expect(englishCard).toContainText('Allow this command to run?');await expect(englishCard.getByRole('button',{name:'Approve once',exact:true})).toBeVisible();
 expect(await englishCard.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);await page.screenshot({path:'test-results/approval-english-dark.png'});
 await page.setViewportSize({width:360,height:740});await expect(englishCard.getByRole('button',{name:'Approve once',exact:true})).toBeVisible();expect(await englishCard.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.approvals[0].method='item/fileChange/requestApproval';run.approvals[0].detail='{}';(window as any).__emit();});await expect(englishCard).toContainText('Allow file changes?');
});

test('Trace history preserves tool disclosure and isolates terminal and markdown styles',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>{const r=(window as any).__demoRun;r.status='running';r.approvals=[];r.messages=[{id:'u',role:'user',text:'检查过程'},{id:'p',role:'assistant',phase:'commentary',text:'## 步骤\n\n**检查**\n\n- 项目\n\n> 引用',order:1}];r.tools=[{id:'tool',turnKey:'u',type:'commandExecution',label:'node check.js',status:'inProgress',detail:'first output',order:2}];(window as any).__emit();});
 const entry=page.locator('.process-entry.commandExecution');
 await expect(entry.getByLabel('工具输出',{exact:true})).toHaveCount(0);
 await entry.locator('[data-slot=trace-collapsible-trigger]').click();
 await expect(entry.getByLabel('工具输出',{exact:true})).toBeVisible();
 await expect(entry.locator('[data-slot=code-block]')).toHaveCount(1);
 await entry.locator('[data-slot=trace-collapsible-trigger]').click();
 await page.evaluate(()=>{(window as any).__demoRun.tools[0].detail+='\nnext output';(window as any).__emit();});
 await expect(entry.getByLabel('工具输出',{exact:true})).toBeHidden();
 await entry.locator('[data-slot=trace-collapsible-trigger]').click();
 await page.locator('.turn-progress-toggle').click();await expect(entry.getByLabel('工具输出',{exact:true})).toBeHidden();
 await page.locator('.turn-progress-toggle').click();await expect(entry.getByLabel('工具输出',{exact:true})).toBeVisible();
 await expect(page.locator('.process-panel .markdown')).toHaveCount(0);
 await page.evaluate(()=>{const r=(window as any).__demoRun;r.status='completed';r.tools[0].status='completed';(window as any).__emit();});
 await expect(page.locator('.process-panel')).toBeHidden();
 await page.locator('.turn-progress-toggle').click();await expect(entry.getByLabel('工具输出',{exact:true})).toBeVisible();
 await expect(page.locator('.trace-markdown h2')).toHaveText('步骤');
 await expect.poll(()=>page.locator('.turn-progress > [data-slot=trace-collapsible] > [data-slot=trace-collapsible-content]').evaluate(el=>el.getBoundingClientRect().height)).toBeGreaterThan(100);
 await page.screenshot({path:'test-results/trace-history.png',animations:'disabled'});
});

test('chat tool details render MCP inputs, terminal commands and collapsible error stacks',async({page})=>{
 await prepare(page,'');
 const stack='TypeError: Invalid value\n    at build (/project/build.js:12:4)\n    at run (/project/node_modules/runner.js:1:2)';
 await page.evaluate(stack=>{
  const w=window as any,r=w.__demoRun;
  r.status='failed';r.approvals=[];r.messages=r.messages.slice(0,1);
  r.tools=[
   {id:'lookup',turnKey:'u',type:'mcpToolCall',label:'lookup',status:'completed',detail:JSON.stringify({arguments:{query:'docs'},result:{count:2}})},
   {id:'command',turnKey:'u',type:'commandExecution',label:'node build.js',status:'failed',detail:stack},
   {id:'failure',turnKey:'u',type:'mcpToolCall',label:'check',status:'failed',detail:JSON.stringify({arguments:{},error:{code:123,stack}})},
  ];
  w.__emit();
 },stack);
 const tools=page.locator('.process-entry [data-slot=tool]');
 await tools.nth(0).getByRole('button').click();
 await expect(tools.nth(0).getByLabel('工具输入',{exact:true})).toContainText('docs');
 await expect(tools.nth(0).getByLabel('工具输出',{exact:true})).toContainText('"count": 2');
 for(const index of [1,2]){
  const row=tools.nth(index);
  await row.getByRole('button').click();
  if(index===1)await expect(row.locator('[data-slot=trace-line]').first()).toHaveAttribute('title','node build.js');
  const toggle=row.getByRole('button').first();
  const frames=row.locator('pre[aria-label="错误调用栈"]');
  await expect(frames).toContainText('/project/build.js:12:4');
  await expect(frames).not.toContainText('node_modules');
  await expect(row.getByRole('button',{name:'框架调用 · 1'})).toHaveAttribute('aria-expanded','false');
  await row.getByRole('button',{name:'框架调用 · 1'}).click();
  await expect(row.getByText('at run (/project/node_modules/runner.js:1:2)',{exact:true})).toBeVisible();
  if(index===2)await expect(frames).toContainText('"code": 123');
  await toggle.click();
  await expect(frames).toHaveCount(0);
 }
});

test('failed extension history shows the cause on first disclosure and wraps unbroken text',async({page})=>{
 await prepare(page,'');
 await page.setViewportSize({width:800,height:720});
 const error={code:'INVALID_ARGUMENT',message:'INVALID_ARGUMENT',requestId:'a'.repeat(300),effectStatus:'notStarted'};
 await page.evaluate(error=>{
  const w=window as any,r=w.__demoRun;
  r.status='completed';r.approvals=[];r.messages=r.messages.slice(0,1);
  const operationId='local.weknora.search',input={query:'context-engine 架构 模块 数据流 组件',knowledgeBaseId:''};
  const contract={id:operationId,inputSchema:{type:'object',properties:{knowledgeBaseId:{type:'string',minLength:1,maxLength:200},query:{type:'string',minLength:1,maxLength:2000}},required:['query'],additionalProperties:false}};
  const mcp=(args:unknown,value:unknown)=>JSON.stringify({arguments:args,result:{content:[{type:'text',text:JSON.stringify(value)}],_meta:null,structuredContent:null}});
  r.tools=[
   {id:'list',turnKey:'u',type:'mcpToolCall',label:'extension_list_operations',status:'completed',detail:mcp({},[contract])},
   {id:'search',turnKey:'u',type:'mcpToolCall',label:'extension_invoke_operation',status:'failed',detail:mcp({operationId,input},{ok:false,error})}
  ];
  w.__emit();
 },error);
 await page.locator('.turn-progress-toggle').click();
 const row=page.locator('.process-entry.mcpToolCall').filter({has:page.getByRole('button',{name:/extension_invoke_operation/})});
 await row.getByRole('button',{name:/extension_invoke_operation/}).click();
 await expect(row.locator('p')).toHaveText('input.knowledgeBaseId 不能为空字符串，请填写有效内容。如无需指定此可选字段，请省略它。 操作尚未开始执行。');
 await expect(row.getByRole('button',{name:/框架调用/})).toHaveCount(0);
 const output=row.getByLabel('工具输出',{exact:true});
 await expect(output).toContainText(error.requestId);
 expect(await output.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
});

test('new extension validation errors show the host message without a catalog',async({page})=>{
 await prepare(page,'');
 const message='input.knowledgeBaseId 不能为空字符串，请填写有效内容。如无需指定此可选字段，请省略它。';
 await page.evaluate(message=>{
  const w=window as any,r=w.__demoRun;
  r.status='completed';r.approvals=[];r.messages=r.messages.slice(0,1);
  const error={code:'INVALID_ARGUMENT',message,effectStatus:'notStarted',requestId:'test'};
  r.tools=[{id:'invalid',turnKey:'u',type:'mcpToolCall',label:'extension_invoke_operation',status:'failed',
   detail:JSON.stringify({arguments:{operationId:'local.weknora.search',input:{query:'context-engine 架构 模块 数据流 组件',knowledgeBaseId:''}},
    result:{isError:true,content:[{type:'text',text:JSON.stringify({ok:false,error})}]}})}];
  w.__emit();
 },message);
 await page.locator('.turn-progress-toggle').click();
 const row=page.locator('.process-entry.mcpToolCall');
 await row.getByRole('button',{name:/extension_invoke_operation/}).click();
 await expect(row.locator('p')).toHaveText(message+' 操作尚未开始执行。');
});

test('saved shell command uses one muted output surface without a redundant pager',async({page,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await prepare(page,'');
 const command='/bin/zsh -lc "curl -s https://example.org/ | head -c 6000"';
 const output='\n\n\n  Overview\n'+'log line\n'.repeat(650);
 await page.evaluate(({command,output})=>{
  const w=window as any,r=w.__demoRun;
  r.status='completed';r.approvals=[];r.messages=r.messages.slice(0,1);
  r.tools=[{id:'saved',turnKey:'u',type:'commandExecution',label:command,status:'completed',detail:output.slice(-2048),detailPreview:true,detailVersion:'v1'}];
  w.desktop.getToolText=async()=>({text:output,offset:0,total:output.length,version:'v1'});
  w.__emit();
 },{command,output});
 await page.locator('.turn-progress-toggle').click();
 const row=page.locator('.process-entry.commandExecution'),toggle=row.getByRole('button');
 await expect(toggle).toContainText('已运行');
 await expect(toggle).toContainText('curl -s https://example.org/');
 await expect(toggle).not.toContainText('终端操作');
 await expect(row.locator('.activity-tool-status')).toHaveCount(0);
 await toggle.click();
 const block=row.locator('[data-slot=code-block]');
 await expect(block).toHaveCount(1);
 await expect(block).toHaveCSS('border-top-width','0px');
 expect(await block.evaluate(el=>getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
 await expect(row.getByLabel('工具输出',{exact:true})).toHaveText(/^  Overview/);
 await expect(row.getByRole('button',{name:'上一页'})).toHaveCount(0);
 await block.hover();
 await row.getByRole('button',{name:'复制命令'}).click();
 expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(command);
 await row.getByRole('button',{name:'复制输出'}).click();
 // Windows clipboard APIs may convert LF to CRLF. Preserve every logical line.
 expect((await page.evaluate(()=>navigator.clipboard.readText())).replace(/\r\n/g,'\n')).toBe(output);
});

test('streaming terminal output follows the tail until the reader scrolls up',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='running';r.approvals=[];r.messages=r.messages.slice(0,1);
  r.tools=[{id:'log',turnKey:'u',type:'commandExecution',label:'node build.js',status:'inProgress',detail:'build started'}];
  w.__emit();
 });
 const row=page.locator('.process-entry.commandExecution');
 await row.getByRole('button').click();
 const output=row.getByLabel('工具输出',{exact:true});
 const append=()=>page.evaluate(()=>{
  const w=window as any;w.__demoRun.tools[0].detail+='\n'+Array.from({length:60},(_,i)=>'line '+i).join('\n');w.__emit();
 });
 await append();
 await expect.poll(()=>output.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 await output.evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll'));});
 await append();
 await expect.poll(()=>output.evaluate(el=>el.textContent?.split('line 59').length)).toBe(3);
 expect(await output.evaluate(el=>el.scrollTop)).toBe(0);
});

test('completed MCP history uses the shared trace and decodes a fully loaded detail preview',async({page,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  const full=JSON.stringify({arguments:{},result:{structuredContent:null,_meta:null,content:[{type:'text',text:JSON.stringify([{title:'检查 FPGA 回归环境',detail:'payload '.repeat(1800)}])}]}});
  r.status='completed';r.approvals=[];r.messages=r.messages.slice(0,1);
  r.tools=[{id:'saved',turnKey:'u',type:'mcpToolCall',label:'extension_list_operations',status:'completed',detail:full.slice(-2048),detailPreview:true,detailVersion:'v1'}];
  w.__reads=0;
  w.desktop.getToolText=async()=>{w.__reads++;return {text:full,offset:0,total:full.length,version:'v1'};};
  w.__emit();
 });
 await page.locator('.turn-progress-toggle').click();
 const tool=page.locator('.process-entry.mcpToolCall');
 await expect(tool.locator('[data-slot=badge]')).toHaveCount(0);
 await expect(tool.getByRole('button')).toHaveAccessibleName(/extension_list_operations.*已完成/);
 expect(await page.evaluate(()=>(window as any).__reads)).toBe(0);
 await tool.getByRole('button').click();
 const output=tool.getByLabel('工具输出',{exact:true});
 await expect(output).toContainText('检查 FPGA 回归环境');
 await expect(output).not.toContainText('"content"');
 await expect(tool.getByLabel('工具输入',{exact:true})).toHaveCount(0);
 await expect(tool.locator('[data-slot=code-block]')).toHaveCount(1);
 await expect(tool.locator('[data-slot=code-block]')).toHaveCSS('border-top-width','0px');
 await expect(tool.getByRole('button',{name:'上一页'})).toHaveCount(0);
 await page.evaluate(()=>{document.documentElement.dataset.theme='dark';document.documentElement.classList.add('dark');});
 await tool.scrollIntoViewIfNeeded();
 await tool.screenshot({path:test.info().outputPath('extension-trace-dark.png'),animations:'disabled'});
 await output.hover();
 await tool.getByRole('button',{name:'复制 · 工具输出'}).click();
 const copied=await page.evaluate(()=>navigator.clipboard.readText());
 expect(JSON.parse(copied).content[0].text).toBe(await output.textContent());
 expect(await page.evaluate(()=>(window as any).__reads)).toBe(1);
});

test('Trace tools distinguish denied, pending and unfinished historical calls',async({page})=>{
 await prepare(page);
 await page.evaluate(()=>{const r=(window as any).__demoRun;r.status='completed';r.approvals=[];r.messages=r.messages.slice(0,1);r.tools=['declined','pending','inProgress','failed'].map((status,i)=>({id:String(i),turnKey:'u',type:'commandExecution',label:'command '+i,status,detail:i===3?'failure':''}));(window as any).__emit();});
 await page.locator('.turn-progress-toggle').click();
 const rows=page.locator('.process-entry.commandExecution');
 await expect(rows.nth(0)).toContainText('已拒绝');await expect(rows.nth(0).getByRole('button')).toHaveCount(0);
 await expect(rows.nth(2).locator('[data-slot=trace-line]')).toHaveAttribute('data-status','error');
 await expect(rows.nth(3).locator('[data-slot=trace-line]')).toHaveAttribute('data-status','error');
});

test('user Bubble keeps message theme and typography across themes and narrow layouts',async({page})=>{
 await prepare(page,'回答');
 for(const theme of ['light','dark'])for(const width of [1240,390]){
  await page.setViewportSize({width,height:840});await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
  const message=page.locator('[data-message-role=user]').first(),bubble=message.locator('[data-slot=bubble-content]');
  await expect(message).toHaveAttribute('data-align','end');await expect(bubble).toHaveCSS('background-color',theme==='light'?'rgb(0, 0, 0)':'rgb(48, 48, 48)');await expect(bubble).toHaveCSS('color','rgb(255, 255, 255)');
  await expect(bubble).toHaveCSS('font-size','15px');await expect(bubble).toHaveCSS('font-weight','500');await expect(bubble).toHaveCSS('line-height','22.5px');await expect(bubble).toHaveCSS('border-width','0px');
  const text='第一行\n'+('很长的用户消息'.repeat(40));
  await page.evaluate(text=>{const run=(window as any).__demoRun;run.messages[0].text=text;(window as any).__emit();},text);
  await expect(bubble).toHaveText(text);
  expect(await message.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  // Read both edges in one browser task. Separate boundingBox calls can span
  // frames while the responsive sidebar changes the conversation's position.
  await expect.poll(()=>message.evaluate(el=>{
   const outer=el.getBoundingClientRect(),inner=el.querySelector('[data-slot=bubble-content]')!.getBoundingClientRect();
   return Math.abs(outer.right-inner.right);
  })).toBeLessThan(2);
  await page.screenshot({path:`test-results/user-bubble-${theme}-${width}.png`});
 }
});

for (const language of ['zh-CN','en'] as const) test(`legacy engine timeouts use the current product wording (${language})`,async({page})=>{
  await prepare(page,'Codex CLI',language);
  await page.evaluate(()=>{
    const w=window as any;
    w.__demoRun.status='failed';
    w.__demoRun.approvals=[];
    w.__demoRun.error='Codex 请求超时：initialize';
    w.__emit();
  });
  const alert=page.getByRole('alert');
  await expect(alert).toContainText(language==='en'?'Engine initialization timed out':'引擎初始化超时');
  await expect(alert).not.toContainText('Codex');
  await expect(page.getByText('Codex CLI',{exact:true})).toBeVisible();
});

for (const language of ['zh-CN','en'] as const) test(`loop pause offers diagnostic export and manual continuation (${language})`,async({page})=>{
  await prepare(page,'Fixture answer',language);
  await page.evaluate(()=>{
    const w=window as any;
    w.desktop.exportRunDiagnostics=async(input:any)=>{w.__diagnosticInput=input;return {saved:true};};
    w.__demoRun.status='interrupted';w.__demoRun.approvals=[];
    w.__demoRun.error='检测到重复调用且没有有效进展，任务已暂停。请核实已执行的操作后再继续，或导出诊断数据。';w.__emit();
  });
  const exportLabel=language==='en'?'Export diagnostic data':'导出诊断数据';
  const alert=page.getByRole('alert');
  await expect(alert).toContainText(language==='en'?'task has been paused':'任务已暂停');
  await alert.getByRole('button',{name:exportLabel,exact:true}).click();
  await expect(alert.getByRole('status')).toHaveText(language==='en'?'Diagnostic data exported':'诊断数据已导出');
  expect(await page.evaluate(()=>(window as any).__diagnosticInput)).toEqual({id:'demo',language});
  await alert.getByRole('button',{name:language==='en'?'Prepare to continue':'准备继续任务'}).click();
  await expect(page.locator('[data-slot="input-group-control"]')).not.toBeEmpty();
  await page.getByTitle(language==='en'?'Model used for this turn':'本次使用的模型').click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText(language==='en'?'credentials are excluded':'不包含聊天正文');
  await page.evaluate(()=>{(window as any).desktop.exportRunDiagnostics=async()=>null;});
  await dialog.getByRole('button',{name:exportLabel,exact:true}).click();
  await expect(dialog.getByRole('status')).toHaveCount(0);
  await page.evaluate(()=>{(window as any).desktop.exportRunDiagnostics=async()=>{throw Error('private filesystem path');};});
  await dialog.getByRole('button',{name:exportLabel,exact:true}).click();
  await expect(dialog.getByRole('alert')).toHaveText(language==='en'?'Could not export diagnostic data. Please try again.':'诊断数据导出失败，请重试');
  await page.screenshot({path:test.info().outputPath(`ambleloft-diagnostics-${language}.png`)});
});

for(const width of [1240,600])test(`chat composer keeps bottom space for messages ${width}`,async({page})=>{
 await prepare(page,'空间检查');await page.setViewportSize({width,height:840});
 await page.getByRole('button',{name:'批准本次',exact:true}).click();
 const input=page.getByRole('textbox',{name:'继续对话'});
 await input.fill('第一行');await input.press('Shift+Enter');await input.press('a');
 await expect(input).toHaveValue('第一行\na');
 const geometry=await input.evaluate(el=>{const group=el.closest('[data-slot=input-group]')!.getBoundingClientRect(),page=el.closest('.conversation-page')!.getBoundingClientRect(),hint=document.getElementById(el.getAttribute('aria-describedby')!)!;return {gap:page.bottom-group.bottom,hintHeight:hint.getBoundingClientRect().height,description:hint.textContent};});
 expect(geometry.gap).toBeLessThanOrEqual(10);expect(geometry.hintHeight).toBeLessThanOrEqual(1);expect(geometry.description).toContain('Shift+Enter');
});

for(const width of [1240,390])test(`concurrent approvals share one review surface and preserve the composer ${width}`,async({page})=>{
 await prepare(page,'等待审批');await page.setViewportSize({width,height:844});
 const input=page.getByRole('textbox',{name:'继续对话'}),surface=page.getByRole('region',{name:'处理任务请求',exact:true});
 await input.fill('保留正在输入的补充');const initial=await input.boundingBox();
 await page.evaluate(()=>{const w=window as any;w.__calls=[];w.__demoRun.approvals=Array.from({length:12},(_,i)=>({id:'a'+i,method:'item/commandExecution/requestApproval',detail:JSON.stringify({command:'echo '+i,cwd:'/fixture',subagent:i%2?'架构师':'产品经理'})}));w.desktop.approveRun=async(input:any)=>{w.__calls.push(input);w.__demoRun.approvals=w.__demoRun.approvals.filter((a:any)=>a.id!==input.approvalId);w.__demoRun.approvals.push({id:'new',method:'commandExecution',detail:'{"command":"echo new"}'});w.__emit();};w.__emit();});
 await expect(surface).toContainText('待处理授权 · 12');await expect(surface.getByRole('region',{name:'执行授权',exact:true})).toHaveCount(1);
 await expect(surface.getByLabel('待执行命令')).toHaveText('echo 0');await expect(page.getByRole('dialog')).toHaveCount(0);await expect(input).toBeFocused();
 await surface.getByRole('button',{name:'收起请求',exact:true}).click();
 await page.evaluate(()=>{const w=window as any;w.__demoRun.approvals.push({id:'later',method:'commandExecution',detail:'{"command":"echo later"}'});w.__emit();});
 await expect(surface.getByRole('region',{name:'执行授权',exact:true})).toBeHidden();await expect(surface).toContainText('待处理授权 · 13');await expect(input).toHaveValue('保留正在输入的补充');
 await surface.getByRole('button',{name:'查看并处理',exact:true}).click();
 await surface.getByRole('button',{name:'批准本次',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__calls.map((c:any)=>c.approvalId))).toEqual(['a0']);
 await expect(surface.getByLabel('待执行命令')).toHaveText('echo 1');
 await expect(surface.getByRole('button',{name:'拒绝',exact:true})).toBeEnabled();
 await expect(surface.getByRole('button',{name:'批准本次',exact:true})).toBeEnabled();
 await expect(surface).not.toContainText('已批准本次命令');
 await surface.getByRole('button',{name:/查看下一项/}).click();await expect(surface.getByLabel('待执行命令')).toHaveText('echo 2');
 expect(await page.evaluate(()=>(window as any).__calls.length)).toBe(1);
 expect(await input.boundingBox()).toEqual(initial);
 await page.screenshot({path:`test-results/approval-single-${width}.png`});
 expect(await surface.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await surface.getByRole('button',{name:'收起请求',exact:true}).focus();await page.keyboard.press('Escape');await expect(surface.getByRole('button',{name:'查看并处理',exact:true})).toBeFocused();
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='stopping';w.__emit();});await expect(surface).toHaveCount(0);
});

test('single review retries failures without acting on other concurrent approvals',async({page})=>{
 await prepare(page,'等待审批');
 await page.evaluate(()=>{const w=window as any;w.__calls=[];w.__demoRun.approvals=[0,1].map(i=>({id:'a'+i,method:'commandExecution',detail:JSON.stringify({command:'echo '+i})}));w.desktop.approveRun=async(input:any)=>{w.__calls.push(input);throw Error('服务暂时不可用');};w.__emit();});
 const surface=page.getByRole('region',{name:'处理任务请求',exact:true});
 await surface.getByRole('button',{name:'拒绝',exact:true}).click();await expect(surface.getByRole('alert')).toContainText('服务暂时不可用');
 await expect(surface.getByLabel('待执行命令')).toHaveText('echo 0');expect(await page.evaluate(()=>(window as any).__calls.map((c:any)=>c.approvalId))).toEqual(['a0']);
 await page.evaluate(()=>{const w=window as any;w.__calls=[];w.desktop.approveRun=(input:any)=>{w.__calls.push(input);return new Promise(resolve=>{w.__resolve=resolve;});};});
 await surface.getByRole('button',{name:'批准本次'}).click();await expect(surface.getByRole('button',{name:'正在批准…'})).toBeDisabled();
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='stopping';w.__emit();});await expect(surface).toHaveCount(0);
 await page.evaluate(()=>(window as any).__resolve());expect(await page.evaluate(()=>(window as any).__calls.map((c:any)=>c.approvalId))).toEqual(['a0']);
});

test('thinking and tool streams default to summaries and mount text only on demand',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.status='running';run.approvals=[];run.questions=[];run.messages=[run.messages[0],{id:'reasoning-lazy',role:'assistant',kind:'reasoning',text:'Hidden reasoning payload',order:1}];run.tools=[];(window as any).__emit();});
 await expect(page.locator('.thinking-window')).toHaveCount(0);await expect(page.getByText('Hidden tool payload',{exact:true})).toHaveCount(0);
 const thinking=page.locator('.process-entry.reasoning [data-slot=trace-collapsible-trigger]');await thinking.click();await expect(page.locator('.thinking-window')).toContainText('Hidden reasoning payload');await thinking.click();await expect(page.locator('.thinking-window')).toHaveCount(0);
 await page.evaluate(()=>{const run=(window as any).__demoRun;run.messages[1].text+=' more';run.tools=[{id:'tool-lazy',turnKey:run.messages[0].id,type:'commandExecution',label:'pwd',status:'inProgress',detail:'Hidden tool payload more',order:2}];(window as any).__emit();});await expect(page.locator('.thinking-window')).toHaveCount(0);
 const tool=page.locator('.process-entry.commandExecution [data-slot=trace-collapsible-trigger]');await tool.click();await expect(page.getByText('Hidden tool payload more',{exact:true})).toBeVisible();await tool.click();await expect(page.getByText('Hidden tool payload more',{exact:true})).toHaveCount(0);
});

test('collapsed execution unmounts large histories and restores disclosure choices with latest output',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='running';r.approvals=[];r.questions=[];r.messages=[r.messages[0],{id:'progress-heavy',role:'assistant',phase:'commentary',text:'**Progress evidence**\n\n'+('Long progress record. '.repeat(1000)),order:1}];r.tools=Array.from({length:200},(_,i)=>({id:'heavy-'+i,turnKey:r.messages[0].id,type:'commandExecution',label:'echo step-'+i,status:i===0?'inProgress':'completed',detail:'Output '+i+' '+('x'.repeat(12000)),order:i+2}));w.__emit();});
 const progress=page.locator('.turn-progress'),toggle=progress.locator('.turn-progress-toggle');
 await expect(progress.locator('.process-entry.commandExecution')).toHaveCount(1);
 const first=progress.locator('.process-entry.commandExecution').first();
 await first.locator('[data-slot=trace-collapsible-trigger]').click();
 await expect(first.getByLabel('工具输出',{exact:true})).toBeVisible();
 await toggle.click();
 await expect(progress.locator('.process-panel')).toHaveCount(0);
 await expect(progress.locator('.markdown')).toHaveCount(0);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.tools[0].detail='Newest output while collapsed';w.__demoRun.messages[1].text+=' Latest progress';w.__emit();});
 await expect(toggle).toHaveAttribute('aria-expanded','false');
 await expect(progress.locator('.process-panel')).toHaveCount(0);
 await toggle.click();
 await expect(first.getByLabel('工具输出',{exact:true})).toHaveText('Newest output while collapsed');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='completed';w.__emit();});
 await expect(toggle).toHaveAttribute('aria-expanded','false');
 await expect(toggle).not.toContainText('200');
 await expect(progress.locator('.process-panel')).toHaveCount(0);
 await toggle.click();await expect(first.getByLabel('工具输出',{exact:true})).toHaveText('Newest output while collapsed');
 await expect(progress.locator('.process-entry.commandExecution')).toHaveCount(200);
 await expect(progress.locator('.process-milestone')).toContainText('Latest progress');
});

test('hidden conversation freezes transcript DOM while retaining draft and latest approvals',async({page})=>{
 await prepare(page,'Before hidden');
 await page.getByRole('textbox',{name:'继续对话'}).fill('Draft survives hidden updates');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.approvals=[];w.__demoRun.status='running';w.__emit();});
 // Observe background updates only after the preceding approval transition has rendered.
 await expect(page.getByLabel('待执行命令')).toHaveCount(0);
 const original=page.locator('.conversation-page').filter({hasText:'Before hidden'});
 await page.getByRole('button',{name:/新建任务/}).first().click();
 await expect(original).toBeHidden();
 await page.evaluate(()=>{const w=window as any,el=[...document.querySelectorAll('.conversation-page')].find(el=>el.textContent?.includes('Before hidden'))!;w.__hiddenMutations=0;w.__hiddenObserver=new MutationObserver(()=>w.__hiddenMutations++);w.__hiddenObserver.observe(el,{subtree:true,childList:true,characterData:true});});
 for(let i=0;i<5;i++)await page.evaluate(i=>{const w=window as any;w.__demoRun.messages.at(-1).text='After hidden '+i;w.__emit();},i);
 await expect(original).toContainText('Before hidden');
 expect(await page.evaluate(()=>(window as any).__hiddenMutations)).toBe(0);
 await page.evaluate(()=>{const w=window as any;w.__hiddenObserver.disconnect();w.__demoRun.status='waiting';w.__demoRun.approvals=[{id:'new-approval',method:'commandExecution',detail:JSON.stringify({command:'echo latest approval'})}];w.__emit();});
 await page.locator('.tree-task > button:first-child').filter({hasText:'任务体验验收'}).click();
 await expect(page.locator('.conversation-page:visible')).toContainText('After hidden 4');
 await expect(page.getByRole('textbox',{name:'继续对话'})).toHaveValue('Draft survives hidden updates');
 await expect(page.getByLabel('待执行命令')).toHaveText('echo latest approval');
});

test('shadcn plan keeps streaming counts while collapsed and restores its disclosure after process folding',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='running';r.approvals=[];r.messages=r.messages.slice(0,1);r.plans=[{turnKey:'u',explanation:'Plan details on demand',steps:[{step:'Inspect current code',status:'inProgress'},{step:'Verify changes',status:'pending'}]}];w.__emit();});
 const plan=page.getByLabel('任务清单'),toggle=plan.locator('[data-slot=trace-collapsible-trigger]');
 await expect(toggle).toContainText('0/2');await expect(plan).toContainText('Inspect current code');
 await toggle.click();await expect(plan.getByText('Inspect current code',{exact:true})).toHaveCount(0);
 await page.evaluate(()=>{const w=window as any,p=w.__demoRun.plans[0];p.steps[0].status='completed';p.steps[1].status='inProgress';w.__emit();});
 await expect(toggle).toContainText('1/2');await expect(toggle).toHaveAttribute('aria-expanded','false');
 await page.locator('.turn-progress-toggle').click();await page.locator('.turn-progress-toggle').click();
 await expect(toggle).toHaveAttribute('aria-expanded','false');await toggle.click();await expect(plan).toContainText('Verify changes');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.plans[0].steps[1].status='completed';w.__demoRun.status='completed';w.__emit();});
 await expect(page.locator('.process-panel')).toHaveCount(0);await page.locator('.turn-progress-toggle').click();await expect(toggle).toContainText('2/2');
});

test('versioned streaming recovers a missing patch and preserves historical DOM',async({page})=>{
 await prepare(page,'Initial answer');
 await page.evaluate(async()=>{
  const w=window as any,{createRunPublisher}=await import('/electron/run-events.mjs');
  w.__publisher=createRunPublisher('test-session');
  w.__wire=(skip=false)=>{const event=w.__publisher.encode(w.__demoRun);if(!skip)w.__wireReceive(event);};
  w.__wireReceive=w.__emitEvent;
  w.desktop.getRunSnapshot=async({id}:any)=>{w.__recoveries=(w.__recoveries||0)+1;return structuredClone(w.__publisher.snapshot(id));};
  w.__wire();
 });
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages.at(-1).text='First delta';w.__wire(true);w.__demoRun.messages.at(-1).text='Recovered latest text';w.__demoRun.status='running';w.__demoRun.approvals=[];w.__wire();});
 await expect(page.locator('.markdown')).toContainText('Recovered latest text');
 expect(await page.evaluate(()=>(window as any).__recoveries)).toBe(1);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='waiting';w.__demoRun.approvals=[{id:'delta-approval',method:'commandExecution',detail:'{"command":"echo delta"}'}];w.__wire();});
 await expect(page.getByLabel('待执行命令')).toHaveText('echo delta');
});

test('long tool output is fetched only on disclosure and pages without losing text',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='running';r.approvals=[];r.messages=r.messages.slice(0,1);r.tools=[{id:'paged',turnKey:'u',type:'commandExecution',label:'cat log',status:'inProgress',detail:'Tail preview',detailPreview:true,detailVersion:'v1'}];w.__detailReads=[];w.desktop.getToolText=async(input:any)=>{w.__detailReads.push(input);const text='BEGIN '+('x'.repeat(100000))+' END',offset=input.offset??text.length-64000;return {text:text.slice(offset,offset+64000),total:text.length,offset,version:'v1'};};w.__emit();});
 const tool=page.locator('.process-entry.commandExecution'),toggle=tool.locator('[data-slot=trace-collapsible-trigger]');
 expect(await page.evaluate(()=>(window as any).__detailReads.length)).toBe(0);
 await toggle.click();await expect(tool.getByLabel('工具输出',{exact:true})).toContainText('END');
 await tool.getByRole('button',{name:'上一页',exact:true}).click();await expect(tool.getByLabel('工具输出',{exact:true})).toContainText('BEGIN');
 await toggle.click();await expect(tool.getByLabel('工具输出',{exact:true})).toHaveCount(0);
 expect(await page.evaluate(()=>(window as any).__detailReads.length)).toBe(2);
});

test('visited history is actually unmounted and disclosure state survives remount',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='completed';r.approvals=[];r.messages=Array.from({length:120},(_,i)=>[{id:'u'+i,role:'user',text:'Question '+i},{id:'a'+i,role:'assistant',phase:'final_answer',text:('Answer '+i+'\n\n').repeat(20)}]).flat();w.__emit();});
 const first=page.locator('[data-turn-id=u0]'),last=page.locator('[data-turn-id=u119]');
 const navigation=page.getByRole('navigation',{name:'对话轮次导航'});
 await expect(navigation.locator('.turn-anchor').last()).toHaveAttribute('data-turn-number','119');
 await clickTurn(navigation,1);await first.locator('.turn-progress-toggle').click();
 await page.getByRole('textbox',{name:'继续对话'}).focus();
 await page.getByRole('button',{name:'回到最新消息'}).click();await expect(last).toBeVisible();
 await expect(first.locator('.turn-progress-toggle')).toHaveCount(0);
 expect(await page.locator('[data-turn-id] [data-message-role=user]').count()).toBeLessThan(25);
 await clickTurn(navigation,1);await expect(first.locator('.turn-progress-toggle')).toHaveAttribute('aria-expanded','true');
});

test('evicted conversations restore the same reading turn and draft',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;r.status='completed';r.approvals=[];
  r.messages=Array.from({length:60},(_,i)=>[
   {id:'read-u'+i,role:'user',text:'Question '+i},
   {id:'read-a'+i,role:'assistant',phase:'final_answer',text:('Answer '+i+'\n\n').repeat(20)},
  ]).flat();
  w.__emit();
  for(let i=0;i<4;i++)w.__emitEvent({...r,id:'recent-'+i,title:'Recent '+i,messages:[{id:'recent-turn-'+i,role:'user',text:'Other session'}]});
 });
 const viewport=page.locator('.conversation-scroll:visible');
 const reading=()=>viewport.evaluate(el=>{
  const top=el.getBoundingClientRect().top;
  const row=[...el.querySelectorAll<HTMLElement>('[data-turn-id]')].find(item=>item.getBoundingClientRect().bottom>top);
  return {id:row?.dataset.turnId,offset:row?row.getBoundingClientRect().top-top:0};
 });
 const navigation=page.getByRole('navigation',{name:'对话轮次导航'});
 await expect(navigation.locator('.turn-anchor').last()).toHaveAttribute('data-turn-number','59');
 await clickTurn(navigation,25);
 await viewport.evaluate(el=>{el.scrollTop+=55;});
 await expect.poll(async()=>(await reading()).id).toBe('read-u24');
 await page.getByRole('textbox',{name:'继续对话'}).fill('Keep this draft');
 const anchor=await reading();
 for(let i=0;i<4;i++)await page.locator('.tree-task > button:first-child').filter({hasText:'Recent '+i}).click();
 await expect(page.locator('.conversation-page')).toHaveCount(3);
 await expect(page.locator('[data-turn-id^="read-u"]')).toHaveCount(0);
 await page.locator('.tree-task > button:first-child').filter({hasText:'任务体验验收'}).click();
 await expect.poll(async()=>(await reading()).id).toBe(anchor.id);
 await expect.poll(async()=>Math.abs((await reading()).offset-anchor.offset)).toBeLessThan(3);
 await expect(page.getByRole('textbox',{name:'继续对话'})).toHaveValue('Keep this draft');
});

test('storage backpressure is visible without hiding approvals or losing the composer draft',async({page})=>{
 await prepare(page,'已有结果');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='running';w.__demoRun.approvals=[];w.__demoRun.storageBackpressure=true;w.__emit();});
 await expect(page.getByText('正在保存输出 · 暂缓接收，保存后自动继续')).toBeVisible();
 const composer=page.getByRole('textbox',{name:'继续对话'});await composer.fill('补充要求仍然保留');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='waiting';w.__demoRun.approvals=[{id:'new',method:'item/commandExecution/requestApproval',detail:JSON.stringify({command:'echo review',cwd:'/fixture'})}];w.__emit();});
 await expect(page.getByRole('region',{name:'执行授权'})).toBeVisible();await expect(composer).toHaveValue('补充要求仍然保留');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.storageBackpressure=false;w.__emit();});
 await expect(page.getByText('正在保存输出 · 暂缓接收，保存后自动继续')).toHaveCount(0);await expect(composer).toHaveValue('补充要求仍然保留');
});

test('long message previews page from the beginning, copy the full message and preserve supplements during updates',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='completed';r.approvals=[];r.tools=[];r.messages=[r.messages[0],{id:'long-answer',role:'assistant',phase:'final_answer',text:'ENDING preview',textPreview:true,textVersion:'v1',textChars:100010}];w.__messageReads=[];w.desktop.getMessageText=async(input:any)=>{w.__messageReads.push(input);const text='BEGIN '+('x'.repeat(100000))+' END',offset=input.offset??0;return {text:text.slice(offset,offset+64000),offset,total:text.length,version:'v1'};};w.desktop.copyRunMessages=async(input:any)=>{w.__fullCopy=input;};w.__emit();});
 await expect(page.getByText('正文较长，当前显示末尾片段')).toBeVisible();expect(await page.evaluate(()=>(window as any).__messageReads.length)).toBe(0);
 const composer=page.getByRole('textbox',{name:'继续对话'});await composer.fill('补充：保留原有验收要求');
 await page.getByRole('button',{name:'分段查看全文',exact:true}).click();await expect(page.locator('.markdown')).toContainText('BEGIN');
 await page.getByRole('button',{name:'下一页',exact:true}).click();await expect(page.locator('.markdown')).toContainText('END');
 await page.getByRole('button',{name:'拷贝',exact:true}).click();expect(await page.evaluate(()=>(window as any).__fullCopy)).toEqual({id:'demo',messageIds:['long-answer']});
 await page.getByRole('button',{name:'收起全文',exact:true}).click();await expect(page.locator('.markdown')).toHaveText('ENDING preview');await expect(composer).toHaveValue('补充：保留原有验收要求');
});

test('paged reasoning stays lazy and authoritative pending input survives a refreshed body',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='running';r.approvals=[];r.tools=[];r.messages=[r.messages[0],{id:'reason',role:'assistant',kind:'reasoning',text:'reason tail',textPreview:true,textVersion:'v1',status:'running'}];w.__messageReads=[];w.desktop.getMessageText=async(input:any)=>{w.__messageReads.push(input);return {text:'Reasoning first page',offset:0,total:100000,version:'v1'};};w.__emit();});
 expect(await page.evaluate(()=>(window as any).__messageReads.length)).toBe(0);
 const reasoning=page.locator('.process-entry.reasoning');await reasoning.locator('[data-slot=trace-collapsible-trigger]').click();await expect(reasoning.getByRole('region',{name:'思考过程'})).toHaveText('Reasoning first page');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='waiting';w.__demoRun.approvals=[{id:'read-later',method:'item/commandExecution/requestApproval',detail:JSON.stringify({command:'echo preserved'})}];w.__emit();});
 await expect(page.getByLabel('待执行命令')).toHaveText('echo preserved');
 await reasoning.locator('[data-slot=trace-collapsible-trigger]').click();await expect(reasoning.getByRole('region',{name:'思考过程'})).toHaveCount(0);
});

for(const height of [650,1100])test(`short last-turn navigation leaves no trailing spacer ${height}`,async({page})=>{
 await page.setViewportSize({width:1240,height});await prepare(page,'初始回答');
 await page.evaluate(()=>{const r=(window as any).__demoRun;r.status='running';r.approvals=[];r.messages=[{id:'u1',role:'user',text:'第一轮'},{id:'a1',role:'assistant',phase:'final_answer',text:'历史内容\n\n'.repeat(50)},{id:'u2',role:'user',text:'第二轮'},{id:'r2',role:'assistant',kind:'reasoning',status:'completed',text:'执行记录\n\n'.repeat(40)},{id:'a2',role:'assistant',phase:'final_answer',text:'简短的最终回答。'}];(window as any).__emit();});
 const viewport=page.locator('.conversation-scroll'),spacer=page.locator('[data-message-scroller-spacer]');
 const nav=page.getByRole('navigation',{name:'对话轮次导航'});
 await nav.getByRole('button').last().click();
 await expect.poll(()=>spacer.evaluate(el=>el.getBoundingClientRect().height)).toBe(0);
 await page.evaluate(()=>{(window as any).__demoRun.status='completed';(window as any).__emit();});
 await nav.getByRole('button').first().click();await nav.getByRole('button').last().click();
 await expect.poll(()=>viewport.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(2);
 const endGap=()=>page.locator('[data-turn-id="u2"]').evaluate(el=>el.closest('.conversation-scroll')!.getBoundingClientRect().bottom-el.getBoundingClientRect().bottom);
 await expect.poll(endGap).toBeLessThan(65);
 // Reflow and process collapse must not recreate blank anchoring space.
 const processToggle=page.locator('[data-turn-id="u2"] .turn-progress-toggle');
 await processToggle.click();await processToggle.click();
 await expect.poll(()=>spacer.evaluate(el=>el.getBoundingClientRect().height)).toBe(0);
 await expect.poll(endGap).toBeLessThan(65);
 await page.setViewportSize({width:1240,height:height+200});
 await expect.poll(()=>spacer.evaluate(el=>el.getBoundingClientRect().height)).toBe(0);
 await expect.poll(endGap).toBeLessThan(65);
 await nav.getByRole('button').first().click();
 await expect(page.getByRole('button',{name:'回到最新消息'})).toBeVisible();
 await page.getByRole('button',{name:'回到最新消息'}).click();
 await expect.poll(endGap).toBeLessThan(65);
});

test('clipboard images and files become removable attachments without changing the text draft',async({page})=>{
 await prepare(page,'完成');await page.getByRole('button',{name:'批准本次',exact:true}).click();
 await page.evaluate(()=>{window.desktop!.importAttachments=async files=>{(window as any).__pasted=await Promise.all(files.map(async f=>({name:f.name,type:f.type,bytes:Array.from(new Uint8Array(await f.arrayBuffer()))})));return new Promise(resolve=>{(window as any).__finishPaste=()=>resolve(files.map(f=>({name:f.name,path:'/pasted/'+f.name})));});};});
 const input=page.getByRole('textbox',{name:'继续对话'});await input.fill('请分析这些文件');
 const paste=()=>input.evaluate(el=>{const data=new DataTransfer();data.items.add(new File([new Uint8Array([137,80,78,71])],'截图.png',{type:'image/png'}));data.items.add(new File(['document'],'报告.txt',{type:'text/plain'}));el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));});
 await paste();await expect(page.getByText('正在添加附件…')).toBeVisible();
 await expect(page.getByRole('button',{name:'发送后续消息',exact:true})).toBeDisabled();
 await input.press('Enter');await expect(input).toHaveValue('请分析这些文件');
 await page.evaluate(()=>(window as any).__finishPaste());
 const attachments=page.getByLabel('附件',{exact:true});await expect(attachments.getByText('截图.png')).toBeVisible();await expect(attachments.getByText('报告.txt')).toBeVisible();
 expect(await page.evaluate(()=>(window as any).__pasted[0].bytes)).toEqual([137,80,78,71]);
 await page.evaluate(()=>{delete (window as any).__finishPaste;});
 await paste();
 await page.waitForFunction(()=>typeof (window as any).__finishPaste==='function');
 await page.evaluate(()=>(window as any).__finishPaste());
 await expect(page.getByRole('button',{name:'发送后续消息',exact:true})).toBeEnabled();
 await expect(attachments.locator('[data-slot=attachment]')).toHaveCount(2);
 await page.getByRole('button',{name:'移除附件 截图.png'}).click();await expect(attachments.getByText('截图.png')).toHaveCount(0);await expect(input).toHaveValue('请分析这些文件');
 await page.evaluate(()=>{window.desktop!.importAttachments=async()=>{throw Error('单次粘贴内容不能超过 25 MB');};});await paste();await expect(page.getByRole('alert')).toContainText('25 MB');await expect(attachments.getByText('报告.txt')).toBeVisible();
 // Text-only paste is left to the browser, without cancellation or IPC import.
 expect(await input.evaluate(el=>{const data=new DataTransfer();data.setData('text/plain','普通文本');return el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})).toBe(true);
 await page.evaluate(()=>{window.desktop!.startRun=async payload=>{(window as any).__attachmentInput=payload;return structuredClone((window as any).__demoRun);};});
 await input.fill('');await page.getByRole('button',{name:'发送后续消息',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__attachmentInput)).toMatchObject({prompt:'请查看所附文件。',attachments:[{name:'报告.txt',path:'/pasted/报告.txt'}]});
});

test('pasted image thumbnails preview, remove and persist in sent messages',async({page})=>{
 await prepare(page,'完成');await page.getByRole('button',{name:'批准本次',exact:true}).click();
 await page.evaluate(()=>{
  window.desktop!.importAttachments=async files=>files.map(f=>({name:f.name,path:'/pasted/'+f.name}));
  window.desktop!.readAttachmentImage=async input=>{
   const canvas=document.createElement('canvas');canvas.width=input.thumbnail?192:1400;canvas.height=input.thumbnail?120:900;
   const ctx=canvas.getContext('2d')!;ctx.fillStyle='#d7e9f5';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#24495b';ctx.font=`${input.thumbnail?16:80}px sans-serif`;ctx.fillText('Image preview',20,canvas.height/2);
   return {dataUrl:canvas.toDataURL()};
  };
  window.desktop!.startRun=async payload=>{const w=window as any;w.__imageSend=payload;w.__demoRun.messages.push({id:'image-user',role:'user',text:payload.prompt+'\n\n附件：\n'+payload.attachments!.map(f=>f.path).join('\n'),attachments:payload.attachments});w.__emit();return structuredClone(w.__demoRun);};
 });
 const input=page.getByRole('textbox',{name:'继续对话'}),composer=page.locator('form.composer:visible');await input.fill('分析这张截图');
 const paste=()=>input.evaluate(el=>{const data=new DataTransfer();data.items.add(new File(['image'],'截图.png',{type:'image/png'}));el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));});
 await paste();const thumb=composer.getByAltText('截图.png');await expect(thumb).toBeVisible();
 await expect.poll(()=>thumb.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(192);
 const trigger=composer.getByRole('button',{name:'预览图片 截图.png'});await trigger.click();
 const dialog=page.getByRole('dialog');await expect(dialog.getByRole('heading',{name:'截图.png'})).toBeVisible();await expect(dialog.getByAltText('截图.png')).toBeVisible();
 await expect.poll(()=>dialog.getByAltText('截图.png').evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(1400);
 expect((await dialog.getByAltText('截图.png').boundingBox())!.width).toBeGreaterThan((await thumb.boundingBox())!.width*3);
 await dialog.getByRole('button',{name:'原始尺寸',exact:true}).click();await expect(dialog.getByRole('button',{name:'适应窗口',exact:true})).toBeVisible();
 await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);await expect(trigger).toBeFocused();
 await composer.getByRole('button',{name:'移除附件 截图.png'}).click();await expect(composer.locator('[data-slot=attachment]')).toHaveCount(0);await expect(dialog).toHaveCount(0);await expect(input).toHaveValue('分析这张截图');
 await paste();await expect(thumb).toBeVisible();await composer.getByRole('button',{name:'发送后续消息',exact:true}).click();
 const message=page.locator('[data-turn-id="image-user"] [data-message-role="user"]');await expect(message.getByAltText('截图.png')).toBeVisible();await expect(message.locator('[data-slot=bubble-content]')).toHaveText('分析这张截图');
 await message.getByRole('button',{name:'预览图片 截图.png'}).click();await expect(dialog.getByAltText('截图.png')).toBeVisible();await page.keyboard.press('Escape');
 await expect(dialog).toHaveCount(0);await page.screenshot({path:test.info().outputPath('amble-image-attachments-light.png')});
 await page.evaluate(()=>{document.documentElement.dataset.theme='dark';document.documentElement.classList.add('dark');});
 await message.getByRole('button',{name:'预览图片 截图.png'}).click();await expect(dialog.getByAltText('截图.png')).toBeVisible();await expect(dialog).toHaveCSS('opacity','1');await page.screenshot({path:test.info().outputPath('amble-image-preview-dark.png')});
 await page.keyboard.press('Escape');await page.setViewportSize({width:560,height:840});await message.getByRole('button',{name:'预览图片 截图.png'}).click();
 const box=await dialog.boundingBox();expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(561);
});

test('legacy image messages support previews and missing files show a useful error',async({page})=>{
 await prepare(page,'完成');await page.getByRole('button',{name:'批准本次',exact:true}).click();
 await page.evaluate(()=>{window.desktop!.readAttachmentImage=async()=>{throw Error('图片文件不可访问，可能已移动或删除');};const w=window as any;w.__demoRun.messages[0].text='旧的图片消息\n\n附件：\n/pasted/old.png';w.__emit();});
 const message=page.locator('[data-message-role="user"]');await expect(message.locator('[data-slot=bubble-content]')).toHaveText('旧的图片消息');await expect(message.getByText('图片不可用')).toBeVisible();
 await message.getByRole('button',{name:'预览图片 old.png'}).click();await expect(page.getByRole('dialog').getByRole('alert')).toContainText('图片文件不可访问，可能已移动或删除');
 await page.keyboard.press('Escape');await expect(page.getByRole('textbox',{name:'继续对话'})).toBeEditable();
});


test('100 Hz versioned streaming preserves terminal state, exact copied text and draft',async({page})=>{
 test.setTimeout(60000);await prepare(page,'');
 const require=createRequire(process.cwd()+'/package.json'),source=require('node:fs').readFileSync(require.resolve('./electron/run-events.mjs'),'utf8');
 await page.route('**/__probe/run-events.mjs',route=>route.fulfill({contentType:'text/javascript',body:source}));
 await page.evaluate(async()=>{
  const w=window as any;
  const {createRunPublisher}=await import(/* @vite-ignore */'/__probe/run-events.mjs');
  const publisher=createRunPublisher('100hz-regression'),run=w.__demoRun;
  run.status='running';run.approvals=[];run.messages=[{id:'u',role:'user',text:'Deterministic stream'},{id:'a',role:'assistant',phase:'final_answer',text:''}];
  w.desktop.getRunSnapshot=async()=>structuredClone(publisher.snapshot(run.id));w.__emitEvent(publisher.encode(run));
  w.__stream={sent:0,done:false,started:performance.now()};
  // Windows can wake timers later than 10 ms. Send all elapsed slots so the
  // producer rate is independent of timer granularity, then assert the rate.
  const tick=()=>{try{const due=Math.min(800,Math.floor((performance.now()-w.__stream.started)/10)+1);while(w.__stream.sent<due){const i=w.__stream.sent;run.messages[1].text+=i+' 中文😀\n';w.__emitEvent(publisher.encode(run));w.__stream.sent++;}if(w.__stream.sent===800){run.status='completed';w.__emitEvent(publisher.encode(run));w.__stream.done=true;w.__stream.elapsed=performance.now()-w.__stream.started;}else setTimeout(tick,5);}catch(error){w.__stream.error=String(error);w.__stream.done=true;}};tick();
 });
 await page.waitForFunction(()=>(window as any).__stream.sent>=30);
 const composer=page.getByRole('textbox',{name:'继续对话',exact:true});await composer.fill('Unsent draft during 100 Hz output');
 await page.waitForFunction(()=>(window as any).__stream.done,{},{timeout:30000});
 await expect(page.locator('.turn-actions')).toHaveCount(1);
 await expect(composer).toHaveValue('Unsent draft during 100 Hz output');
 await page.locator('.turn-actions').getByRole('button',{name:'拷贝',exact:true}).click();
 const copied=await page.evaluate(()=>(window as any).__copiedText),expected=Array.from({length:800},(_,i)=>i+' 中文😀\n').join('');
 const hash=(text:string)=>require('node:crypto').createHash('sha256').update(text).digest('hex');
 expect(hash(copied)).toBe(hash(expected));expect(copied.length).toBe(expected.length);
 const metrics=await page.evaluate(()=>(window as any).__stream);expect(metrics.error).toBeUndefined();expect(metrics.sent).toBe(800);expect(metrics.sent*1000/metrics.elapsed).toBeGreaterThan(90);
 await test.info().attach('stream-integrity',{body:JSON.stringify({sent:metrics.sent,elapsedMs:metrics.elapsed,rateHz:metrics.sent*1000/metrics.elapsed,length:copied.length,sha256:hash(copied),completed:true,draftPreserved:true}),contentType:'application/json'});
});

test('current model failures can be dismissed and an older turn cannot leave a warning in the composer',async({page})=>{
 await prepare(page,'Done');
 const update=async(id:string,startedAt:string)=>page.evaluate(({id,startedAt})=>{
  const w=window as any,run=w.__demoRun;
  run.messages[0].timing={startedAt:'2026-11-20T01:42:00Z'};
  run.modelChange={id,startedAt,state:'failed',effective:null,previous:{model:'old'},requested:{model:'deepseek-flash'},error:'模型切换已停止'};
  w.__emit();
 },{id,startedAt});
 const warning=page.getByRole('button',{name:/deepseek-flash.*模型切换失败/});
 await update('current','2026-11-20T01:42:01Z');await expect(warning).toBeVisible();
 await warning.click();await page.getByRole('button',{name:'关闭提示'}).click();await expect(warning).toHaveCount(0);
 await update('another-attempt','2026-11-20T01:42:02Z');await expect(warning).toBeVisible();
 await update('old','2026-11-20T01:41:23Z');await expect(warning).toHaveCount(0);
});

test('completed commentary folds behind the duration and turn ticks preview the question', async ({page}, testInfo) => {
 await page.setViewportSize({width:1280,height:820});
 await prepare(page, '');
 await page.evaluate(()=>{
  const w=window as any, run=w.__demoRun;
  run.status='completed';run.approvals=[];
  run.messages=['梳理消息列表的渲染路径','检查流式回复的更新频率','定位长会话的性能瓶颈','如何验证优化效果？'].flatMap((text,index)=>{
   const key='audit-'+index;
   return [
    {id:key,role:'user',text,timing:{startedAt:'2026-11-20T01:00:00Z',durationMs:69000,outcome:'completed'}},
    {id:'conversation:'+key,role:'assistant',phase:'commentary',agentRole:'conversation',text:'我会先检查消息更新和滚动行为，再整理回归验证步骤。'},
    {id:key+'-thought',role:'assistant',kind:'reasoning',text:'核对历史消息数量和流式更新时的阅读位置。'},
    {id:key+'-answer',role:'assistant',phase:'final_answer',text:index===3?'**先验证阅读位置，再比较渲染耗时。** 使用同一段长会话，分别记录发送消息、向上阅读和回到末尾三个动作。\n\n- 向上阅读时，新回复到达后应停留在原段落。\n- 回到末尾后，新消息应继续自动跟随。\n- 保持窗口尺寸和消息数量一致，比较两次录制结果。':'已记录检查结果，继续核对下一项。'}
   ];
  });
  w.__emit();
 });
 const turn=page.locator('[data-turn-id="audit-3"]');
 await expect(turn).toContainText('先验证阅读位置');
 await page.locator('.conversation-scroll:visible').evaluate(el=>{el.scrollTop=el.scrollHeight;});
 await page.evaluate(()=>document.fonts.ready);
 await page.screenshot({path:testInfo.outputPath('chat.png'),animations:'disabled'});
 const summary=turn.locator('.turn-progress-toggle');
 await expect(summary).toHaveAccessibleName(/用时 1 分 9 秒/);
 await expect(summary).not.toContainText('本轮已结束');
 await expect(turn.getByText('我会先检查消息更新和滚动行为，再整理回归验证步骤。')).toHaveCount(0);
 await summary.click();
 await expect(turn.getByText('我会先检查消息更新和滚动行为，再整理回归验证步骤。')).toBeVisible();
 const tick=page.getByRole('button',{name:'第 4 轮：如何验证优化效果？'});
 await expect(tick).toHaveText('');
 await tick.hover();
 await expect(page.getByRole('tooltip')).toContainText('如何验证优化效果？');
});

test('chat palette distinguishes inline code, links and the input surface',async({page},testInfo)=>{
 await page.setViewportSize({width:1280,height:820});
 await prepare(page,'验证 `scrollTop`、`scrollHeight` 和 `clientHeight`，再查看[滚动记录](https://example.org/log)。');
 const reply=page.locator('.markdown').filter({hasText:'滚动记录'}).last();
 await expect(reply.locator('code')).toHaveCount(3);
 await page.evaluate(()=>document.fonts.ready);
 await reply.screenshot({path:testInfo.outputPath('inline.png')});
 await expect(reply.locator('code').first()).toHaveCSS('background-color','rgb(240, 240, 240)');
 await expect(reply).toHaveCSS('color','rgb(41, 41, 41)');
 await expect(reply.getByRole('link')).toHaveCSS('color','rgb(65, 108, 194)');
 await expect(page.locator('main.chat-main')).toHaveCSS('background-color','rgb(255, 255, 255)');
 await expect(page.locator('.workspace-sidebar-container [data-slot=sidebar-inner]:visible')).toHaveCSS('background-color','rgb(248, 248, 248)');
});

for (const sample of [
 {kind:'camel identifier',prefix:'对照这条自动生成的测试名，确认失败的是哪一个场景：',value:'shouldRestoreFirstVisibleMessageAndPreserveOffsetAfterPrependingOlderConversationHistoryWhileAssistantResponseIsStreaming'},
 {kind:'file path',prefix:'先从诊断目录取出这次的滚动记录，核对 ',value:'/Users/gavin/Library/Application Support/Ambleloft/projects/chat-rendering/diagnostics/2026-11-20/scroll-anchor-snapshot.json'}
]) test(`a long inline ${sample.kind} wraps at component boundaries and copies verbatim`,async({page,context})=>{
 await page.setViewportSize({width:1394,height:947});
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await prepare(page,'- '+sample.prefix+'`'+sample.value+'`。');
 const code=page.locator('.conversation-content li code').filter({hasText:sample.value});
 const lines=await code.evaluate(el=>{
  const lines:string[]=[];
  let lastY=NaN;
  const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),range=document.createRange();
  for(let node=walker.nextNode();node;node=walker.nextNode()){
   for(let index=0;index<node.textContent!.length;index++){
    range.setStart(node,index);range.setEnd(node,index+1);
    const y=range.getBoundingClientRect().top;
    if(y!==lastY){lines.push('');lastY=y;}
    lines[lines.length-1]+=node.textContent![index];
   }
  }
  return lines;
 });
 expect(lines.length).toBeGreaterThan(1);
 expect(lines.join('')).toBe(sample.value);
 if(sample.kind==='file path'){
  for(const line of lines.slice(0,-1))expect(line).toMatch(/\/$/);
  expect(lines.some(line=>line.includes('Application Support/'))).toBe(true);
 }else{
  for(const continuation of lines.slice(1))expect(continuation).toMatch(/^[A-Z]/);
 }
 await code.evaluate(el=>{
  const range=document.createRange();range.selectNodeContents(el);
  const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);
 });
 await page.keyboard.press('ControlOrMeta+c');
 await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(sample.value);
});

test('standalone file links download, show one dismissible error and can be retried with a draft',async({page})=>{
 await prepare(page,'[下载配置表](</fixture/配置 表.xlsx>)');
 await page.evaluate(()=>{
  const w=window as any;
  w.__downloads=[];
  w.desktop.downloadArtifact=async(input:any)=>{
   w.__downloads.push(input);
   if(w.__downloads.length===1)throw Error("Error invoking remote method 'artifact:download': Error: 文件已移动");
  };
  w.__demoRun.status='completed';w.__demoRun.approvals=[];w.__emit();
 });
 const draft=page.getByRole('textbox',{name:'继续对话',exact:true});
 await draft.fill('未发送的草稿');
 const link=page.getByRole('link',{name:'下载配置表'});
 await link.click();
 const notice=page.getByRole('alert').filter({hasText:'文件已移动'});
 await expect(notice).toBeVisible();await expect(notice).not.toContainText('remote method');
 await notice.getByRole('button',{name:'关闭提示'}).click();await expect(notice).toHaveCount(0);
 await link.click();
 expect(await page.evaluate(()=>(window as any).__downloads)).toEqual(Array(2).fill({runId:'demo',path:'/fixture/配置 表.xlsx'}));
 await expect(notice).toHaveCount(0);await expect(draft).toHaveValue('未发送的草稿');
});

test('a guide stays in place with its focused field while the final answer streams',async({page})=>{
 await prepare(page,'正在整理结论。');
 await page.evaluate(()=>{
  const w=window as any, run=w.__demoRun;
  run.status='running';run.approvals=[];w.__emit();
  const flow={id:'stream-guide',runId:'demo',turnKey:'u',revision:1,status:'editing',step:0,drafts:{},
   template:{title:'配置引导',steps:[{id:'stack',title:'确认环境',fields:[{name:'stack',type:'text',label:'技术栈'}]},
   {id:'scope',title:'确认范围',fields:[{name:'scope',type:'text',label:'扫描范围'}]}],submit:{label:'提交'} }};
  w.desktop.forms.list=async()=>[structuredClone(flow)];
  w.desktop.forms.action=async(input:any)=>{
   if(input.action==='save')Object.assign(flow.drafts,{[flow.template.steps[flow.step].id]:input.values});
   if(input.action==='next'){
    if(flow.step===flow.template.steps.length-1)flow.status='completed';
    else flow.step++;
   }
   flow.revision++;w.__formsChanged();return structuredClone(flow);
  };
  w.__formsChanged();
 });
 const card=page.getByLabel('配置引导',{exact:true}),field=card.getByRole('textbox');
 await field.fill('C / C++');
 // Sample painted frames, including the transition from a short to an overflowing transcript.
 const drift=await field.evaluate(async input=>{
  const w=window as any, run=w.__demoRun,top=input.getBoundingClientRect().top;
  let max=0;
  for(let i=0;i<24;i++){
   run.messages.at(-1).text+='\n\n'+'逐项核对项目配置。'.repeat(10);
   w.__emit();
   await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
   max=Math.max(max,Math.abs(input.getBoundingClientRect().top-top));
  }
  return max;
 });
 expect(drift).toBeLessThanOrEqual(1);
 await expect(field).toBeFocused();await expect(field).toHaveValue('C / C++');
 await card.getByRole('button',{name:'下一步'}).click();
 await expect(card.getByText('第 2 / 2 步 · 确认范围')).toBeVisible();
 await page.setViewportSize({width:760,height:560});
 await field.fill('src/');
 await card.getByRole('button',{name:'提交',exact:true}).click();
 await expect(page.locator('[data-turn-id="u"]').getByLabel('配置引导',{exact:true})).toContainText('已提交');
 await expect(card).toHaveCount(1);
 await expect(page.getByRole('textbox',{name:'继续对话',exact:true})).toBeInViewport();
});

test('concurrent tools share one stable live row and replay individually after interruption',async({page})=>{
 await prepare(page,'');
 await page.setViewportSize({width:700,height:850});
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='running';r.approvals=[];r.questions=[];
  r.messages=[r.messages[0],{id:'ack',agentRole:'conversation',role:'assistant',phase:'commentary',text:'收到，分别核对三项。',order:1},
   {id:'milestone',role:'assistant',phase:'commentary',status:'completed',text:'先检查 **三个模块** 的配置。',order:2}];
  r.plans=[{turnKey:'u',steps:[{step:'核对结果',status:'inProgress'}]}];
  r.tools=[
   {id:'review',turnKey:'u',type:'analysis',label:'Audit',status:'running',detail:'',order:2,nativeLifecycle:[{status:'running',at:new Date().toISOString()}]},
   {id:'one',turnKey:'u',type:'commandExecution',label:'node first.js',status:'inProgress',detail:'first',order:3}
  ];
  w.__emit();
 });
 const slot=page.locator('.live-trace-activity');
 const row=slot.locator('.process-entry');
 const plan=page.getByLabel('任务清单');
 await expect(row).toHaveCount(1);
 await expect(row).toContainText('node first.js');
 await expect(page.getByText('收到，分别核对三项。',{exact:true})).toBeVisible();
 await expect(plan).toContainText('0/1');
 await expect(page.locator('.analysis-agent')).toContainText('开始工作');
 const firstMessage=page.locator('.process-milestone').filter({hasText:'先检查'});
 await expect(firstMessage.locator('strong')).toHaveText('三个模块');
 const originalMessage=await firstMessage.elementHandle();
 const original=await slot.elementHandle();
 const height=await slot.evaluate(el=>el.offsetHeight);
 const planTop=(await plan.boundingBox())!.y;
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.messages.push({id:'update',role:'assistant',phase:'commentary',status:'completed',order:6,text:'配置已读取，正在校验结果。'});
  r.tools.push(...['two','three'].map((id,i)=>({id,turnKey:'u',type:'commandExecution',label:'node '+id+'.js '+'--argument '.repeat(80),status:'inProgress',detail:id,order:4+i})));
  w.__emit();
 });
 await expect(row).toHaveCount(1);
 await expect(row).toContainText('node first.js');
 await expect(page.locator('.process-milestone')).toHaveText(['先检查 三个模块 的配置。','配置已读取，正在校验结果。']);
 for(const [i,next] of ['two','three',''].entries()){
  await page.evaluate(index=>{const w=window as any;w.__demoRun.tools[index+1].status='completed';w.__emit();},i);
  if(next)await expect(row).toContainText('node '+next+'.js');
  else await expect(row).toHaveText('子代理工作中');
  expect(await firstMessage.evaluate((el,initial)=>el===initial,originalMessage)).toBe(true);
  expect(await slot.evaluate((el,initial)=>el===initial,original)).toBe(true);
  expect(await slot.evaluate(el=>el.offsetHeight)).toBe(height);
  expect((await plan.boundingBox())!.y).toBeCloseTo(planTop,0);
 }
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.tools[0].status='completed';r.plans[0].steps[0].status='completed';w.__emit();});
 await expect(plan).toContainText('1/1');
 await expect(slot.getByRole('status')).toHaveText('等待下一步响应');
 await expect(page.locator('.analysis-agent')).toContainText('开始工作');
 await expect(page.locator('.analysis-agent')).toContainText('已完成');
 await page.evaluate(()=>{
  const w=window as any;
  w.__replayFlashed=false;
  const observer=new MutationObserver(records=>{
   for(const record of records)for(const node of record.addedNodes){
    if(node instanceof Element&&(node.matches('.commandExecution')||node.querySelector('.commandExecution')))w.__replayFlashed=true;
   }
  });
  observer.observe(document.querySelector('.turn-progress')!,{childList:true,subtree:true});
  w.__finishTraceCheck=()=>{observer.disconnect();return w.__replayFlashed;};
  w.__demoRun.status='interrupted';w.__emit();
 });
 const toggle=page.locator('.turn-progress-toggle');
 await expect(toggle).toHaveAttribute('aria-expanded','false');
 expect(await page.evaluate(()=>(window as any).__finishTraceCheck())).toBe(false);
 await toggle.click();
 const history=page.locator('.process-panel .process-entry.commandExecution');
 await expect(history).toHaveCount(3);
 await expect(history.locator('.activity-tool-summary')).toHaveText([/node first/,/node two/,/node three/]);
 await history.nth(1).getByRole('button').click();
 await expect(history.nth(1).getByLabel('工具输出',{exact:true})).toHaveText('two');
});

test('idle Trace feedback follows actual activity and stays out of history',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='running';r.approvals=[];r.messages=[r.messages[0],{id:'update',role:'assistant',phase:'commentary',status:'completed',text:'检查完配置，接下来读文件。',order:1}];
  r.tools=[];w.__emit();
 });
 const slot=page.locator('.live-trace-activity');
 const wait=slot.getByRole('status',{name:''}).filter({hasText:'等待下一步响应'});
 await expect(wait).toBeVisible();
 await page.evaluate(()=>{
  const w=window as any;w.__demoRun.tools.push({id:'cmd',turnKey:'u',order:2,type:'commandExecution',label:'cat report.md',status:'inProgress',detail:''});w.__emit();
 });
 await expect(slot).toContainText('report.md');await expect(wait).toHaveCount(0);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.tools[0].status='completed';w.__emit();});
 await expect(wait).toBeVisible();
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages.push({id:'think',role:'assistant',kind:'reasoning',status:'running',order:3,text:'核对结果'});w.__emit();});
 await expect(slot).toContainText('思考中');await expect(wait).toHaveCount(0);
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.messages[2].status='completed';r.status='waiting';r.approvals=[{id:'ask',method:'commandExecution',detail:'{"command":"cat report.md"}'}];w.__emit();});
 await expect(page.getByLabel('待执行命令')).toHaveText('cat report.md');
 await expect(slot).toBeEmpty();
 await page.evaluate(()=>{const w=window as any;w.__demoRun.approvals=[];w.__demoRun.status='completed';w.__emit();});
 const toggle=page.locator('.turn-progress-toggle');await expect(toggle).toHaveAttribute('aria-expanded','false');await toggle.click();
 await expect(page.locator('.process-panel')).toContainText('report.md');
 await expect(page.locator('.process-panel')).not.toContainText('等待下一步响应');
});

test('batched fast tools stay readable between thinking and waiting without replaying every command',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='running';r.approvals=[];r.tools=[];
  r.messages=[r.messages[0],{id:'reason',role:'assistant',kind:'reasoning',status:'running',order:1,text:'检查输入'}];
  w.__emit();
 });
 const slot=page.locator('.live-trace-activity');
 await expect(slot).toContainText('思考中');
 const height=await slot.evaluate(el=>el.offsetHeight);
 await page.clock.install();
 await page.clock.pauseAt(new Date(Date.now()+1000));
 const emitFast=(id:string)=>page.evaluate(id=>{
  const w=window as any,r=w.__demoRun;
  // No running snapshot reaches the renderer, and the next reasoning is already live.
  r.tools.push({id,type:'commandExecution',label:'cat '+id+'.ts',status:'completed',order:r.tools.length+2,detail:'',turnKey:'u'});
  r.messages[1].order=r.tools.length+10;w.__emit();
 },id);
 await emitFast('first');await page.clock.runFor(100);
 await expect(slot).toHaveText('已读取文件 first.ts');
 await emitFast('second');await page.clock.runFor(100);
 await emitFast('third');await page.clock.runFor(500);
 await expect(slot).toHaveText('已读取文件 first.ts');
 await page.clock.runFor(700);await expect(slot).toHaveText('已读取文件 third.ts');
 await page.clock.runFor(1250);await expect(slot).toContainText('思考中');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages[1].status='completed';w.__emit();});
 await page.clock.runFor(50);await expect(slot).toHaveText('等待下一步响应');
 expect(await slot.evaluate(el=>el.offsetHeight)).toBe(height);
});

test('commentary hands off to native spawn, initialization and running in the same live slot',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='running';r.approvals=[];r.tools=[];
  r.messages=[r.messages[0],{id:'progress',role:'assistant',phase:'commentary',order:1,text:'先并行核对两个模块。'}];w.__emit();
 });
 const slot=page.locator('.live-trace-activity');
 await expect(slot).toHaveText('等待下一步响应');
 const original=await slot.elementHandle(),height=await slot.evaluate(el=>el.offsetHeight);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages[1].status='running';w.__emit();});
 await expect(slot).toHaveText('正在接收进展');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.startingSubagents=true;w.__emit();});
 await expect(slot).toHaveText('正在启动子代理');await expect(page.locator('.analysis-agent')).toHaveCount(0);
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;delete r.startingSubagents;r.tools=[{id:'child',nativeThreadId:'native',type:'analysis',label:'Module review',order:2,turnKey:'u',status:'pending',detail:''}];w.__emit();});
 await expect(slot).toHaveText('正在启动子代理');await expect(page.locator('.analysis-agent')).toContainText('初始化中');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.tools[0].status='running';w.__emit();});
 await expect(slot).toHaveText('子代理工作中');await expect(page.locator('.analysis-agent')).toContainText('开始工作');
 expect(await slot.evaluate((el,previous)=>el===previous,original)).toBe(true);
 expect(await slot.evaluate(el=>el.offsetHeight)).toBe(height);
});

test('latest execution message sweeps once across text appends and hands off to the next event',async({page})=>{
 await prepare(page,'');
 await page.clock.install();
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  Object.assign(r,{status:'running',approvals:[],tools:[],messages:[r.messages[0],{id:'update',role:'assistant',phase:'commentary',order:1,text:'检查消息顺序。'}]});
  w.__emit();
 });
 const owner=page.locator('[data-trace-sweeping]');
 await expect(owner).toHaveCount(1);await expect(owner).toHaveText('检查消息顺序。');
 await expect(owner).toHaveCSS('animation-iteration-count','1');
 const sweep=await owner.evaluateHandle(el=>el.getAnimations()[0]);
 await page.clock.runFor(1000);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages[1].text+='\n\n收到第二段。';w.__emit();});
 await expect(owner).toContainText('收到第二段。');
 expect(await owner.evaluate((el,previous)=>el.getAnimations()[0]===previous,sweep)).toBe(true);
 await page.clock.runFor(1100);await expect(owner).toHaveCount(0);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.messages[1].text+='继续补全。';w.__emit();});
 await expect(page.locator('.process-milestone')).toContainText('继续补全。');await expect(owner).toHaveCount(0);
 await page.evaluate(()=>{const w=window as any;w.__demoRun.tools=[{id:'inspect',turnKey:'u',type:'commandExecution',order:2,label:'echo inspect',status:'running',detail:''}];w.__emit();});
 await expect(owner).toHaveCount(1);await expect(owner).toContainText('echo inspect');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.tools[0].status='completed';r.tools.push({id:'review',nativeThreadId:'review',turnKey:'u',type:'analysis',order:3,status:'running',label:'Module review',detail:''});w.__emit();});
 await expect(owner).toHaveCount(1);await expect(owner).toHaveText('Module review');
 await page.evaluate(()=>{const w=window as any;w.__demoRun.status='interrupted';w.__emit();});
 await expect(owner).toHaveCount(0);
 await page.locator('.turn-progress-toggle').click();await expect(page.locator('.process-panel')).toBeVisible();await expect(owner).toHaveCount(0);
});

test('a selected paragraph in a long streamed answer survives completion at the same position',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;r.status='running';r.approvals=[];
  r.messages=[r.messages[0],{id:'trace',kind:'reasoning',role:'assistant',text:'思考完成'},
   {id:'live-answer',role:'assistant',agentRole:'conversation',phase:'commentary',text:Array.from({length:65},(_,i)=>'阅读段落 '+i).join('\n\n')}];
  w.__emit();
 });
 const answer=page.locator('[data-answer-id="live-answer"]'),viewport=page.locator('.conversation-scroll');
 await expect(answer.locator('p')).toHaveCount(65);
 await viewport.hover();await page.mouse.wheel(0,680);
 await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(300);
 const before=await answer.evaluate(el=>{
  const rect=el.closest('.conversation-scroll')!.getBoundingClientRect();
  const p=[...el.querySelectorAll('p')].find(p=>p.getBoundingClientRect().top>rect.top+32)!;
  getSelection()!.selectAllChildren(p);
  return {text:p.textContent,top:p.getBoundingClientRect().top};
 });
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;r.messages.at(-1).phase='final_answer';
  r.status='completed';w.__emit();
 });
 await expect(page.locator('.turn-progress-toggle')).toContainText('本轮已结束');
 const paragraph=answer.getByText(before.text!,{exact:true});
 await expect.poll(()=>paragraph.evaluate(el=>el.getBoundingClientRect().top)).toBeCloseTo(before.top,0);
 expect(await page.evaluate(()=>getSelection()?.toString())).toBe(before.text);
});

for(const reduced of [false,true])test(`one-shot answer outside the viewport aligns once (reduced motion: ${reduced})`,async({page})=>{
 await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
 await prepare(page,'');
 await page.evaluate(()=>{const w=window as any,r=w.__demoRun;r.status='running';r.approvals=[];r.messages=[r.messages[0]];w.__emit();});
 await expect(page.locator('[data-answer-id]')).toHaveCount(0);
 const samples=await page.evaluate(async()=>{
  const w=window as any,r=w.__demoRun;
  // The provider publishes its accumulated progress and complete answer together.
  r.messages.push({id:'before-final',role:'assistant',agentRole:'conversation',phase:'commentary',text:'此前的进展。\n\n'.repeat(55)},
   {id:'single-final',role:'assistant',phase:'final_answer',text:'最终结论。\n\n'.repeat(90)});
  w.__emit();
  const points:number[]=[];const start=performance.now();
  while(performance.now()-start<600){
   await new Promise(requestAnimationFrame);
   const el=document.querySelector('[data-answer-id="single-final"]');
   if(el)points.push(el.getBoundingClientRect().top-el.closest('.conversation-scroll')!.getBoundingClientRect().top);
  }
  return points;
 });
 expect(Math.abs(samples.at(-1)!-14)).toBeLessThanOrEqual(1);
 const intermediate=samples.filter(x=>x>16&&x<samples[0]-2);
 if(reduced)expect(intermediate).toHaveLength(0);
 else expect(new Set(intermediate).size).toBeGreaterThan(2);
});

test('a newly appended turn releases its prompt anchor when the long answer becomes readable',async({page})=>{
 await page.setViewportSize({width:800,height:840});
 await prepare(page,'较早的回答。\n\n'.repeat(85));
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;r.status='running';r.approvals=[];
  r.messages.push({id:'next-question',role:'user',text:'请展开说明。'});w.__emit();
 });
 const turn=page.locator('[data-turn-id="next-question"]');
 await expect(turn.getByText('请展开说明。')).toBeInViewport();
 const points=await turn.evaluate(async el=>{
  const w=window as any,r=w.__demoRun,view=el.closest('.conversation-scroll')!;
  const message={id:'whole-answer',role:'assistant',agentRole:'conversation',phase:'commentary',text:'长回复中的一段。\n\n'.repeat(90)};
  r.messages.push(message);w.__emit();
  const points:number[]=[];
  const start=performance.now();
  while(performance.now()-start<550){
   await new Promise(requestAnimationFrame);
   const article=el.querySelector('[data-answer-id="whole-answer"]');
   if(!article)continue;
   points.push(article.getBoundingClientRect().top-view.getBoundingClientRect().top);
   if(points.length===5){message.phase='final_answer';r.status='completed';w.__emit();}
  }
  return points;
 });
 expect(points.length).toBeGreaterThan(5);
 expect(Math.max(...points)-Math.min(...points)).toBeLessThan(2);
});

for(const scenario of ['direct','worker','reduced motion'] as const)test(`short answer stays readable as the turn finishes: ${scenario}`,async({page})=>{
 const worker=scenario!=='direct';
 if(scenario==='reduced motion')await page.emulateMedia({reducedMotion:'reduce'});
 await prepare(page,'');
 await page.setViewportSize({width:680,height:780});
 await page.evaluate(worker=>{
  const w=window as any,r=w.__demoRun;
  r.status='running';r.approvals=[];r.tools=[];r.messages=[r.messages[0]];
  if(worker)r.messages.push({id:'plan',role:'assistant',phase:'commentary',text:'核对项目里的文件。'});
  r.messages.push({id:'result',role:'assistant',agentRole:worker?undefined:'conversation',phase:'final_answer',text:'**三个文件**都已核对。'});
  w.__emit();
 },worker);
 // The lazy plain-text preview also has a paragraph. Observe the rendered
 // answer so the preview handoff cannot be mistaken for a completion remount.
 const answer=page.locator('[data-answer-id="result"] p').filter({has:page.locator('strong')});
 await expect(answer).toBeInViewport();
 await page.evaluate(()=>document.fonts.ready);
 const positions=await answer.evaluate(async (paragraph,animateFold)=>{
  const top=()=>{if(!paragraph.isConnected)throw Error('Answer paragraph was remounted');return paragraph.getBoundingClientRect().top;};
  const samples=[top()],w=window as any;
  const article=paragraph.closest<HTMLElement>('[data-answer-id]')!;
  let fold:Animation|undefined;
  const animate=article.animate;
  if(animateFold){
   article.animate=function(keyframes,options){
    const animation=animate.call(this,keyframes,options);
    if(Array.isArray(keyframes)&&keyframes.some(frame=>'paddingBlockStart' in frame)){
     animation.pause();
     animation.currentTime=0;
     fold=animation;
    }
    return animation;
   };
  }
  w.__demoRun.status='completed';w.__emit();
  const start=performance.now();
  while(performance.now()-start<500){
   await new Promise(requestAnimationFrame);
   if(!animateFold)samples.push(top());
   if(fold)break;
  }
  if(animateFold){
   if(!fold)throw Error('Expected the trace to fold with an animation');
   const duration=fold.effect!.getComputedTiming().duration as number;
   // Sample equal animation-time intervals even if the CI renderer drops frames.
   for(let step=0;step<=12;step++){
    fold.currentTime=duration*step/12;
    samples.push(top());
   }
   fold.finish();
   samples.push(top());
  }
  return samples;
 },scenario==='worker');
 const maxStep=Math.max(...positions.slice(1).map((value,i)=>Math.abs(value-positions[i])));
 if(worker){
  expect(positions[0]-positions.at(-1)!).toBeGreaterThan(10);
  if(scenario==='reduced motion')expect(new Set(positions.slice(positions.findIndex(y=>y!==positions[0]))).size).toBe(1);
  else expect(maxStep).toBeLessThan((positions[0]-positions.at(-1)!)/2);
 }else expect(Math.max(...positions)-Math.min(...positions)).toBeLessThan(2);
});

test('native choice, streamed article and completion keep one mounted surface and a stable reading position',async({page})=>{
 await prepare(page,'Initial answer');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='running';r.approvals=[];r.tools=[];r.messages=[{id:'u',role:'user',text:'Prepare a comparison'}];
  const path=(key:string)=>({'@path':'/view/'+key});
  const view={options:['Workspace A','Workspace B'],busy:false,choose:true};
  const update=(value:any)=>({updateDataModel:{path:'/view',value}});
  w.__opens=0;
  w.desktop.taskApps={
   onClosed:()=>()=>{},close:async()=>{},open:async()=>{w.__opens++;return {sessionId:'session',surface:[
    {createSurface:{surfaceId:'card'}},
    {updateComponents:{components:[{id:'root'},
     {id:'choice',component:'Choice',name:'target',label:'Workspace',options:path('options'),placeholder:'Select',visible:path('choose')},
     {id:'link',component:'Button',label:'Continue',visible:path('choose'),action:{event:{name:'connect',context:{target:{'@path':'/draft/target'}}}}},
     {id:'watch',component:'Refresh',watch:path('busy')},
    ]}},
    {updateDataModel:{path:'/draft',value:{}}},update(view)
   ]}},
   rpc:async()=>({result:[update(view)]})
  };
  r.taskApps=[{id:'a',title:'Compare',turnKey:'u',extensionId:'test.app',extensionName:'Example',resourceUri:'a2ui:card'}];
  w.__emit();
 });
 const card=page.locator('[data-task-surface="a"]'),select=card.getByLabel('Workspace');
 await expect(select).toBeEnabled();
 await expect(card.getByText('Continue')).toBeDisabled();
 await select.selectOption('Workspace B');
 await expect(card.getByText('Continue')).toBeEnabled();
 const pos=()=>card.evaluate(el=>el.getBoundingClientRect().top);
 const top=await pos();
 for(const [i,status] of ['running','running','completed'].entries()){
  await page.evaluate(({i,status})=>{
   const w=window as any,r=w.__demoRun;
   r.status=status;
   r.messages=[r.messages[0],{id:'a1',role:'assistant',text:'Comparing quotes. '.repeat(i?16:1)}];
   w.__emit();
  },{i,status});
  const article=page.locator('[data-answer-id="a1"]');
  await expect(article).toContainText('Comparing quotes.');
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
  expect(await article.evaluate(el=>{
   const w=window as any;
   w.__article??=el;
   return el===w.__article;
  })).toBe(true);
  expect(Math.abs(await pos()-top)).toBeLessThan(8);
  await expect(select).toHaveValue('Workspace B');
 }
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.messages.push({id:'automatic',role:'user',text:'Ready',taskEvent:{source:'Example',appId:'a'}});
  w.__emit();
 });
 await expect(page.locator('[data-task-event="automatic"]')).toBeVisible();
 await expect(select).toHaveValue('Workspace B');
 expect(await page.evaluate(()=>(window as any).__opens)).toBe(1);
});

async function nativeSurface(page:import('@playwright/test').Page){
 await prepare(page,'Configuration ready');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='completed';r.approvals=[];r.tools=[];
  const path=(key:string)=>({'@path':'/view/'+key});
  const button=(id:string,label:string,context:any={})=>({id,component:'Button',variant:'outline',label,action:{event:{name:id,context}}});
  const long='unbrokenIdentifier'.repeat(9);
  const draft={choice:'Alpha',n:3,other:''};
  const metrics=[['顶层网表','netlists/mirror.sp'],['测试平台','dc.cir'],['工艺角','TT / SS / FF'],['仿真器','ngspice 39'],['工艺模型','Demo · MODEL-001'],['扫描','vout · 0 → 1.8 V · 181 点'],['文件摘要','012345abcdef']];
  const view=w.__view={draftRevision:'1',metrics,details:'预检通过 · 10 分钟内有效。运行时会再次校验版本。',busy:false,options:['Alpha','Beta'],edit:false,ready:true,long,
   rows:[[long,1,2],[3]],series:[{name:long,points:[[0,1.23456e-10],[1,1.23456e-10]]}]};
  const patch=(path:string,value:any)=>({updateDataModel:{path,value}});
  const components=[{id:'root'},{id:'info',component:'Text',text:path('details')},
   {id:'metrics',component:'Metrics',items:path('metrics'),visible:path('ready')},
   {...button('proceed','确认运行'),visible:path('ready')},
   {id:'fields',component:'Fields',visible:path('edit'),fields:[{name:'n',min:1,max:10,label:'Number',unit:'ms'},{name:'rate',min:1,max:4,options:[1,3],label:'Rate',unit:'Hz'}]},
   ...['choice','other'].map(name=>({id:name,component:'Choice',name,label:name,options:path('options'),placeholder:'Select',visible:path('edit')})),
   {...button('apply','Use selection',{choice:{'@path':'/draft/choice'}}),visible:path('edit')},
   {id:'table',component:'Table',visible:path('stress'),columns:['Result','Measured','Delta'],rows:path('rows')},
   {id:'chart',component:'LineChart',visible:path('stress'),series:path('series'),title:'Plot',xLabel:'x',yLabel:'y'},
   {...button('long',long),visible:path('stress')},
   {id:'watch',component:'Refresh',watch:path('busy')}];
  w.__actions=[];
  w.desktop.taskApps={onClosed:()=>()=>{},close:async()=>{},open:async()=>({sessionId:'session',surface:[
    {createSurface:{surfaceId:'card'}},{updateComponents:{components}},patch('/draft',draft),patch('/view',view)
  ]}),rpc:async({message}:any)=>{
    if(message.params)w.__actions.push(message.params.action);
    if(w.__pause)await new Promise(resolve=>w.__resume=resolve);
    return structuredClone({result:[patch('/draft',draft),patch('/view',view)]});
  }};
  r.taskApps=[{id:'sample',title:'打开仿真配置',turnKey:'u',extensionId:'test.app',extensionName:'Example',resourceUri:'a2ui:card'}];w.__emit();
 });
 const card=page.locator('[data-task-surface=sample]');
 await expect(card.getByText('确认运行')).toBeEnabled();
 return card;
}

test('A2UI metric bounds, long content, controls and chart at chat widths',async({page},info)=>{
 const card=await nativeSurface(page);
 const overflow=()=>card.evaluate(el=>[el,...el.querySelectorAll<HTMLElement>('form,[data-slot=item],[data-slot=item-content],[data-slot=item-title],[data-slot=badge],[data-slot=field],button,[role=status]')]
  .filter(n=>n.scrollWidth>n.clientWidth+1||n.scrollHeight>n.clientHeight+1)
  .map(n=>[n.getAttribute('data-slot')||n.tagName,n.textContent?.slice(0,32),n.scrollWidth,n.clientWidth]));
 await expect(card.locator('[data-slot=item]')).toHaveCount(7);
 await card.screenshot({path:info.outputPath('preflight.png'),animations:'disabled'});
 expect(await overflow()).toEqual([]);
 await page.evaluate(()=>{const v=(window as any).__view;v.stress=true;v.metrics.push([v.long,v.long,'warn']);v.details=v.long});
 await card.getByText('刷新状态').click();
 await card.getByRole('button',{name:'Plot'}).click();
 await expect(card.getByRole('img',{name:'Plot'})).toBeVisible();
 for(const [width,scale] of [[1240,1],[820,1.25],[390,1],[320,1.25]]){
   await page.setViewportSize({width,height:840});
   await page.evaluate(zoom=>document.documentElement.style.zoom=String(zoom),scale);
   await expect.poll(overflow).toEqual([]);
   await expect(card.locator('tbody tr').last().locator('td')).toHaveCount(3);
   await expect.poll(()=>card.locator('svg[role=img]').evaluate(svg=>{
    const box=svg.getBoundingClientRect();
    return [...svg.querySelectorAll('text')].filter(t=>{const b=t.getBoundingClientRect();return b.left<box.left-1||b.right>box.right+1}).map(t=>t.textContent);
   })).toEqual([]);
 }
});

test('A2UI validates just the submitted fields and keeps local edits during a read',async({page})=>{
 const card=await nativeSurface(page);
 const choice=card.getByLabel('choice',{exact:true});
 const sync=()=>page.evaluate(()=>window.dispatchEvent(new CustomEvent('task-surface:changed',{detail:{runId:'demo',extensionId:'test.app'}})));
 await page.evaluate(()=>Object.assign((window as any).__view,{edit:true,ready:false,draftRevision:'2'}));
 await sync();
 await expect(choice).toHaveValue('Alpha');
 await expect(card.getByLabel('Rate',{exact:true})).toHaveValue('');
 await page.evaluate(()=>{const w=window as any;w.__pause=true;w.__view.draftRevision='3'});
 await sync();
 await page.waitForFunction(()=>!!(window as any).__resume);
 await choice.selectOption('Beta');
 await card.getByLabel('Number',{exact:true}).fill('7');
 await page.evaluate(()=>{const w=window as any;w.__pause=false;w.__resume()});
 await expect(card.getByText('参数已修改，尚未提交')).toBeVisible();
 await expect(choice).toHaveValue('Beta');
 await expect(card.getByLabel('Number',{exact:true})).toHaveValue('7');
 await card.getByText('Use selection').click();
 await expect.poll(()=>page.evaluate(()=>(window as any).__actions.map((a:any)=>a.context))).toEqual([{choice:'Beta'}]);
 await expect(card.getByText('参数已修改，尚未提交')).toHaveCount(0);
 await choice.selectOption('Beta');
 await page.evaluate(()=>{(window as any).__view.options=['Alpha']});
 await sync();
 await expect(choice).toHaveValue('');
 await expect(card.getByText('Use selection')).toBeDisabled();
 await page.evaluate(()=>{(window as any).__view.edit=false});
 await sync();
 await expect(choice).toHaveCount(0);
});

for(const detail of ['inline','preview','delayed'] as const)test(`extension follow-up keeps the streamed answer in place through completion (${detail})`,async({page})=>{
 await prepare(page,'Earlier reply.\n\n'.repeat(60));
 await page.evaluate(detail=>{
  const w=window as any,r=w.__demoRun;
  const record=JSON.stringify({arguments:{operationId:'sample.read'},result:{value:'x'.repeat(3000)}});
  let release:()=>void;
  const ready=new Promise<void>(resolve=>{release=resolve;});
  w.releaseDetail=()=>release();
  w.desktop.getToolText=async()=>{
   if(detail==='delayed')await ready;
   return {text:record,total:record.length};
  };
  r.approvals=[];r.status='running';
  r.messages.push({id:'question',role:'user',text:'读取两个结果，比较收益和代价。'});
  r.tools=[{id:'read',turnKey:'question',type:'mcpToolCall',label:'extension_invoke_operation',
    detailPreview:detail!=='inline',detail:detail==='inline'?record:record.slice(-2048),status:'completed'}];
  w.__emit();
 },detail);
 const turn=page.locator('[data-turn-id="question"]');
 await expect(turn).toBeInViewport();
 const answer=turn.locator('[data-answer-id="comparison"]');
 for(let lines=1;lines<=24;lines+=3){
  await page.evaluate(lines=>{
   const w=window as any,r=w.__demoRun;
   if(lines===1)r.messages.push({id:'comparison',role:'assistant',status:'inProgress'});
   r.messages.at(-1).text='- 核对输入和运行条件，比较测量结果。\n'.repeat(lines);
   w.__emit();
  },lines);
  await expect(answer.locator('li')).toHaveCount(lines);
 }
 await expect(answer).toBeInViewport();
 const offsets=await answer.evaluate(async el=>{
  const w=window as any,r=w.__demoRun,view=el.closest('.conversation-scroll')!;
  const sample=()=>view.querySelector('[data-answer-id="comparison"]')!.getBoundingClientRect().top-view.getBoundingClientRect().top;
  const frame=()=>new Promise(requestAnimationFrame);
  await frame();await frame();
  const positions=[sample()];
  Object.assign(r.messages.at(-1),{phase:'final_answer',status:'completed'});r.status='completed';w.__emit();
  for(let i=0;i<24;i++){
   if(i===8)w.releaseDetail();
   await frame();positions.push(sample());
  }
  return positions;
 });
 await expect(answer.locator('li')).toHaveCount(22);
 expect(Math.max(...offsets)-Math.min(...offsets)).toBeLessThan(3);
});

test('an unseen final answer waits for paged knowledge evidence before showing verified quotes',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  const hit={knowledgeBaseId:'kb',chunkId:'a',title:'使用说明',text:'在这里核对原始内容。'};
  const record=JSON.stringify({arguments:{operationId:'local.weknora.search',input:{}},
   result:{structuredContent:{ok:true,value:{hits:[hit]}}}});
  const ready=new Promise<void>(resolve=>{w.releaseDetail=resolve;});
  w.desktop.getToolText=async()=>{await ready;return {text:record,total:record.length};};
  r.status='completed';r.approvals=[];
  r.tools=[{id:'kb',turnKey:'u',type:'mcpToolCall',label:'extension_invoke_operation',
    detailPreview:true,detail:record.slice(-30),status:'completed'}];
  r.messages=[r.messages[0],{id:'verified',role:'assistant',phase:'final_answer',
   text:JSON.stringify({citations:[{call:1,...hit,quote:'核对原始内容'}]})}];
  w.__emit();
 });
 const answer=page.locator('[data-answer-id="verified"]');
 await expect(answer).toContainText('正在核对工具记录');
 await expect(answer).not.toContainText('核对原始内容');
 await page.evaluate(()=>(window as any).releaseDetail());
 await expect(answer).toContainText('原文');
 await expect(answer).toContainText('核对原始内容');
 await expect(answer).not.toContainText('citations');
});

test('failed WeKnora lookup cannot hide a saved GitHub answer',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='completed';r.approvals=[];
  r.messages=[r.messages[0],{id:'final-github',role:'assistant',status:'completed',text:'## GitHub 核对结果\n\n已从仓库 README 确认两者的关系。'}];
  r.tools=[{id:'failed-kb',type:'mcpToolCall',label:'extension_invoke_operation',turnKey:'u',status:'failed',
   detail:JSON.stringify({arguments:{operationId:'local.weknora.search'},result:{isError:true}})},
   {id:'github',type:'commandExecution',label:'读取 GitHub README',turnKey:'u',status:'completed',detail:'读取成功'}];
  w.__emit();
 });
 const answer=page.locator('[data-answer-id="final-github"]');
 await expect(answer.getByRole('heading',{name:'GitHub 核对结果'})).toBeVisible();
 await expect(answer).toContainText('已从仓库 README 确认两者的关系');
 await expect(answer.getByText(/WeKnora 工具记录无法核对/)).toBeVisible();
});

test('ordinary prose renders while paged evidence is pending and survives partial evidence failure',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  const hit={knowledgeBaseId:'kb',chunkId:'payload',title:'已核实资料',text:'可核对的片段。'};
  const record=JSON.stringify({arguments:{operationId:'local.weknora.search'},result:{structuredContent:{ok:true,value:{hits:[hit]}}}});
  const ready=new Promise<void>(resolve=>{w.releaseDetail=resolve});
  w.desktop.getToolText=async({toolId}:any)=>{await ready;if(toolId==='unrelated')throw Error('Unavailable');return {text:record,total:record.length}};
  r.status='completed';r.approvals=[];
  r.messages=[r.messages[0],{id:'prose',role:'assistant',phase:'final_answer',text:'## 正文先显示\n\n这是原本保存的答案。'}];
  const base={turnKey:'u',type:'mcpToolCall',label:'extension_invoke_operation'};
  r.tools=[{...base,id:'failed',status:'failed',detail:JSON.stringify({arguments:{operationId:'local.weknora.search'},result:{isError:true}})},
   {...base,id:'unrelated',status:'completed',detailPreview:true,detail:'partial'},
   {...base,id:'success',status:'completed',detailPreview:true,detail:record.slice(-30)}];
  w.__emit();
 });
 const answer=page.locator('[data-answer-id="prose"]');
 const heading=answer.getByRole('heading',{name:'正文先显示'});
 await expect(heading).toBeVisible();
 await expect(answer.getByText('正在核对工具记录…',{exact:true})).toBeVisible();
 await expect(answer).not.toContainText('可核对的片段');
 const before=await heading.elementHandle();
 await page.evaluate(()=>(window as any).releaseDetail());
 await expect(answer).toContainText('可核对的片段');
 await expect(answer).toContainText('部分 WeKnora 工具记录无法核对');
 await expect(heading).toBeVisible();expect(await before?.evaluate(node=>node.isConnected)).toBe(true);
});

test('unavailable evidence never promotes a citation-only proposal into a verified quote',async({page})=>{
 await prepare(page,'');
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.status='completed';r.approvals=[];
  r.messages=[r.messages[0],{id:'unverified',role:'assistant',phase:'final_answer',
   text:JSON.stringify({citations:[{call:1,knowledgeBaseId:'kb',chunkId:'x',title:'未取得的资料',quote:'这段文字没有证据'}]})}];
  r.tools=[{id:'failed',type:'mcpToolCall',label:'extension_invoke_operation',turnKey:'u',status:'failed',
   detail:JSON.stringify({arguments:{operationId:'local.weknora.search'},result:{isError:true}})}];
  w.__emit();
 });
 const answer=page.locator('[data-answer-id="unverified"]');
 await expect(answer).toContainText('未展示对应原文引用');
 await expect(answer).not.toContainText('这段文字没有证据');
 await expect(answer.getByText('原文',{exact:true})).toHaveCount(0);
});

test('the first paragraph stays put when final phase precedes turn completion',async({page})=>{
 await prepare(page,'Earlier reply.\n\n'.repeat(48));
 await page.evaluate(()=>{
  const w=window as any,r=w.__demoRun;
  r.approvals=[];r.status='running';
  r.messages.push({id:'follow',role:'user',text:'比较两次测量结果。'});
  r.tools=[{id:'read',turnKey:'follow',type:'mcpToolCall',label:'extension_invoke_operation',
    detail:JSON.stringify({arguments:{operationId:'sample.read'}}),status:'completed'}];
  w.__emit();
 });
 const turn=page.locator('[data-turn-id="follow"]');
 await expect(turn).toBeInViewport();
 await page.evaluate(()=>{
  const w=window as any;
  w.__demoRun.messages.push({id:'answer',role:'assistant',status:'inProgress',text:'核对输入。\n\n分项说明。\n\n结论。'});
  w.__emit();
 });
 const prose=turn.locator('[data-answer-id="answer"]');
 await expect(prose.locator('p')).toHaveCount(3);
 const offsets=await turn.evaluate(async row=>{
  const w=window as any,r=w.__demoRun,view=row.closest('.conversation-scroll')!;
  const sample=()=>row.querySelector('[data-answer-id="answer"] p')!.getBoundingClientRect().top-view.getBoundingClientRect().top;
  const frame=()=>new Promise(requestAnimationFrame);
  await frame();await frame();
  const positions=[sample()];
  Object.assign(r.messages.at(-1),{phase:'final_answer',status:'completed'});w.__emit();
  for(let i=0;i<18;i++){
   if(i===5){r.status='completed';w.__emit();}
   await frame();positions.push(sample());
  }
  return positions;
 });
 expect(Math.max(...offsets)-Math.min(...offsets),JSON.stringify(offsets)).toBeLessThan(3);
});

for(const outcome of ['unchanged','removed','revised'])test('A2UI surface click during a background read · '+outcome,async({page})=>{
 const card=await nativeSurface(page);
 const choice=card.getByLabel('choice',{exact:true}),go=card.getByText('Use selection');
 const sync=()=>page.evaluate(()=>window.dispatchEvent(new CustomEvent('task-surface:changed',{detail:{runId:'demo',extensionId:'test.app'}})));
 await page.evaluate(()=>Object.assign((window as any).__view,{edit:true,ready:false,draftRevision:'2'}));
 await sync();
 await expect(choice).toHaveValue('Alpha');
 await page.evaluate(()=>{(window as any).__pause=true});
 await sync();
 await page.waitForFunction(()=>!!(window as any).__resume);
 await choice.selectOption('Beta');
 await go.click();
 await expect(go).toBeDisabled();
 expect(await page.evaluate(()=>(window as any).__actions)).toEqual([]);
 await page.evaluate(outcome=>{
   const w=window as any;
   if(outcome==='removed')w.__view.options=['Alpha'];
   if(outcome==='revised')w.__view.draftRevision='3';
   w.__pause=false;w.__resume();
 },outcome);
 if(outcome==='unchanged')await expect(go).toBeEnabled();
 else await expect(card).toContainText('操作对象已变化');
 expect(await page.evaluate(()=>(window as any).__actions.map((a:any)=>a.context))).toEqual(outcome==='unchanged'?[{choice:'Beta'}]:[]);
});
