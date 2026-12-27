#!/usr/bin/env node
import {
  clearSecrets,
  getTenantAccessToken,
  readSecrets,
  resolveUserAccessToken,
  runInteractiveOAuthLogin,
  savedOAuthApp,
  SECRETS_PATH,
  usesLocalOAuth,
  writeSecrets,
} from './auth.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createTableRequest, downloadMedia, tableOperation } from './feishu-client.mjs';
import { getLarkCliStatus, loginWithLarkCli, logoutLarkCli } from './lark-cli-adapter.mjs';
import { ensureLarkCli, getCliInstallation, uninstallLarkCli } from './install-lark-cli.mjs';
import { collectAttachmentsWithCache, materializeTableArchive, resolvePluginCache } from './materializer.mjs';
import { asHistoryCaller, projectContext, traceOperation } from '../../../toolchain/runtime/operation-history.mjs';
import { writeReportBatch, writeTrackedRecord } from './record-history.mjs';

import { doctor } from './runtime.mjs';

function parseArgs(argv) {
  const cmd = argv[0] || 'help';
  const opts = { cmd, project: process.cwd() };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--mode' && argv[i + 1]) opts.mode = argv[++i];
    else if (a === '--app-id' && argv[i + 1]) opts.appId = argv[++i];
    else if (a === '--app-secret' && argv[i + 1]) opts.appSecret = argv[++i];
    else if (a === '--url' && argv[i + 1]) opts.url = argv[++i];
    else if (a === '--project' && argv[i + 1]) opts.project = argv[++i];
    else if (a === '--task-id' && argv[i + 1]) opts.taskId = argv[++i];
    else if (a === '--title' && argv[i + 1]) opts.title = argv[++i];
    else if (a === '--release' && argv[i + 1]) opts.releaseVersion = argv[++i];
    else if (a === '--record-id' && argv[i + 1]) opts.recordId = argv[++i];
    else if (a === '--status' && argv[i + 1]) opts.status = argv[++i];
    else if (a === '--status-field' && argv[i + 1]) opts.statusField = argv[++i];
    else if (a === '--note' && argv[i + 1]) opts.note = argv[++i];
    else if (a === '--note-field' && argv[i + 1]) opts.noteField = argv[++i];
    else if (a === '--progress') opts.progress = true;
    else if (a === '--yes') opts.confirm = true;
    else if (a === '--expected-cli') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('请提供已确认的飞书 CLI 安装路径。');
      opts.expectedCli = argv[++i];
    }
    else if (a === '--input' && argv[i + 1]) opts.input = argv[++i];
    else if (a === '--fields' && argv[i + 1]) opts.fields = argv[++i];
    else if (a === '--stamp' && argv[i + 1]) opts.stamp = argv[++i];
    else if (a === '--max-versions' && argv[i + 1]) opts.maxVersions = Number(argv[++i]) || 5;
  }
  return opts;
}

function flattenFieldValue(val, rowIndex, pendingAttachments) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (Array.isArray(val)) {
    const texts = [];
    for (const item of val) {
      if (item && typeof item === 'object' && item.file_token) {
        const name = item.name || `row-${rowIndex + 1}-${item.file_token.slice(0, 6)}.png`;
        let extra;
        if (URL.canParse(item.url)) extra = new URL(item.url).searchParams.get('extra');
        pendingAttachments.push({ fileToken: item.file_token, filename: name, rowRef: rowIndex + 1, extra });
        texts.push(`[截图:${name}]`);
      } else if (item && typeof item === 'object' && item.text) {
        texts.push(item.text);
      } else if (item && typeof item === 'object' && item.name) {
        texts.push(item.name);
      } else {
        texts.push(String(item));
      }
    }
    return texts.join(', ');
  }
  if (typeof val === 'object' && val.text) return val.text;
  return JSON.stringify(val);
}

function reportFields({ status, note }, opts) {
  if ([status, note].some(value => value !== undefined && typeof value !== 'string') || !(status || note)) {
    throw new Error('每条回填需要 status 或 note 文本。');
  }
  const fields = Object.create(null);
  if (status) fields[opts.statusField || '状态'] = status;
  if (note) fields[opts.noteField || '备注'] = note;
  return fields;
}

// Each desktop request owns an empty marker. Only that request can be cancelled,
// even if a second window has already started a new login.
function loginMarker(id) {
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('飞书登录请求编号无效。');
  return `${SECRETS_PATH}.${id}.pending`;
}

async function personalLogin(opts, emit) {
  const controller = new AbortController();
  const id = randomBytes(16).toString('hex');
  const marker = loginMarker(id);
  const progress = event => {
    if (opts.progress && !controller.signal.aborted) emit(JSON.stringify(event));
  };
  const check = () => {
    if (opts.progress && !fs.existsSync(marker)) {
      controller.abort(Object.assign(new Error('飞书登录已取消。'), { code: 'FEISHU_LOGIN_CANCELLED' }));
    }
  };
  let timer;
  if (opts.progress) {
    fs.mkdirSync(path.dirname(marker), { recursive: true, mode: 0o700 });
    fs.writeFileSync(marker, '', { flag: 'wx', mode: 0o600 });
    timer = setInterval(check, 150);
  }
  try {
    progress({ stage: 'prepare', loginId: id });
    const options = { signal: controller.signal, openBrowser: !opts.progress };
    if ((opts.cmd === 'login' && opts.mode === 'web') || savedOAuthApp(readSecrets())) {
      const session = await runInteractiveOAuthLogin({
        ...options,
        beforeSave: check,
        onListening: ({ authorizeUrl }) => progress({ stage: 'authorize', url: authorizeUrl }),
      });
      emit(JSON.stringify({ loggedIn: session.loggedIn, userName: session.userName, authMode: 'oauth-qr' }));
      return;
    }
    const session = await loginWithLarkCli({ ...options, progress });
    check();
    controller.signal.throwIfAborted();
    // The official CLI owns its tokens. Only persist the selected identity.
    writeSecrets({ authMode: 'lark-cli' });
    emit(JSON.stringify(session));
  } catch (error) {
    controller.signal.throwIfAborted();
    throw error;
  } finally {
    clearInterval(timer);
    if (opts.progress) fs.rmSync(marker, { force: true });
  }
}

async function main(opts, { emit, readInput, requestId, cacheBaseDir, runtime }) {
  const tableRequest = () => createTableRequest({
    ...runtime, cachePath: runtime?.cachePath ?? resolvePluginCache(opts.project, cacheBaseDir),
  });
  if (opts.cmd === 'task-request') {
    const { createTaskRequest } = await import('./task-client.mjs');
    const { method, route, options } = JSON.parse(readInput());
    try {
      const data = await createTaskRequest()(method, route, options);
      emit(JSON.stringify({ ok: true, data }));
    } catch (error) {
      emit(JSON.stringify({ ok: false, error: {
        code: error.code, message: error.message, apiCode: error.apiCode,
      } }));
    }
    return;
  }
  if (opts.cmd === 'doctor') {
    const checks = await doctor({ signal: AbortSignal.timeout(40_000) });
    const status = checks.some(check => check.status === 'fail') ? 'fail'
      : checks.some(check => check.status === 'warn') ? 'warn' : 'pass';
    emit(JSON.stringify(status === 'fail' ? { ok: false, incomplete: true, code: 'PLUGIN_DOCTOR_FAILED', checks }
      : { ok: true, status, checks }));
    if (status === 'fail') process.exitCode = 1;
    return;
  }

  if (opts.cmd === 'install') {
    emit(JSON.stringify({ executable: await ensureLarkCli() }));
    return;
  }
  if (opts.cmd === 'uninstall') {
    emit(JSON.stringify(await uninstallLarkCli({ confirmed: opts.confirm, expected: opts.expectedCli })));
    return;
  }
  if (opts.cmd === 'login' && opts.mode?.startsWith('cancel:')) {
    const marker = loginMarker(opts.mode.slice('cancel:'.length));
    fs.rmSync(marker, { force: true });
    emit(JSON.stringify({ cancelRequested: true }));
    return;
  }
  const defaultLogin = opts.cmd === 'login' && !opts.mode && !opts.appId && !opts.appSecret;
  if (opts.cmd === 'qr-login' || defaultLogin || (opts.cmd === 'login' && opts.mode === 'web')) {
    return personalLogin(opts, emit);
  }

  if (opts.cmd === 'auth-status') {
    let s = readSecrets(undefined, null);
    if (!s || typeof s !== 'object') throw new Error('无法读取飞书会话，请检查本机配置或重新登录。');
    if (usesLocalOAuth(s)) {
      if (s.accessToken && s.refreshToken && s.expiresAt && Date.now() >= Number(s.expiresAt)) {
        await resolveUserAccessToken();
        s = readSecrets();
      }
      const loggedIn = Boolean(s.accessToken && (!s.expiresAt || Date.now() < Number(s.expiresAt)));
      emit(JSON.stringify({
        loggedIn, authMode: loggedIn ? 'oauth-qr' : null,
        userName: loggedIn ? s.userName || '飞书用户' : null,
        appId: s.appId || null, expiresAt: s.expiresAt || null,
      }));
      return;
    }
    const cliInstallation = await getCliInstallation();
    const larkStatus = await getLarkCliStatus().catch(error => ({
      loggedIn: false, cliInstalled: Boolean(cliInstallation), error: error.message,
    }));
    if (larkStatus?.loggedIn) {
      emit(JSON.stringify({ ...larkStatus, cliInstallation }));
      return;
    }
    const loggedIn = Boolean(s.authMode === 'self-built' && s.appId && s.appSecret);
    if (!loggedIn && larkStatus.error) throw new Error(larkStatus.error);
    emit(
      JSON.stringify({
        loggedIn,
        cliInstalled: larkStatus.cliInstalled,
        cliInstallation,
        error: larkStatus.error,
        configured: larkStatus.configured,
        authMode: loggedIn ? 'self-built' : null,
        userName: loggedIn ? '飞书自建应用' : null,
        appId: s.appId || null,
        expiresAt: s.expiresAt || null,
      }),
    );
    return;
  }

  if (opts.cmd === 'logout') {
    if (!usesLocalOAuth(readSecrets())) {
      await logoutLarkCli();
      if ((await getLarkCliStatus()).loggedIn) throw new Error('飞书 CLI 仍处于登录状态，请重试。');
    }
    clearSecrets();
    emit(JSON.stringify({ loggedIn: false }));
    return;
  }

  if (opts.cmd === 'login') {
    const saved = readSecrets();
    const input = opts.input === '-' ? JSON.parse(readInput()) : opts;
    const appId = input.appId || saved.appId || process.env.QUITEER_FEISHU_APP_ID || '';
    const appSecret = input.appSecret || saved.appSecret || process.env.QUITEER_FEISHU_APP_SECRET || '';
    if (!appId || !appSecret) {
      throw new Error('请填写飞书应用的 App ID 与 App Secret');
    }
    if (opts.mode === 'oauth') {
      const res = await runInteractiveOAuthLogin({ appId, appSecret, openBrowser: true });
      emit(JSON.stringify({ ...res, authMode: 'oauth-qr' }));
    } else {
      const nextSecrets = { authMode: 'self-built', appId, appSecret, savedAt: new Date().toISOString() };
      await getTenantAccessToken(nextSecrets, SECRETS_PATH);
      emit(JSON.stringify({ loggedIn: true, authMode: 'self-built', userName: '飞书自建应用', appId }));
    }
    return;
  }

  if (['list', 'create', 'update', 'delete'].includes(opts.cmd)) {
    if (!opts.url) throw new Error('请提供 --url <飞书表格链接>。');
    const input = opts.input === '-' ? JSON.parse(readInput()) : {
      id: opts.recordId, fields: opts.fields ? JSON.parse(opts.fields) : undefined, stamp: opts.stamp,
    };
    if (opts.cmd === 'delete') input.confirm = opts.confirm === true;
    const result = opts.cmd === 'list' ? await tableOperation(await tableRequest(), opts.url)
      : await writeTrackedRecord(projectContext(opts.project, cacheBaseDir), opts.url, opts.cmd, input, { request: await tableRequest() });
    emit(JSON.stringify(result ?? {}));
    return;
  }

  if (opts.cmd === 'pull') {
    const request = await tableRequest();
    const table = await tableOperation(request, opts.url);
    if (table.kind === 'docx' || table.kind === 'doc') {
      opts.taskId ||= 'DOC-' + table.id.slice(0, 8);
      const attachments = await collectAttachmentsWithCache(table.attachments || [], {
        projectRoot: opts.project, cacheBaseDir, signal: runtime?.signal,
        downloader: att => downloadMedia(request, att),
      });
      runtime?.signal.throwIfAborted();
      const res = materializeTableArchive({
        projectRoot: opts.project, cacheBaseDir,
        taskId: opts.taskId,
        title: opts.title || table.title || opts.taskId,
        releaseVersion: opts.releaseVersion || 'unassigned',
        sourceUrl: opts.url,
        rows: [],
        columns: [],
        recordKeys: [],
        kind: table.kind,
        sourceKey: table.sourceKey,
        content: table.content || '',
        children: table.children || [],
        attachments,
        maxVersions: opts.maxVersions,
      });
      if (requestId) {
        emit(JSON.stringify({ requestId, taskId: res.taskId, version: res.pullRev }));
        return;
      }
      emit(
        `OK: 已归档飞书文档（${(table.content || '').length} 字、${res.assetCount} 个附件）-> ${res.taskId} [迭代 ${res.releaseVersion} · 拉取 r${res.pullRev}] (保留 ${res.retainedVersions} 次拉取)`,
      );
      return;
    }
    const pendingAttachments = [];
    const labels = table.fields.map(f => table.kind === 'sheets' && table.fields.some(other => other.key !== f.key && other.label === f.label)
      ? `${f.label} (${f.key})` : f.label);
    const rows = table.rows.map((row, i) => {
      const flat = Object.create(null);
      if (table.kind === 'bitable') flat.record_id = row.id;
      table.fields.forEach((f, n) => {
        const key = labels[n] === 'record_id' && table.kind === 'bitable' ? 'record_id (字段)' : labels[n];
        flat[key] = flattenFieldValue(row.values[f.key], i, pendingAttachments);
      });
      return flat;
    });
    opts.taskId ||= table.kind === 'bitable' ? 'FEISHU-' + table.id.slice(0, 8) : 'SHEET-' + table.id.slice(0, 8);
    const attachments = await collectAttachmentsWithCache(pendingAttachments, {
      projectRoot: opts.project, cacheBaseDir, signal: runtime?.signal,
      downloader: att => downloadMedia(request, att),
    });

    runtime?.signal.throwIfAborted();
    const res = materializeTableArchive({
      projectRoot: opts.project, cacheBaseDir,
      taskId: opts.taskId,
      title: opts.title || table.title || opts.taskId,
      releaseVersion: opts.releaseVersion || 'unassigned',
      sourceUrl: opts.url,
      rows,
      columns: labels,
      recordKeys: table.rows.map(row => row.id),
      kind: table.kind,
      sourceKey: table.sourceKey,
      attachments,
      maxVersions: opts.maxVersions,
    });

    if (requestId) {
      emit(JSON.stringify({ requestId, taskId: res.taskId, version: res.pullRev }));
      return;
    }
    emit(
      `OK: 已汇总 ${rows.length} 条记录与 ${res.assetCount} 张去重截图 -> ${res.taskId} [迭代 ${res.releaseVersion} · 拉取 r${res.pullRev}] (保留 ${res.retainedVersions} 次拉取)`,
    );
    return;
  }

  if (opts.cmd === 'report-back') {
    if (opts.input !== undefined) {
      if (opts.input !== '-' || !opts.url || opts.recordId || opts.status || opts.note) {
        throw new Error('批量回填需要 --url 和 --input -，每条记录的状态或备注通过标准输入提供。');
      }
      const { records } = JSON.parse(readInput());
      if (!Array.isArray(records) || !records.length || records.length > 500) throw new Error('每批需要 1 至 500 条记录。');
      const ids = new Set();
      const updates = records.map(row => {
        if (!row || typeof row.recordId !== 'string' || !/^[\w-]+$/.test(row.recordId) || ids.has(row.recordId)) {
          throw new Error('批量回填需要有效且唯一的 recordId。');
        }
        ids.add(row.recordId);
        return { record_id: row.recordId, fields: reportFields(row, opts) };
      });
      const recordIds = await writeReportBatch(projectContext(opts.project, cacheBaseDir), opts.url, updates, await tableRequest());
      emit(JSON.stringify({ recordIds }));
      return;
    }
    if (!opts.url || !opts.recordId || (!opts.status && !opts.note)) {
      throw new Error(
        '用法: quiteer-feishu-tables report-back --url <飞书多维表格URL> --record-id <rec_xxx> --status <状态> [--note <备注>] [--status-field 状态] [--note-field 备注]',
      );
    }
    const fields = reportFields(opts, opts);
    try {
      await writeTrackedRecord(projectContext(opts.project, cacheBaseDir), opts.url, 'update', { id: opts.recordId, fields }, {
        label: '回填飞书记录', reportBack: true, request: await tableRequest(),
      });
    } catch (error) {
      if (error.beforeWrite) throw error;
      throw new Error(`${error.message}。请先核对原表再重试。`, { cause: error });
    }
    emit(`OK: 已回填 ${opts.recordId} (${Object.entries(fields).map(([k, v]) => `${k}=${v}`).join(', ')})`);
    return;
  }

  emit(`quiteer-plugin-feishu-tables (QuiAI Loom 内置飞书插件)
用法:
  install / qr-login / auth-status / logout  安装 CLI、绑定、查看状态或退出
  login --mode web [--progress]             使用已配置的 OAuth 应用进行网页登录
  uninstall --yes                          卸载工作台或全局 npm 安装的飞书 CLI
  list / create / update / delete --url <链接> [--record-id <记录或行号>] [--fields <JSON>] [--stamp <行标记>] [--yes]
  login  --app-id <ID> --app-secret <SECRET> [--mode self-built|oauth]   保存凭据（默认自建应用）
  pull        --url <飞书表格或知识库URL> --project <项目目录> [--release v2.4.0] [--task-id <ID>]       拉取表格或知识库文档并版本化归档
  report-back --url <飞书多维表格URL> --record-id <rec_xxx> --status <状态> [--note <备注>]      回填飞书多维表格状态与备注
  report-back --url <飞书多维表格URL> --input -    从标准输入读取 {"records":[{"recordId":"rec_xxx","status":"复测"}]} 批量回填`);
}

async function dispatch(argv, options) {
  const opts = parseArgs(argv);
  if (options.projectRoot) opts.project = options.projectRoot;
  const labels = { install: '安装飞书 CLI', uninstall: '卸载飞书 CLI', login: '绑定飞书账号', 'qr-login': '绑定飞书账号',
    logout: '退出飞书账号', pull: '拉取飞书资料', list: '查看飞书资料' };
  if (!Object.hasOwn(labels, opts.cmd)) return main(opts, options);
  const ctx = ['pull', 'list'].includes(opts.cmd) ? projectContext(opts.project, options.cacheBaseDir) : projectContext();
  const label = opts.cmd === 'login' && opts.mode?.startsWith('cancel:') ? '取消飞书登录' : labels[opts.cmd];
  return traceOperation(ctx, label, opts.taskId, () => main(opts, options));
}

export async function runWorkspaceCommand(argv, runtime, { input, caller, requestId, cacheBaseDir, projectRoot } = {}) {
  if (!['list', 'create', 'update', 'delete', 'pull', 'report-back'].includes(argv[0])) {
    throw new Error('飞书工作区操作无效。');
  }
  runtime.signal.throwIfAborted();
  let output = '';
  await asHistoryCaller(caller, () => dispatch(argv, {
    runtime, requestId, cacheBaseDir, projectRoot, readInput: () => input,
    emit: line => { output += line + '\n'; },
  }));
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  dispatch(process.argv.slice(2), { emit: console.log, readInput: () => fs.readFileSync(0, 'utf8'),
    requestId: process.env.QUITEER_PULL_REQUEST_ID }).catch(err => {
    if (['login', 'qr-login', 'logout', 'auth-status'].includes(process.argv[2])) {
      const code = ['FEISHU_LOGIN_CANCELLED', 'FEISHU_WEB_UNCONFIGURED'].includes(err.code) ? err.code : 'FEISHU_AUTH_FAILED';
      const message = err.code === 'EADDRINUSE' ? '飞书授权回调端口被占用，请稍后重试。'
        : err.name === 'TimeoutError' ? '飞书连接超时，请重试。'
        : err.name === 'SyntaxError' ? '飞书授权响应格式无效，请重试。'
        : err.message === 'fetch failed' ? '无法连接飞书，请检查网络后重试。'
        : /https?:\/\/|device_code|app_secret|access_token|refresh_token/i.test(err.message)
          ? '飞书授权响应异常，请重试。' : err.message;
      console.error(JSON.stringify({ ok: false, code, incomplete: true, message }));
    } else console.error(`[feishu-tables] ${err.message}`);
    process.exitCode = 1;
  });
}
