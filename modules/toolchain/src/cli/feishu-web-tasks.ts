import { setTimeout as delay } from 'node:timers/promises';
import type { Frame, Page } from 'playwright-core';
import type { FeishuWebTask as WebTask, FeishuWebTasks } from '@quiai/loom-protocol';

const expired = '飞书网页会话已失效，请重新登录。';
const denied = '飞书当前账号无权访问该任务清单。';
const unavailable = '飞书未找到可读取的任务列表，请检查任务入口和清单权限。';
const scope = '仅包含当前网页视图已加载的可见任务，未翻页或打开详情。';
const taskPath = /^\/(?:client\/|messenger\/)?(?:tasks?|task[-_]?lists?|todos?)(?:\/|$)/i;
const excluded = '[role="log"],[data-message-id],[data-chat-id],.chat,.message,.message-list,.chat-list,.chat-panel,.chat-content,.conversation-list,[data-testid="message-list"],[data-testid="chat"],[contenteditable="true"],[hidden],[aria-hidden="true"],[inert]';

function official(value: string) {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'https:' && /(^|\.)feishu\.cn$/i.test(url.hostname) &&
      !url.port && !url.username && !url.password) return url;
}

function loginLocation(url: URL) {
  return /^(?:accounts?|passport)\./.test(url.hostname) || /\/(?:login|signin)(?:\/|$)/.test(url.pathname);
}

export function taskLocation(url: URL) {
  return /^(?:tasks?|todo)\./.test(url.hostname) || taskPath.test(url.pathname) || taskPath.test(url.hash.slice(1));
}

// Only inspect app navigation in Messenger. Keep the validated element handle so
// a sidebar rerender cannot redirect a positional click to another control.
async function navigate(page: Page) {
  const sidebar = 'nav,aside,[role="navigation"],.sidebar,.side-bar,[data-testid="sidebar"],[class*="app-sidebar"]';
  const controls = page.locator(`:is(${sidebar}) :is(a,button,[role="link"],[role="button"],[role="tab"],[role="menuitem"],[data-testid="task-nav"]):visible`);
  const handles = await controls.elementHandles();
  try {
    for (const control of handles) {
      const candidate = await control.evaluate((el, excluded) => {
        if (!(el instanceof HTMLElement)) return;
        const unsafe = '[data-task-id],.task-item,.task-row,.task-list,form,label,[aria-checked],[aria-pressed],[role="switch"],[role="checkbox"],[role="radio"],[download]';
        if (el.closest(excluded + ',' + unsafe) || el.querySelector(unsafe + ',input,button,a') ||
            /complete|finish|toggle|check|status|done/i.test([el.className, el.id, el.getAttribute('data-testid')].join(' '))) return;
        const labels = [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title')]
          .map(s => s?.trim()).filter(Boolean);
        if (!labels.length || !labels.every(s => /^(?:任务|飞书任务|Tasks?)$/i.test(s!))) return;
        return {
          selected: el.matches('[aria-selected="true"],[aria-current="page"],.active,.selected'),
          href: el instanceof HTMLAnchorElement ? el.href : '',
        };
      }, excluded);
      if (!candidate) continue;
      if (candidate.href) {
        const target = official(candidate.href);
        if (!target || !taskLocation(target) || target.search) continue;
        const home = /^\/(?:messenger\/|client\/)?(?:tasks?|task[-_]?lists?|todos?)?\/?$/i;
        const list = /^\/task[-_]?lists?\/[a-z0-9_-]+\/?$/i;
        if ((!home.test(target.pathname) && !list.test(target.pathname)) ||
            (target.hash && !/^#\/(?:tasks?|todo)\/?$/i.test(target.hash))) continue;
      }
      if (!candidate.selected) await control.click({ timeout: 2500 });
      return true;
    }
  } finally {
    await Promise.all(handles.map(control => control.dispose()));
  }
  return false;
}

async function snapshot(frame: Frame, dedicated: boolean) {
  return frame.evaluate(({ dedicated, excluded, path }) => {
    const dom = {
      visible(el: Element) {
        return !el.closest(excluded) && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
          el.getClientRects().length > 0;
      },
      text(el: Element) {
        return (el as HTMLElement).innerText?.trim().replace(/\s+/g, ' ') || '';
      },
      field(row: Element, selector: string) {
        const el = [...row.querySelectorAll(selector)].find(e => dom.visible(e));
        return el ? dom.text(el) : '';
      },
    };
    const root = '[data-task-list],[data-testid="task-list"],.task-list,.taskList,.task-panel,[data-task-view],[aria-label="任务列表"],[aria-label="我的任务"],[aria-label="Tasks"]';
    const rowSelector = '[data-task-id],[data-testid="task-row"],[data-testid="task-item"],.task-item,.task-row,.taskItem,.taskRow';
    const rows = rowSelector + ',li,[role="listitem"],[role="row"],tbody tr';
    const errors = '[role="alert"],[role="dialog"],.error,.no-permission,.login-panel';
    const states = dedicated ? errors + ',body,main,section,div,p,h1,h2,h3,span' :
      root + ',:is(' + root + ') *,[role="alertdialog"],.login-panel,.no-permission';
    let empty = false;
    for (const el of document.querySelectorAll(states)) {
      if (el.closest(rows) || el.querySelector(rows) || el.closest('nav,aside')) continue;
      if ((el.childElementCount && !el.matches(errors)) || !dom.visible(el)) continue;
      const text = dom.text(el);
      if (/扫码登录|登录飞书|请先登录|重新登录|sign in to|^log in$/i.test(text)) return { error: 'login' };
      if (/无权访问|没有.*权限|暂无.*权限|无访问权限|无权限|申请访问|无权查看|access denied|no permission/i.test(text)) return { error: 'denied' };
      if (/加载失败|清单不存在|已删除该清单|failed to load/i.test(text)) return { error: 'failed' };
      if (/^(?:(?:当前清单|当前视图|这里)?(?:暂无|还没有|没有)(?:任何|待办|未完成|已完成)?任务|no tasks(?: yet)?)[。.!！]?$/i.test(text)) empty = true;
    }
    const tasks: WebTask[] = [];
    let skipped = 0;
    for (const row of document.querySelectorAll(rows)) {
      if (row.closest('nav,aside,thead,[role="navigation"]') || !dom.visible(row) ||
          (!row.closest(root) && !(dedicated && row.matches(rowSelector)))) continue;
      if (row.querySelector(rowSelector) || row.querySelector('[role="columnheader"]') ||
          (!row.matches(rowSelector) && row.parentElement?.closest(rowSelector))) continue;
      const columns = new Map<string, string>();
      const table = row.closest('table,[role="table"],[role="grid"]');
      if (table) {
        const headers = table.querySelectorAll('thead th,[role="columnheader"]');
        const cells = row.querySelectorAll('td,[role="cell"],[role="gridcell"]');
        headers.forEach((header, i) => {
          if (cells[i] && dom.visible(header) && dom.visible(cells[i])) columns.set(dom.text(header), dom.text(cells[i]));
        });
      }
      const title = columns.get('任务名称') || columns.get('标题') || columns.get('任务') || dom.field(row, '[data-task-title],[data-testid="task-title"],.task-title,.task-name,.title,[data-field="title"],[role="heading"],h3,h4') ||
        dom.field(row, 'a[href]') || (row.matches('a') ? dom.text(row) : '') ||
        (!columns.size && dom.field(row, 'td:first-child,[role="cell"],[role="gridcell"]')) ||
        (row.matches(rowSelector) && !row.childElementCount && dom.text(row));
      if (!title) { skipped++; continue; }
      const task: WebTask = { title, status: 'unknown' };
      const check = [...row.querySelectorAll('input[type="checkbox"],[role="checkbox"]')]
        .find(el => dom.visible(el) && !/选择|select/i.test(el.getAttribute('aria-label') || ''));
      const checked = check instanceof HTMLInputElement ? String(check.checked) : check?.getAttribute('aria-checked');
      const status = columns.get('状态') || dom.field(row, '.status,.task-status,[data-field="status"],[data-testid="task-status"]') ||
        row.getAttribute('data-status') || row.getAttribute('data-completed') || checked;
      if (/^(已完成|completed|done|true)$/i.test(status || '') || row.matches('.completed,.is-completed')) task.status = 'completed';
      else if (/^(未完成|进行中|待办|待完成|open|in progress|pending|false)$/i.test(status || '')) task.status = 'open';
      const due = columns.get('截止日期') || columns.get('截止时间') || dom.field(row, '.task-due,.due,.due-date,[data-field="due"],[data-testid="task-due"],time').replace(/^(?:截止(?:日期|时间)?|due)[:：\s]*/i, '');
      const assignee = columns.get('负责人') || dom.field(row, '.task-assignee,.assignee,.owner,[data-field="assignee"],[data-testid="task-assignee"]').replace(/^(?:负责人|assignee)[:：\s]*/i, '');
      const description = dom.field(row, '.task-description,.description,[data-field="description"]');
      if (due) task.due = due;
      if (assignee) task.assignee = assignee;
      if (description) task.description = description;
      for (const link of row.matches('a') ? [row as HTMLAnchorElement] : row.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        if (!dom.visible(link) || !URL.canParse(link.href)) continue;
        const url = new URL(link.href);
        if (url.protocol !== 'https:' || !/(^|\.)feishu\.cn$/.test(url.hostname) || url.username || url.password || url.port ||
            !new RegExp(path, 'i').test(url.pathname)) continue;
        url.hash = '';
        for (const key of [...url.searchParams.keys()]) {
          if (!/^(?:task_?id|guid|id)$/i.test(key)) url.searchParams.delete(key);
        }
        task.url = url.href;
        break;
      }
      tasks.push(task);
    }
    return { tasks, skipped, empty };
  }, { dedicated, excluded, path: taskPath.source });
}

export async function readWebTasks(page: Page): Promise<FeishuWebTasks> {
  let current = page;
  let entered = false;
  const popup = (child: Page) => { current = child; };
  try {
    const deadline = Date.now() + 6000;
    do {
      const active = current;
      if (active !== page && active.url() === 'about:blank') { await delay(100); continue; }
      const url = official(active.url());
      if (!url) throw new Error(unavailable);
      if (loginLocation(url)) throw new Error(expired);
      const dedicated = taskLocation(url);
      if (!dedicated && !/^\/messenger(?:\/|$)/.test(url.pathname)) throw new Error(unavailable);
      if (!dedicated && !entered && active === page) {
        page.once('popup', popup);
        entered = await navigate(page);
        if (!entered) page.off('popup', popup);
        if (current !== active || active.url() !== url.href) continue;
        if (!entered) { await delay(150); continue; }
      }
      for (const frame of active.frames()) {
        const source = official(frame.url());
        if (!source) continue;
        if (frame !== active.mainFrame()) {
          if (!taskLocation(source) && !loginLocation(source)) continue;
          let visible = true;
          for (let child: Frame | null = frame; child?.parentFrame(); child = child.parentFrame()) {
            const element = await child.frameElement();
            try {
              visible = await element.evaluate((el, excluded) => el instanceof Element && !el.closest(excluded) &&
                el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().width > 0, excluded);
            } finally { await element.dispose(); }
            if (!visible) break;
          }
          if (!visible) continue;
        }
        if (loginLocation(source)) throw new Error(expired);
        if (frame === active.mainFrame() && source.href !== url.href) break;
        const result = await snapshot(frame, taskLocation(source)).catch(error => {
          if (frame.isDetached() || frame.url() !== source.href || /Execution context was destroyed/.test(error.message)) return;
          throw error;
        });
        if (!result || active !== current || frame.url() !== source.href) continue;
        if (result.error === 'login') throw new Error(expired);
        if (result.error === 'denied') throw new Error(denied);
        if (result.error) throw new Error(unavailable);
        if (result.tasks && (result.tasks.length || (result.empty && !result.skipped))) {
          const warnings = [scope];
          if (result.skipped) warnings.push(`有 ${result.skipped} 行未识别到任务标题，已跳过。`);
          return { tasks: result.tasks, warnings };
        }
      }
      await delay(150);
    } while (Date.now() < deadline);
    throw new Error(unavailable);
  } catch (error) {
    if (error instanceof Error && [expired, denied, unavailable].includes(error.message)) throw error;
    throw new Error(unavailable);
  } finally {
    page.off('popup', popup);
  }
}
