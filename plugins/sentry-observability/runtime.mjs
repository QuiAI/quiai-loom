import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';

// Resolve the pinned official CLI from the bundled toolchain or the source workspace.
const dependencies = createRequire(new URL('../../toolchain/package.json', import.meta.url));
function sentryGet(ctx, base, token, url) {
  const cli = path.join(path.dirname(dependencies.resolve('sentry')), 'bin.cjs');
  fs.mkdirSync(ctx.cachePath, { recursive: true });
  const env = {
    ...process.env, SENTRY_URL: base.href, SENTRY_AUTH_TOKEN: token, SENTRY_CONFIG_DIR: ctx.cachePath,
    SENTRY_CLI_NO_UPDATE_CHECK: '1', SENTRY_CLI_NO_TELEMETRY: '1', SENTRY_CLI_NO_PERSISTENCE: '1',
    SENTRY_CLI_NO_AUTO_REPAIR: '1', NO_COLOR: '1',
  };
  return new Promise((resolve, reject) => {
    // No shell, project cwd, token in argv, or raw CLI output in error messages.
    execFile(process.execPath, [cli, 'api', url.href, '--method', 'GET', '--json'], {
      env, cwd: ctx.cachePath, windowsHide: true, signal: ctx.signal, timeout: 25000, maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout) => {
      try {
        const response = JSON.parse(stdout, (_, value) =>
          typeof value === 'string' ? value.replaceAll(token, '[redacted]') : value);
        if (Number.isInteger(response.status) && response.status >= 300)
          return reject(new SentryHttpError(response.status));
        if (!error && response.status === 200 && Object.hasOwn(response, 'body'))
          return resolve({ data: response.body, cursor: response.pagination?.nextCursor });
      } catch { /* Untrusted output may contain private Sentry data. */ }
      reject(new Error('Sentry CLI 未返回有效结果'));
    });
  });
}
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class SentryHttpError extends Error {
  constructor(status) {
    super('Sentry HTTP ' + status);
    this.status = status;
  }
}

function authToken(config) {
  return config.authToken || process.env.SENTRY_AUTH_TOKEN;
}

function connection(ctx) {
  const { baseUrl, orgSlug, projectSlug, environment } = ctx.config;
  const token = authToken(ctx.config);
  const base = new URL(baseUrl);
  if (!['https:', 'http:'].includes(base.protocol) || base.search || base.hash || base.username || base.password)
    throw new Error('Invalid Sentry URL');
  const projects = [...new Set(String(projectSlug ?? '').split(',').map(x => x.trim()))].sort();
  if (!token || ![orgSlug, ...projects].every(x => typeof x === 'string' && /^[\w-]+$/.test(x)))
    throw new Error('Missing Sentry configuration');
  async function get(route, params = {}) {
    const url = new URL(base.href.replace(/\/$/, '') + '/api/0/' + route);
    url.search = new URLSearchParams(params).toString();
    return sentryGet(ctx, base, token, url);
  }
  return { projects, orgSlug, environment, get };
}

export async function doctor(ctx) {
  const check = { key: 'sentry', label: 'Sentry 鉴权与项目读取' };
  const access = { key: 'issues', label: '异常读取权限' };
  const { baseUrl, orgSlug, projectSlug } = ctx.config;
  if ([baseUrl, orgSlug, projectSlug, authToken(ctx.config)].some(value => !value?.trim())) {
    return [{ ...check, status: 'fail', missingRequired: 'configuration',
      detail: '请填写服务地址、组织标识、项目标识和只读 Token。' }];
  }
  try {
    const { projects, orgSlug, get } = connection(ctx);
    const { data } = await get('');
    if (!data.auth) throw new Error('Authentication required');
    for (const slug of projects) {
      const { data: project } = await get(`projects/${orgSlug}/${slug}/`);
      if (project.slug !== slug) throw new Error('Invalid project');
    }
    // Project metadata and issues use different permissions. Never update the issue cache here.
    const checked = { ...check, status: 'pass' };
    for (const slug of projects) {
      try {
        const { data } = await get(`projects/${orgSlug}/${slug}/issues/`, { query: 'is:unresolved', sort: 'date', per_page: '1' });
        if (!Array.isArray(data)) throw new Error('Invalid issue list');
      } catch (err) {
        const reason = err instanceof SentryHttpError ? err.message : '无法读取异常列表';
        const next = err.status === 403 ? '请核对 Token 的 event:read 权限和项目访问权限。' : '请检查连接和 Token 后重试。';
        return [checked, { ...access, status: 'fail', detail: slug + ' · ' + reason + '。' + next }];
      }
    }
    return [checked, { ...access, status: 'pass' }];
  } catch (err) {
    return [{ ...check, status: 'fail',
      detail: /^Sentry HTTP \d{3}$/.test(err.message) ? err.message : '请检查服务地址、只读 Token 和项目标识。' }];
  }
}

function crashPacket(issue, event) {
  const entry = type => event.entries?.find(e => e.type === type)?.data;
  const errors = (entry('exception')?.values ?? []).map(e => ({
    type: e.type, message: e.value, frames: (e.stacktrace?.frames ?? []).map(f => ({
      file: f.filename ?? f.absPath, function: f.function, line: f.lineNo, context: f.context ?? [],
    })),
  }));
  const tags = Object.fromEntries((event.tags ?? []).filter(t => ['release','os','runtime'].includes(t.key)).map(t => [t.key,t.value]));
  if (!errors.length) errors.push({ type: event.type ?? 'error', message: event.message || event.title || issue.title, frames: [] });
  const packet = { issueId: issue.id, url: issue.permalink, eventId: event.eventID ?? event.id,
    errors, breadcrumbs: (entry('breadcrumbs')?.values ?? []).slice(-20).map(({timestamp, category, level, message}) =>
      ({ timestamp, category, level, message })), release: tags.release ?? event.release?.version ?? null,
    os: tags.os ?? event.contexts?.os?.name ?? null, runtime: tags.runtime ?? event.contexts?.runtime?.name ?? null };
  const lines = ['# Sentry Issue ' + issue.id, issue.permalink,
    [packet.release, packet.os, packet.runtime].filter(Boolean).join(' · '), ''];
  for (const error of errors) {
    lines.push('## ' + error.type, error.message, '');
    for (const frame of error.frames) {
      lines.push('- ' + (frame.file ?? '?') + ':' + (frame.line ?? '?') + ' (' + (frame.function ?? '?') + ')');
      for (const [line, code] of frame.context) lines.push('    ' + line + '  ' + code);
    }
  }
  if (packet.breadcrumbs.length) lines.push('', '## Breadcrumbs');
  for (const crumb of packet.breadcrumbs) {
    lines.push('- ' + [crumb.timestamp, crumb.category, crumb.level, crumb.message].filter(Boolean).join(' · '));
  }
  return { packet, markdown: lines.join('\n') };
}

export function execute(ctx, action, input) {
  return querySentry(ctx, action, input, false);
}

// The desktop needs severity and environment, without extending the CLI
// response or replacing its unfiltered issue cache.
export function desktopIssues(ctx, input) {
  return querySentry(ctx, input.issueId ? 'sentry_get_crash_packet' : 'sentry_list_issues', input, true);
}

async function querySentry(ctx, action, input, desktop) {
  if (action === 'recent') {
    const file = path.join(ctx.cachePath, 'unresolved.json');
    return { issues: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [] };
  }
  const { projects, orgSlug, environment, get } = connection(ctx);
  if (action === 'sentry_get_crash_packet') {
    if (!/^\d+$/.test(input.issueId ?? '')) throw new Error('Invalid issue ID');
    const route = `organizations/${orgSlug}/issues/${input.issueId}/`;
    const { data: issue } = await get(route);
    if (!projects.includes(issue.project?.slug)) throw new Error('Issue outside configured projects');
    const { data: event } = await get(route + 'events/latest/', desktop && input.environment ? { environment: input.environment } : {});
    const result = crashPacket(issue, event);
    if (!desktop) return result;
    const stack = result.packet.errors.slice(0, 3).flatMap(error => [
      [error.type, error.message].filter(Boolean).join(' · '),
      ...error.frames.slice(-8).map(f => [f.function, f.file, f.line].filter(Boolean).join(' · ')),
    ]).join('\n').slice(0, 3000);
    return { stack, environment: event.tags?.find(tag => tag.key === 'environment')?.value ?? input.environment ?? environment ?? '' };
  }
  const regression = action === 'sentry_release_regressions';
  const status = regression ? 'unresolved' : (input.status ?? 'unresolved').replace(/^is:/, '');
  const sort = input.sort ?? 'date';
  if (!['freq','date','user'].includes(sort) || !['unresolved','resolved','ignored'].includes(status))
    throw new Error('Invalid issue filter');
  if (regression && !input.release) throw new Error('Release required');
  const query = ['is:' + status];
  // statsPeriod controls sparkline buckets (only 24h/14d on self-hosted
  // Sentry). The issue list needs a last-seen filter, not a histogram.
  if (desktop && input.period) {
    if (!['24h', '7d', '14d', '30d'].includes(input.period)) throw new Error('Invalid issue period');
    query.push('lastSeen:-' + input.period);
  }
  if (input.release) query.push((regression ? 'firstRelease:' : 'release:') + JSON.stringify(input.release));
  const issues = [];
  for (const project of projects) {
    const params = { query: query.join(' '), sort };
    if (input.environment ?? environment) params.environment = input.environment ?? environment;
    const cursors = new Set();
    do {
      const { data, cursor } = await get(`projects/${orgSlug}/${project}/issues/`, params);
      for (const i of data) issues.push({ id: i.id, project, title: i.title, status: i.status,
         ...(desktop && { level: i.level }), count: Number(i.count), userCount: i.userCount, lastSeen: i.lastSeen, url: i.permalink });
      if (!cursor) break;
      if (cursors.has(cursor)) throw new Error('Repeated page');
      cursors.add(cursor);
      params.cursor = cursor;
    } while (true);
  }
  issues.sort((a,b) => (sort === 'freq' ? b.count-a.count : sort === 'user' ? b.userCount-a.userCount :
    Date.parse(b.lastSeen)-Date.parse(a.lastSeen)) || String(a.id).localeCompare(String(b.id),'en'));
  if (!desktop && !regression && status === 'unresolved') {
    const temp = path.join(ctx.cachePath, randomUUID() + '.tmp');
    try {
      fs.writeFileSync(temp, JSON.stringify(issues), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, path.join(ctx.cachePath, 'unresolved.json'));
    } finally { fs.rmSync(temp, { force: true }); }
  }
  return { issues };
}
