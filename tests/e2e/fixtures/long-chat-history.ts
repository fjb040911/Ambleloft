import {expect, test, type Locator, type Page} from '@playwright/test';
import type {AgentRun} from '../../../src/types';

export function makeLongChatHistory() {
  const messages: AgentRun['messages'] = [];
  const tools: AgentRun['tools'] = [];
  for (let i = 0; i < 64; i++) {
    const turnKey = 'history-' + i;
    const result = Array.from({length: i % 6 === 3 ? 9 : 2}, (_, n) => `**结果 ${i + 1}.${n + 1}**　已核验文案与原始交付。`).join('\n\n');
    messages.push(
      {id: turnKey, role: 'user', text: '核对第 ' + (i + 1) + ' 份交付'},
      {id: 'review-' + i, role: 'assistant', phase: 'commentary', text: '逐项检查链接并记录结果。\n\n'.repeat(i % 3 === 0 ? 30 : 5)},
      {id: 'result-' + i, role: 'assistant', phase: 'final_answer', text: result},
    );
    for (let j = 0; j < 4; j++) tools.push({type: 'commandExecution', label: '检查链接', status: 'completed', detail: '链接已核验', id: `tool-${i}-${j}`, turnKey});
  }
  return {messages, tools};
}

export async function checkLongChatHistory(page: Page, viewport: Locator) {
  await expect(viewport.locator('[data-turn-id="history-63"]')).toBeInViewport();
  await viewport.hover();
  await page.mouse.wheel(0, -100000);
  await expect(viewport.locator('[data-turn-id="history-0"]')).toBeInViewport();

  await expect.poll(() => viewport.evaluate(el => el.scrollTop)).toBe(0);
  const samples = [];
  // Compare the same visible row across measurement frames, excluding the requested scroll distance.
  for (const index of [0, 9, 23, 41, 62]) {
    if (index > 0) {
      const beforeWheel = await viewport.evaluate(el => el.scrollTop);
      await viewport.hover();
      await page.mouse.wheel(0, 240);
      await expect.poll(() => viewport.evaluate(el => el.scrollTop)).toBeGreaterThan(beforeWheel);
    }
    const result = await viewport.evaluate(async (el, index) => {
      const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const target = '[data-turn-id="history-' + index + '"] .turn-progress-toggle';
      const bounds = el.getBoundingClientRect();
      let maxDrift = 0, maxGap = 0, emptyViews = 0;
      for (let step = 0; step < 200; step++) {
        const summary = el.querySelector(target)?.getBoundingClientRect();
        if (summary && summary.top >= bounds.top && summary.bottom <= bounds.bottom) break;
        el.scrollTop += el.clientHeight * 0.55;
        const rows = [...el.querySelectorAll<HTMLElement>('[data-turn-id]')];
        const anchor = rows.find(row => row.getBoundingClientRect().bottom > bounds.top && row.getBoundingClientRect().top < bounds.bottom);
        const y = anchor?.getBoundingClientRect().top;
        for (let f = 0; f < 3; f++) {
          await frame();
          if (anchor?.isConnected && y !== undefined) maxDrift = Math.max(maxDrift, Math.abs(anchor.getBoundingClientRect().top - y));
        }
        const visible = [...el.querySelectorAll('[data-turn-id]')].filter(row => {
          const rect = row.getBoundingClientRect();
          return rect.bottom > bounds.top && rect.top < bounds.bottom;
        });
        if (!visible.length) emptyViews++;
        for (const row of visible) {
          const answer = row.querySelector('[data-answer-id^="result-"]')!;
          const next = row.nextElementSibling?.querySelector('[data-slot="bubble-content"]');
          if (next) maxGap = Math.max(maxGap, next.getBoundingClientRect().top - answer.getBoundingClientRect().bottom);
        }
      }
      return {maxDrift, maxGap, emptyViews};
    }, index);
    expect(result.emptyViews).toBe(0);
    expect(result.maxGap).toBeLessThan(120);
    expect(result.maxDrift).toBeLessThan(4);
    const row = viewport.locator(`[data-turn-id="history-${index}"]`);
    const summary = row.locator('.turn-progress-toggle');
    await expect(summary).toBeInViewport({ratio: 1});
    const movement = await summary.evaluate(async button => {
      const row = button.closest('[data-turn-id]')!;
      const answer = row.querySelector('[data-answer-id^="result-"]')!;
      const y = button.getBoundingClientRect().top;
      let drift = 0, emptyGap = 0;
      // Include a second click during the opening transition.
      const states = [];
      for (const frames of [20, 20, 6, 20]) {
        (button as HTMLButtonElement).click();
        for (let frame = 0; frame < frames; frame++) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          const box = button.getBoundingClientRect();
          drift = Math.max(drift, Math.abs(box.top - y));
          if (!row.querySelector('.process-panel')) emptyGap = Math.max(emptyGap, answer.getBoundingClientRect().top - box.bottom);
        }
        states.push(button.getAttribute('aria-expanded'));
      }
      return {drift, emptyGap, states};
    });
    expect(movement.states).toEqual(['true', 'false', 'true', 'false']);
    expect(movement.drift).toBeLessThan(4);
    expect(movement.emptyGap).toBeLessThan(48);
    await expect(summary).toHaveAttribute('aria-expanded', 'false');
    await expect(row.locator('.process-panel')).toHaveCount(0);
    const bubble = (await row.locator('[data-slot="bubble-content"]').boundingBox())!;
    const answer = (await row.locator('[data-answer-id^="result-"]').boundingBox())!;
    const toggle = (await summary.boundingBox())!;
    expect(toggle.y - bubble.y - bubble.height).toBeLessThan(48);
    const replyGap = answer.y - toggle.y - toggle.height;
    expect(replyGap).toBeLessThan(48);
    samples.push({turn: index + 1, ...result, toggleDrift: movement.drift, emptyGap: movement.emptyGap, replyGap});
  }
  await test.info().attach('history-spacing', {body: JSON.stringify(samples), contentType: 'application/json'});
}
