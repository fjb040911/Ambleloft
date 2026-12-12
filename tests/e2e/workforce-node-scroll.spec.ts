import {test,expect,type Page} from '@playwright/test';
import {makeLongChatHistory, checkLongChatHistory} from './fixtures/long-chat-history';
for(const width of [1280,390])test(`node messages scroll while composer stays visible ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});
 await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{const api=window.desktop!,original=api.getRunPage!.bind(api);api.getRunPage=async input=>{const run=await original(input);for(const message of run.messages)if(message.role==='assistant')message.text=Array.from({length:100},(_,i)=>`结果段落 ${i}：这是用于核对滚动和输入区位置的任务输出。`).join('\n\n');return run;};});
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();await page.getByRole('tab',{name:'任务',exact:true}).click();await page.locator('.wf-graph-node[data-package-id="copy"]').click();
 await page.getByRole('tab',{name:'任务对话',exact:true}).click();
 const input=page.getByRole('textbox',{name:'修改要求',exact:true});await expect(input).toBeVisible();
 const scroll=page.locator('.wf-node-conversation .conversation-scroll');
 await expect.poll(()=>scroll.evaluate(el=>el.scrollHeight>el.clientHeight&&el.clientHeight>0)).toBeTruthy();
 const before=await input.boundingBox();expect(before!.y+before!.height).toBeLessThanOrEqual(900);
 await scroll.evaluate(el=>{el.scrollTop=0;});await scroll.hover();await page.mouse.wheel(0,450);
 await expect.poll(()=>scroll.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 const after=await input.boundingBox();expect(Math.abs(after!.y-before!.y)).toBeLessThan(2);
 // Wheel over chrome or at a message boundary must not move/resize the workspace.
 const review=page.locator('.wf-task-review');const bounds=await review.boundingBox();
 await review.locator('h2').hover();await page.mouse.wheel(0,500);
 await page.waitForTimeout(150);
 expect(await review.boundingBox()).toEqual(bounds);
 await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight;});await scroll.hover();await page.mouse.wheel(0,600);
 await page.waitForTimeout(150);expect(await review.boundingBox()).toEqual(bounds);
 await scroll.evaluate(el=>{el.scrollTop=0;});await page.mouse.wheel(0,-600);
 await page.waitForTimeout(150);expect(await review.boundingBox()).toEqual(bounds);
 await input.fill('补充说明');await expect(input).toHaveValue('补充说明');
 const group=input.locator('xpath=..');await input.focus();
 // No keyboard-help row or page footer should consume the message viewport.
 const groupBox=await group.boundingBox();
 expect(900-groupBox!.y-groupBox!.height).toBeLessThanOrEqual(16);
 expect(await input.evaluate(el=>{const hint=document.getElementById(el.getAttribute('aria-describedby')!);return hint?.getBoundingClientRect().height;})).toBeLessThanOrEqual(1);

 await expect.poll(()=>group.evaluate(el=>getComputedStyle(el).boxShadow)).toContain('0px 0px 0px 3px');
 // The outer focus ring must fit every clipping ancestor, including the dock.
 const clipped=await group.evaluate(el=>{const box=el.getBoundingClientRect();const failures:string[]=[];for(let parent=el.parentElement;parent;parent=parent.parentElement){const style=getComputedStyle(parent);if(!['hidden','auto','scroll','clip'].includes(style.overflowX))continue;const rect=parent.getBoundingClientRect();if(box.left-3<rect.left+parent.clientLeft-0.5||box.right+3>rect.left+parent.clientLeft+parent.clientWidth+0.5)failures.push(parent.className);}return failures;});
 expect(clipped).toEqual([]);

 await page.screenshot({path:test.info().outputPath(`node-scroll-fixed-${width}.png`)});
 await page.getByRole('tab',{name:'交付验收',exact:true}).click();
 const detail=page.locator('.wf-task-detail');await expect.poll(()=>detail.evaluate(el=>el.scrollHeight>el.clientHeight)).toBeTruthy();
 await detail.evaluate(el=>{el.scrollTop=200;});await expect.poll(()=>detail.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
 await page.getByRole('tab',{name:'概览',exact:true}).click();await expect(page.locator('.qa-scroll')).toHaveCSS('overflow-y','auto');
 await page.getByRole('tab',{name:'任务',exact:true}).click();await expect(page.locator('.qa-scroll')).toHaveCSS('overflow-y','hidden');
 await page.getByRole('button',{name:'返回流程图',exact:true}).click();await expect(page.locator('.wf-graph-canvas')).toBeVisible();
 await page.getByRole('tab',{name:'概览',exact:true}).click();await expect(page.locator('.wf-task-review')).toBeHidden();
});
test('interrupted node supports explicit retry and plan continuation',async({page})=>{
 await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{const qa=(window as any).spaceQA;qa.snapshot.plans[0].status='paused';qa.snapshot.plans[0].packages[0].status='interrupted';qa.emit();const api=window.desktop!,original=api.getRunPage!.bind(api);api.getRunPage=async input=>({...await original(input),status:'interrupted'});});
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();await page.getByRole('tab',{name:'任务',exact:true}).click();await page.locator('.wf-graph-node[data-package-id="copy"]').click();
 await expect(page.locator('.wf-node-conversation .conversation-dock')).toBeVisible();
 await expect(page.getByText('计划未运行。重试时可确认继续整个计划；其他符合条件的任务也会开始。')).toBeVisible();
 await page.getByRole('button',{name:'重试并继续计划',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'重试并继续计划',exact:true}).click();
 const calls=await page.evaluate(()=>(window as any).spaceQA.calls.filter((c:any)=>c.action==='control'));
 expect(calls).toHaveLength(1);expect(calls[0].input.action).toBe('retry');
});
for(const width of [1280,390])test(`old host permission error does not displace composer ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});await page.goto('/tests/manual/project-space-qa.html');
 await page.evaluate(()=>{window.desktop!.spaces!.controlPlan=async()=>{throw Error("Error invoking remote method 'spaces:controlPlan': Error: 不支持的控制操作");};});
 await page.getByRole('button',{name:/产品发布 准备新版/}).click();await page.getByRole('tab',{name:'任务',exact:true}).click();await page.locator('.wf-graph-node[data-package-id="copy"]').click();
 await page.getByRole('tab',{name:'任务对话',exact:true}).click();
 const input=page.getByRole('textbox',{name:'修改要求',exact:true});const before=await input.boundingBox();
 await page.getByRole('combobox',{name:'节点授权模式'}).selectOption('full');await page.getByRole('button',{name:'更改授权模式',exact:true}).click();
 await expect(page.getByText(/当前桌面主进程尚不支持更改授权模式/)).toHaveCount(1);
 await expect(page.getByRole('combobox',{name:'节点授权模式'})).toHaveValue('inherit');await expect(page.getByRole('combobox',{name:'节点授权模式'})).toBeDisabled();
 const after=await input.boundingBox();expect(after!.y+after!.height).toBeLessThanOrEqual(900);expect(Math.abs(after!.y-before!.y)).toBeLessThan(2);
 await page.screenshot({path:test.info().outputPath(`node-error-${width}.png`)});
});

for (const width of [1280, 390]) test(`task conversation closes the gap after folding execution at width ${width}`, async ({page}) => {
  await page.setViewportSize({width, height: 900});
  await page.goto('/tests/manual/project-space-qa.html');
  await page.evaluate(async () => {
    const api = window.desktop!;
    const run = await api.getRunPage!({id: 'evidence'});
    const answer = run.messages[1];
    run.status = 'running';
    delete answer.phase;
    answer.order = 8;
    run.messages.splice(1, 0, {
      id: 'conversation:u', role: 'assistant', phase: 'commentary', agentRole: 'conversation',
      text: '正在逐项检查交付链接。\n\n'.repeat(5),
    });
    api.getRunPage = async () => structuredClone(run);
    api.onRun = listener => {
      const finish = () => {
        run.status = 'completed';
        run.messages[0].timing = {startedAt: run.createdAt, durationMs: 28000, outcome: 'completed'};
        answer.phase = 'final_answer';
        listener(structuredClone(run));
      };
      window.addEventListener('qa:finish-node', finish);
      return () => window.removeEventListener('qa:finish-node', finish);
    };
  });

  await page.getByRole('button', {name: /产品发布 准备新版/}).click();
  await page.getByRole('tab', {name: '任务', exact: true}).click();
  await page.locator('.wf-graph-node[data-package-id="copy"]').click();
  await page.getByRole('tab', {name: '任务对话', exact: true}).click();
  const turn = page.locator('.wf-node-conversation [data-turn-id="u"]');
  const summary = turn.locator('.turn-progress-toggle');
  const answer = turn.locator('[data-answer-id="a"]');
  await expect(turn.locator('[data-answer-id="conversation:u"] p')).toHaveCount(5);
  await answer.scrollIntoViewIfNeeded();
  await expect(turn.locator('.process-panel [data-answer-id="a"]')).toBeInViewport();

  const checkSpacing = async () => {
    await expect(turn.locator('.process-panel')).toBeHidden();
    await expect(answer).toContainText('实际交付');
    const bubbleBox = (await turn.locator('[data-slot="bubble-content"]').boundingBox())!;
    const summaryBox = (await summary.boundingBox())!;
    const answerBox = (await answer.boundingBox())!;
    const gaps = [summaryBox.y - bubbleBox.y - bubbleBox.height, answerBox.y - summaryBox.y - summaryBox.height];
    for (const gap of gaps) {
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(48);
    }
    return gaps;
  };
  await page.evaluate(() => window.dispatchEvent(new Event('qa:finish-node')));
  await expect(summary).toHaveAccessibleName(/用时.*28.*秒/);
  const automatic = await checkSpacing();
  await summary.click();
  await expect(turn.locator('.process-panel')).toBeVisible();
  await summary.click();
  const manual = await checkSpacing();
  await test.info().attach('folded-spacing-px', {body: JSON.stringify({automatic, manual}), contentType: 'application/json'});
});

async function openTaskHistory(page: Page, width: number, history = makeLongChatHistory()) {
  await page.setViewportSize({width, height: 900});
  await page.goto('/tests/manual/project-space-qa.html');
  await page.evaluate(async history => {
    const api = window.desktop!;
    const run = await api.getRunPage!({id: 'evidence'});
    api.getRunPage = async () => structuredClone({...run, ...history});
  }, history);
  await page.getByRole('button', {name: /产品发布 准备新版/}).click();
  await page.getByRole('tab', {name: '任务', exact: true}).click();
  await page.locator('.wf-graph-node[data-package-id="copy"]').click();
  await page.getByRole('tab', {name: '任务对话', exact: true}).click();
  return page.locator('.wf-node-conversation .conversation-scroll');
}

for (const width of [1280, 390]) test(`scrolling and folding a long task history keeps adjacent messages and reading position at ${width}px`, async ({page}) => {
  const viewport = await openTaskHistory(page, width);
  await checkLongChatHistory(page, viewport);
});

for (const width of [1280, 390]) for (const scenario of ['paragraphs', 'headings above the prompt', 'inside a long reply']) {
  test(`immediate upward wheel in a cold task conversation at ${width}px (${scenario})`, async ({page}) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/MarkdownContent.tsx*', async route => { await gate; await route.continue(); });
    try {
      const history = makeLongChatHistory();
      const longReply = scenario === 'inside a long reply';
      const turn = longReply ? 63 : 62;
      history.messages.find(m => m.id === 'result-' + turn)!.text = Array.from({length: 30}, (_, i) =>
        scenario !== 'paragraphs' && i % 3 === 0 ? `### 章节 ${i}` : `**检查 ${i}**　${'核验交付链接并更新验收记录。'.repeat(4)}`
      ).join('\n\n');
      if (!longReply) history.messages.at(-1)!.text = '**交付完成**';
      const viewport = await openTaskHistory(page, width, history);
      const answer = viewport.locator('[data-answer-id="result-63"] .markdown');
      await expect(answer).toBeInViewport();
      await expect(answer).toContainText('**');
      const distance = () => viewport.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
      await expect.poll(distance).toBeLessThan(2);
      await viewport.hover();
      await page.mouse.wheel(0, -170);
      await expect.poll(distance).toBeGreaterThan(150);

      // Measure every frame through the parser swap, including any transient snap back to the end.
      const reading = await viewport.evaluateHandle((el, longReply) => {
        const body = '[data-answer-id="result-63"] .markdown';
        const top = el.getBoundingClientRect().top;
        const index = [...el.querySelectorAll(body + ' > *')].findIndex(block => block.getBoundingClientRect().bottom > top);
        const selector = longReply ? body + ' > :nth-child(' + (index + 1) + ')' : '[data-turn-id="history-63"] [data-slot="bubble-content"]';
        const marker = el.querySelector(selector)!;
        const initial = marker.getBoundingClientRect();
        const stats = {drift: 0, missing: 0, frames: 0, visible: initial.bottom > top && initial.top < el.getBoundingClientRect().bottom};
        const sample = () => {
          const current = el.querySelector(selector);
          if (!current) stats.missing++;
          else stats.drift = Math.max(stats.drift, Math.abs(current.getBoundingClientRect().top - initial.top));
          stats.frames++;
          frame = requestAnimationFrame(sample);
        };
        let frame = requestAnimationFrame(sample);
        return () => { cancelAnimationFrame(frame); return stats; };
      }, longReply);
      release();
      await expect(answer.locator('strong').first()).toHaveText(longReply ? '检查 1' : '交付完成');
      await viewport.evaluate(async () => {
        for (let i = 0; i < 5; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      });
      const stats = await reading.evaluate(stop => stop());
      await test.info().attach('cold-task-scroll', {body: JSON.stringify(stats), contentType: 'application/json'});
      expect(stats.visible).toBeTruthy();
      expect(stats.missing).toBe(0);
      expect(stats.drift).toBeLessThan(4);
      expect(await distance()).toBeGreaterThan(150);
    } finally { release(); }
  });
}

for (const width of [1280, 390]) test(`continuous upward scroll from a newly opened task history at ${width}px`, async ({page}) => {
  const viewport = await openTaskHistory(page, width);
  await expect(viewport.locator('[data-turn-id="history-63"]')).toBeInViewport();
  const result = await viewport.evaluate(async el => {
    const top = el.getBoundingClientRect().top;
    const turns = new Set<string>();
    let drift = 0;
    for (let step = 0; step < 48; step++) {
      el.scrollTop -= 85;
      const row = [...el.querySelectorAll<HTMLElement>('[data-turn-id]')].find(node => node.getBoundingClientRect().bottom > top);
      if (!row || row.getBoundingClientRect().top >= top + el.clientHeight) throw Error('No visible task message');
      turns.add(row.dataset.turnId!);
      const y = row.getBoundingClientRect().top;
      for (let frame = 0; frame < 3; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        if (!row.isConnected) throw Error('Visible task message was unmounted');
        drift = Math.max(drift, Math.abs(row.getBoundingClientRect().top - y));
      }
    }
    return {drift, turns: turns.size};
  });
  await test.info().attach('task-history-upward-scroll', {body: JSON.stringify(result), contentType: 'application/json'});
  expect(result.turns).toBeGreaterThan(5);
  expect(result.drift).toBeLessThan(4);
});
