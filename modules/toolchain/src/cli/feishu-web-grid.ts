import { setTimeout as delay } from 'node:timers/promises';
import type { Frame, Page } from 'playwright-core';
import { parseFeishuGrid } from '@quiai/loom-protocol';

const manual = '飞书无法安全复制当前视图。请在有复制权限时从飞书网页版复制表格并手动粘贴。';
const denied = '飞书当前账号无权访问或复制此表格，请确认分享和复制权限。';
const gridSelector = 'table,[role="table"],[role="grid"],[role="treegrid"]';

function allowed(address: string) {
  if (address === 'about:blank' || address === 'about:srcdoc') return true;
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return url.protocol === 'https:' && /(^|\.)feishu\.cn$/i.test(url.hostname) &&
    !url.port && !url.username && !url.password;
}

async function visibleFrame(frame: Frame): Promise<boolean> {
  // Check the whole chain before even inspecting an iframe element in its parent.
  for (let current: Frame | null = frame; current; current = current.parentFrame()) {
    if (!allowed(current.url())) return false;
  }
  for (let current = frame; current.parentFrame(); current = current.parentFrame()!) {
    const owner = await current.frameElement();
    try {
      if (!await owner.isVisible() || await owner.evaluate(el => el instanceof Element &&
        !!el.closest('[aria-hidden="true"],[inert],iframe[sandbox]:not([sandbox~="allow-same-origin"])'))) return false;
    } finally {
      await owner.dispose();
    }
  }
  return true;
}

// Only use rendered text and public accessibility semantics. Never inspect application state.
function inspect({ selector, copy, address }: { selector: string; copy: boolean; address: string }) {
  if (location.href !== address) return { state: 'loading' } as const;
  if (address.startsWith('about:')) {
    try {
      if (window.origin !== parent.origin || (window === top && window.opener)) return { state: 'skip' } as const;
    } catch { return { state: 'skip' } as const; }
  } else if (window.origin !== location.origin) return { state: 'skip' } as const;
  const ui = {
    visible(el: Element) {
      return !el.closest('[aria-hidden="true"],[hidden],[inert]') &&
        el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getClientRects().length > 0;
    },
    value(el: HTMLElement) {
      return el.innerText || el.getAttribute('aria-label') || '';
    },
    blocked() {
      const text = document.body?.innerText ?? '';
      return /申请访问权限|无权(?:限)?(?:访问|查看|复制)|(?:没有|暂无|无|缺少)(?:访问|查看|复制)权限|(?:禁止|不允许|不支持|不可|限制|无法|禁止了)复制|复制已禁用|请先登录|扫码登录|access denied|copying (?:is )?(?:disabled|not allowed)/i.test(text) ||
        Array.from(document.querySelectorAll<HTMLElement>('button:disabled,[aria-disabled="true"]'))
          .some(el => ui.visible(el) && /^(复制|复制表格|复制所选内容|copy)$/i.test(ui.value(el).trim()));
    },
  };
  if (/^(?:accounts?|passport)\./.test(location.hostname) || /\/(?:login|signin)(?:\/|$)/.test(location.pathname) ||
      (!document.querySelector(selector) && /请先登录|扫码登录|登录飞书|sign in to/i.test(document.body?.innerText.slice(0, 120) ?? ''))) {
    return { state: 'login' } as const;
  }
  if (ui.blocked()) return { state: 'denied' } as const;
  const canvas = Array.from(document.querySelectorAll('canvas')).find(el => ui.visible(el) &&
    !el.closest('button,[role="button"],[role="img"],[role="toolbar"],[role="gridcell"]') &&
    el.closest('[role="grid"],[role="treegrid"],[role="table"],[class*="bitable"],[data-testid*="bitable"],[aria-label*="多维表格"]'));
  let canvasHeaders: string[] = [];
  for (const grid of Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(ui.visible)) {
    let headers: string[] = [];
    if (grid.getAttribute('aria-busy') === 'true') return { state: 'loading' } as const;
    const rows: string[][] = [];
    const lines = Array.from(grid.querySelectorAll<HTMLElement>('tr,[role="row"]'))
      .filter(el => el.closest(selector) === grid && ui.visible(el));
    for (const line of lines) {
      const cells = Array.from(line.querySelectorAll<HTMLElement>(
        'td,th,[role="gridcell"],[role="cell"],[role="columnheader"],[role="rowheader"]',
      )).filter(el => el.closest('tr,[role="row"]') === line && ui.visible(el));
      if (!cells.length) continue;
      if (Number(line.getAttribute('aria-colindex')) > 1 || cells.some((el, i) =>
        (el.hasAttribute('aria-colindex') && Number(el.getAttribute('aria-colindex')) !== i + 1) ||
        el.matches('[colspan]:not([colspan="1"]),[rowspan]:not([rowspan="1"]),[aria-colspan]:not([aria-colspan="1"])'))) {
        return { state: 'columns' } as const;
      }
      const values = cells.map(ui.value);
      if (line.closest('thead') || cells.every(el => el.matches('[role="columnheader"],th:not([scope="row"]):not([role="rowheader"])'))) {
        if (headers.length || rows.length) return { state: 'columns' } as const;
        headers = values;
      } else if (cells.some(el => el.matches('[role="columnheader"]'))) return { state: 'columns' } as const;
      else rows.push(values);
    }
    if (!headers.length) {
      headers = Array.from(grid.querySelectorAll<HTMLElement>('[role="columnheader"]')).filter(ui.visible).map(ui.value);
    }
    if (!rows.length && canvas && grid.contains(canvas)) {
      canvasHeaders = headers;
      continue;
    }
    if (!rows.length && !headers.length) continue;
    const width = headers.length || rows[0].length;
    const columns = Number(grid.getAttribute('aria-colcount'));
    if ((columns > 0 && columns !== width) || rows.some(row => row.length !== width)) return { state: 'columns' } as const;
    const count = Number(grid.getAttribute('aria-rowcount'));
    const partial = count === -1 || count > lines.length ||
      lines.some((el, index) => Number(el.getAttribute('aria-rowindex')) > index + 1);
    return { state: 'dom', rows, headers, partial } as const;
  }
  if (!canvas) return { state: 'loading' } as const;
  if (!copy) return { state: 'canvas' } as const;
  if (!/HeadlessChrome\//.test(navigator.userAgent) || canvas.closest('[contenteditable="true"],[aria-disabled="true"]')) {
    return { state: 'manual' } as const;
  }

  // Synthetic shortcuts cannot invoke the browser's native copy action. The site's
  // copy handler must explicitly supply plain text to this event-local buffer.
  const mac = /Mac/.test(navigator.platform);
  for (const key of ['a', 'c']) {
    const options = { key, code: 'Key' + key.toUpperCase(), ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true };
    canvas.dispatchEvent(new KeyboardEvent('keydown', options));
    canvas.dispatchEvent(new KeyboardEvent('keyup', options));
    if (ui.blocked()) return { state: 'denied' } as const;
  }
  const buffer = new DataTransfer();
  const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: buffer });
  canvas.dispatchEvent(event);
  if (ui.blocked()) return { state: 'denied' } as const;
  const text = buffer.getData('text/plain');
  if (!event.defaultPrevented || !text.trim()) return { state: 'manual' } as const;
  const grid = canvas.closest(selector);
  return { state: 'copied', text, headers: canvasHeaders,
    columns: Number(grid?.getAttribute('aria-colcount')), count: Number(grid?.getAttribute('aria-rowcount')) } as const;
}

function encode(rows: readonly string[][]) {
  return rows.map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join('\t')).join('\n');
}

export async function readWebGrid(page: Page): Promise<ReturnType<typeof parseFeishuGrid>> {
  const mismatch = '飞书表格列不完整或表头错位，请复制完整视图并手动粘贴。';
  const partial = '仅返回当前可见行，虚拟表格可能还有未加载的记录。';
  try {
    for (let attempt = 0; attempt < 24; attempt++) {
      if (page.isClosed() || !allowed(page.url())) throw new Error(denied);
      let target: Frame | undefined;
      for (const frame of page.frames()) {
        const address = frame.url();
        if (frame.isDetached() || !await visibleFrame(frame)) continue;
        if (!allowed(address) || address !== frame.url()) continue;
        const result = await frame.evaluate(inspect, { selector: gridSelector, copy: false, address });
        if (result.state === 'login') throw new Error('飞书网页会话已失效，请重新登录。');
        if (result.state === 'denied') throw new Error(denied);
        if (result.state === 'columns') throw new Error(mismatch);
        if (result.state === 'dom') {
          if (!allowed(page.url())) throw new Error(denied);
          const title = await page.title();
          const data = result.rows.length
            ? parseFeishuGrid(encode(result.rows), title, result.headers)
            : parseFeishuGrid(encode([result.headers]), title);
          if (result.partial) data.warnings.push(partial);
          return data;
        }
        if (result.state === 'canvas') target ??= frame;
      }
      if (target) {
        const context = page.context();
        if (context.browser()?.browserType().name() !== 'chromium' || context.pages().length !== 1) throw new Error(manual);
        const address = target.url();
        if (!allowed(address) || !await visibleFrame(target)) throw new Error(denied);
        const result = await target.evaluate(inspect, { selector: gridSelector, copy: true, address });
        if (result.state === 'denied' || !allowed(page.url())) throw new Error(denied);
        if (result.state !== 'copied') throw new Error(manual);
        // A copied selection can omit column names. Never discard the first record on a guess.
        const data = parseFeishuGrid(result.text, await page.title(), []);
        if ((result.columns > 0 && result.columns !== data.fields.length) ||
            (result.headers.length && result.headers.length !== data.fields.length)) throw new Error(mismatch);
        if (result.headers.length) {
          data.fields.forEach((field, i) => { field.label = result.headers[i].trim() || field.label; });
          data.warnings = [];
        }
        if (result.count === -1 || result.count > data.rows.length + Number(!!result.headers.length)) data.warnings.push(partial);
        return data;
      }
      await delay(250);
    }
    throw new Error('飞书没有可读取的表格，请确认视图已加载或手动粘贴。');
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('飞书')) throw error;
    throw new Error('飞书表格读取失败，请重新打开视图或手动粘贴。');
  }
}
