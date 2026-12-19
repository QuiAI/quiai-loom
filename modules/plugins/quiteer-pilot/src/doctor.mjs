import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

const execFileAsync = promisify(execFile);
const binaryName = process.platform === 'win32' ? 'qpilot.exe' : 'qpilot';
const releaseBase = 'https://github.com/TaiAiAc/quiteer-pilot/releases/latest/download/';
const maxDownload = 64 * 1024 * 1024;

export function managedQpilotDir() {
  return path.join(os.homedir(), '.config', 'quiteer-loom', 'tools', 'quiteer-pilot');
}

function managedQpilotBinary() {
  return path.join(managedQpilotDir(), binaryName);
}

function configuredBinary(config = {}) {
  const raw = typeof config?.binaryPath === 'string' ? config.binaryPath.trim() : '';
  if (!raw) return '';
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(2));
  return raw;
}

function isExecutableFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function searchDirs() {
  const fromEnv = String(process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean);
  const extra =
    process.platform === 'darwin'
      ? [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          '/usr/bin',
          path.join(os.homedir(), '.local', 'bin'),
          path.join(os.homedir(), '.cargo', 'bin'),
          path.join(os.homedir(), 'bin'),
        ]
      : process.platform === 'win32'
        ? []
        : [
            '/usr/local/bin',
            '/usr/bin',
            path.join(os.homedir(), '.local', 'bin'),
            path.join(os.homedir(), '.cargo', 'bin'),
            path.join(os.homedir(), 'bin'),
          ];
  return [...new Set([...fromEnv, ...extra])];
}

export function qpilotBinaryInfo(config = {}) {
  const configured = configuredBinary(config);
  if (configured) {
    return { bin: configured, source: 'config', available: isExecutableFile(configured), configured: true };
  }
  const managed = managedQpilotBinary();
  if (isExecutableFile(managed)) {
    return { bin: managed, source: 'managed', available: true, configured: false };
  }
  for (const dir of searchDirs()) {
    const candidate = path.join(dir, binaryName);
    if (isExecutableFile(candidate)) {
      return { bin: candidate, source: 'path', available: true, configured: false };
    }
  }
  return { bin: binaryName, source: 'missing', available: false, configured: false };
}

export function resolveQpilotBinary(config = {}) {
  return qpilotBinaryInfo(config).bin;
}

function buildQpilotEnv(config = {}) {
  const env = { ...process.env };
  const sink = typeof config?.eventSink === 'string' ? config.eventSink.trim() : '';
  if (sink) env.QPILOT_EVENT_SINK = sink;
  return env;
}

function tryParseJson(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function qpilotAsset() {
  if (process.platform === 'darwin') {
    if (process.arch === 'arm64') return 'qpilot-aarch64-apple-darwin.tar.gz';
    if (process.arch === 'x64') return 'qpilot-x86_64-apple-darwin.tar.gz';
  }
  if (process.platform === 'win32' && process.arch === 'x64') return 'qpilot-x86_64-pc-windows-msvc.zip';
  if (process.platform === 'linux' && process.arch === 'x64') {
    return 'qpilot-x86_64-unknown-linux-gnu.tar.gz';
  }
  return '';
}

async function fetchLimited(url, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, { redirect: 'follow', signal: controller.signal });
    if (!res.ok) throw new Error(`下载 qpilot 失败：HTTP ${res.status}`);
    const length = Number(res.headers.get('content-length') || 0);
    if (length > maxDownload) throw new Error('qpilot 安装包大小异常。');
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > maxDownload) throw new Error('qpilot 安装包大小异常。');
    return buffer;
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) {
      throw new Error('下载 qpilot 超时，请检查网络后重试。');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function checksumFor(text, filename) {
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (match && match[2] === filename) return match[1].toLowerCase();
  }
  return '';
}

function cString(buffer) {
  const end = buffer.indexOf(0);
  return buffer.subarray(0, end === -1 ? buffer.length : end).toString('utf8');
}

function extractQpilotFromTarGz(archive) {
  const tar = gunzipSync(archive);
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = cString(header.subarray(0, 100));
    const prefix = cString(header.subarray(345, 500));
    const fullName = prefix ? `${prefix}/${name}` : name;
    const sizeText = cString(header.subarray(124, 136)).trim();
    const size = sizeText ? parseInt(sizeText, 8) : 0;
    const type = header[156] === 0 ? '0' : String.fromCharCode(header[156]);
    if (!Number.isFinite(size) || size < 0 || size > maxDownload) {
      throw new Error('qpilot 安装包格式异常。');
    }
    const start = offset + 512;
    const end = start + size;
    if (end > tar.length) throw new Error('qpilot 安装包不完整。');
    if ((type === '0' || type === '7') && path.basename(fullName) === binaryName) {
      return Buffer.from(tar.subarray(start, end));
    }
    offset = start + Math.ceil(size / 512) * 512;
  }
  throw new Error('qpilot 安装包中未找到可执行文件。');
}

export async function installQpilot(options = {}) {
  const asset = qpilotAsset();
  if (!asset) {
    throw new Error('当前平台暂不支持自动安装 qpilot，请从 GitHub Releases 下载后配置 binaryPath 或加入 PATH。');
  }
  let archive;
  let sums;
  try {
    [archive, sums] = await Promise.all([
      fetchLimited(releaseBase + asset, options.signal),
      fetchLimited(releaseBase + 'SHA256SUMS.txt', options.signal),
    ]);
  } catch (error) {
    if (options.signal?.aborted) throw new Error('下载 qpilot 超时或已取消，请检查网络后重试。');
    throw error instanceof Error ? error : new Error(String(error));
  }
  const expected = checksumFor(sums.toString('utf8'), asset);
  if (!expected) throw new Error('qpilot 发布校验文件中缺少当前平台的校验值。');
  const actual = createHash('sha256').update(archive).digest('hex');
  if (actual !== expected) throw new Error('qpilot 安装包校验失败，已中止安装。');
  const dir = options.dir || managedQpilotDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = path.join(dir, binaryName);
  const temp = path.join(dir, randomUUID() + '-' + binaryName);
  let version;
  const zip = temp + '.zip';
  try {
    let binary;
    if (asset.endsWith('.zip')) {
      fs.writeFileSync(zip, archive, { mode: 0o600, flag: 'wx' });
      const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
      ({ stdout: binary } = await execFileAsync(tar, ['-xOf', zip, binaryName], {
        encoding: 'buffer', maxBuffer: maxDownload, timeout: 15000, signal: options.signal, windowsHide: true,
      }));
    } else binary = extractQpilotFromTarGz(archive);
    fs.writeFileSync(temp, binary, { mode: 0o755, flag: 'wx' });
    fs.chmodSync(temp, 0o755);
    const { stdout } = await execFileAsync(temp, ['--version'], {
      timeout: 5000, signal: options.signal, windowsHide: true,
    });
    version = /(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/.exec(String(stdout))?.[1];
    if (!version) throw new Error('qpilot 版本验证失败，已保留原安装。');
    options.signal?.throwIfAborted();
    fs.renameSync(temp, target);
  } finally {
    fs.rmSync(temp, { force: true });
    fs.rmSync(zip, { force: true });
  }
  return { bin: target, version };
}

export async function doctor(config = {}, options = {}) {
  const info = qpilotBinaryInfo(config);
  const bin = info.bin;
  const env = buildQpilotEnv(config);
  const checks = [];

  let doctorParsed = null;
  try {
    const { stdout } = await execFileAsync(bin, ['doctor', '--json'], {
      timeout: 5000,
      signal: options.signal,
      windowsHide: true,
      env,
    });
    doctorParsed = tryParseJson(stdout);
  } catch {
    // Fallback to `--version` for older binaries or non-zero doctor exit codes
  }

  if (doctorParsed && typeof doctorParsed === 'object') {
    const data = doctorParsed.data && typeof doctorParsed.data === 'object' ? doctorParsed.data : doctorParsed;
    const version = String(data.version ?? data.qpilotVersion ?? 'installed');
    checks.push({
      key: 'qpilot-binary',
      label: 'qpilot 可执行文件',
      status: 'pass',
      version,
      detail: `已检测到 ${bin} (${version})`,
    });

    const browser = data.browser ?? data.chrome ?? data.chromium;
    if (browser !== undefined) {
      let ok;
      let detail;
      if (typeof browser === 'string') {
        ok = Boolean(browser.trim());
        detail = ok
          ? browser.trim()
          : typeof data.browserError === 'string' && data.browserError
            ? data.browserError
            : '未检测到可用浏览器';
      } else if (typeof browser === 'boolean') {
        ok = browser;
        detail = ok ? '本地浏览器 / CDP 可用' : '未检测到可用浏览器';
      } else if (browser && typeof browser === 'object') {
        ok = Boolean(browser.available ?? browser.ok ?? browser.path);
        detail = String(browser.path ?? browser.detail ?? browser.version ?? (ok ? '可用' : '未检测到浏览器'));
      } else {
        ok = false;
        detail = '未检测到可用浏览器';
      }
      checks.push({
        key: 'qpilot-browser',
        label: '本地浏览器 / CDP 运行时',
        status: ok ? 'pass' : 'warn',
        detail,
      });
    }

    const daemon = data.daemon ?? (typeof data.daemonRunning === 'boolean' ? data.daemonRunning : undefined);
    if (daemon !== undefined) {
      const running = typeof daemon === 'boolean' ? daemon : Boolean(daemon?.running ?? daemon?.online ?? daemon?.ok);
      checks.push({
        key: 'qpilot-daemon',
        label: 'qpilot 后台服务',
        status: running ? 'pass' : 'warn',
        detail: running ? '运行中' : '按需冷启动（当前未常驻）',
      });
    }

    const skill = data.skillStatus ?? data.skill;
    if (skill !== undefined) {
      const text = typeof skill === 'string' ? skill.trim() : '';
      const synced =
        typeof skill === 'string'
          ? /^(ok|synced|installed|ready)$/i.test(text)
          : Boolean(skill?.installed ?? skill?.synced ?? skill?.ok);
      const detail = synced
        ? text || '已同步到 Harness'
        : typeof skill === 'string'
          ? text === '' || /missing|not.?installed|pending/i.test(text)
            ? '尚未同步，可点击顶部「同步 Skill」'
            : text
          : String(skill?.detail ?? skill?.status ?? '尚未同步，可点击顶部「同步 Skill」');
      checks.push({
        key: 'qpilot-skill',
        label: 'qpilot Skill 同步状态',
        status: synced ? 'pass' : 'warn',
        detail,
      });
    }
  } else {
    try {
      const { stdout } = await execFileAsync(bin, ['--version'], {
        timeout: 5000,
        signal: options.signal,
        windowsHide: true,
        env,
      });
      const version = String(stdout || '').trim() || 'installed';
      checks.push({
        key: 'qpilot-binary',
        label: 'qpilot 可执行文件',
        status: 'pass',
        version,
        detail: `已检测到 ${bin} (${version})`,
      });
    } catch (err) {
      checks.push({
        key: 'qpilot-binary',
        label: 'qpilot 可执行文件',
        status: 'fail',
        missingRequired: 'component',
        detail: info.available ? 'qpilot 启动失败，请检查文件权限和版本。' : info.configured ? '配置的 qpilot 路径不可用，请修改或清空 binaryPath。' : '未检测到 qpilot，请先安装可执行文件。',
        installCmd:
          '启用后点击「一键安装 qpilot」，或从 https://github.com/TaiAiAc/quiteer-pilot/releases/latest 下载后加入 PATH，或在插件配置中填写 binaryPath',
      });
    }
  }

  const endpoint = typeof config?.cdpEndpoint === 'string' ? config.cdpEndpoint.trim() : '';
  if (endpoint) {
    try {
      const targetUrl = endpoint.endsWith('/json/version')
        ? endpoint
        : `${endpoint.replace(/\/$/, '')}/json/version`;
      const res = await fetch(targetUrl, { signal: options.signal });
      checks.push({
        key: 'cdp-endpoint',
        label: 'CDP 调试端口连通性',
        status: res.ok ? 'pass' : 'warn',
        detail: res.ok ? `已连接 ${endpoint}` : `HTTP ${res.status} (${endpoint})`,
      });
    } catch {
      checks.push({
        key: 'cdp-endpoint',
        label: 'CDP 调试端口连通性',
        status: 'warn',
        detail: `暂未连通 ${endpoint}（应用未启动调试端口时属正常）`,
      });
    }
  }

  return checks;
}

function describeUpgrade(parsed, stdout, stderr) {
  if (parsed && typeof parsed === 'object') {
    if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message.trim();
    if (parsed.upgraded) return `qpilot 已升级${parsed.latest ? `到 v${parsed.latest}` : ''}`;
    if (parsed.upToDate) return `qpilot 已是最新版本${parsed.latest ? ` v${parsed.latest}` : ''}`;
  }
  const text = String(stdout || stderr || '').trim();
  return text && !text.startsWith('{') ? text : 'qpilot 升级检查完成';
}

function execErrorMessage(error, bin) {
  const code = error && typeof error === 'object' ? error.code : undefined;
  if (code === 'ENOENT') {
    return `未找到 qpilot 可执行文件（${bin}），请检查插件配置 binaryPath，或点击「一键安装 qpilot」。`;
  }
  const stdout = error && typeof error === 'object' && typeof error.stdout === 'string' ? error.stdout : '';
  const stderr = error && typeof error === 'object' && typeof error.stderr === 'string' ? error.stderr : '';
  const parsed = tryParseJson(stdout) || tryParseJson(stderr);
  if (parsed && typeof parsed === 'object') {
    const message = parsed.message ?? parsed.error ?? parsed.reason;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  const lines = (stderr || stdout || (error instanceof Error ? error.message : String(error || '')))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.at(-1) || 'qpilot 执行失败';
}

function summarizeEvents(ndjsonText) {
  const lines = String(ndjsonText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const activeSessions = new Map();
  const runs = [];
  const failures = [];

  for (const line of lines) {
    const ev = tryParseJson(line);
    if (!ev || typeof ev !== 'object') continue;
    const type = String(ev.type ?? ev.event ?? '');
    const ts = String(ev.timestamp ?? ev.ts ?? ev.at ?? '');
    const sessionId = String(ev.sessionId ?? ev.session_id ?? '');

    if (type === 'session.opened' && sessionId) {
      activeSessions.set(sessionId, {
        sessionId,
        cdpPort: ev.cdpPort ?? ev.cdp_port,
        targets: Array.isArray(ev.targets) ? ev.targets.length : Number(ev.targetsCount ?? 0),
        openedAt: ts,
      });
    } else if (type === 'session.closed' && sessionId) {
      activeSessions.delete(sessionId);
    } else if (type === 'inspect.finished' || type === 'run.finished') {
      const ok = ev.ok !== false && ev.status !== 'failed' && ev.status !== 'error';
      const durationMs = Number(ev.durationMs ?? ev.duration_ms ?? 0);
      const passedSteps = Number(ev.passedSteps ?? ev.passed ?? (ok ? 1 : 0));
      const totalSteps = Number(ev.totalSteps ?? ev.total ?? 1);
      const url = typeof ev.url === 'string' ? ev.url : undefined;
      const recentErrors = Array.isArray(ev.recentErrors)
        ? ev.recentErrors.slice(0, 3).map(String)
        : typeof ev.error === 'string'
          ? [ev.error]
          : [];
      runs.push({ type, ok, durationMs, passedSteps, totalSteps, url, timestamp: ts });
      if (!ok || recentErrors.length > 0) {
        failures.push({
          type,
          url: url || 'unknown',
          errors: recentErrors.length > 0 ? recentErrors : ['验收步骤未通过'],
          timestamp: ts,
        });
      }
    }
  }

  return {
    available: true,
    rawCount: lines.length,
    sessions: Array.from(activeSessions.values()).slice(0, 6),
    runs: runs.slice(-8).reverse(),
    failures: failures.slice(-5).reverse(),
  };
}

export async function runQpilotAction(config = {}, action = 'events', options = {}) {
  const env = buildQpilotEnv(config);

  if (action === 'upgrade' || action === 'install-skill') {
    const info = qpilotBinaryInfo(config);
    let bin = info.bin;
    try {
      if (info.configured && !info.available) {
        return {
          ok: false,
          code: 'BACKEND_MISSING',
          message: `未找到配置的 qpilot 可执行文件：${info.bin}，请检查插件配置 binaryPath。`,
        };
      }
      let newlyInstalled = null;
      if (!info.available) {
        const installed = await installQpilot({ signal: options.signal });
        bin = installed.bin;
        newlyInstalled = installed;
      }
      if (action === 'install-skill') {
        const { stdout, stderr } = await execFileAsync(bin, ['install-skill', '--force'], {
          timeout: 30_000,
          signal: options.signal,
          windowsHide: true,
          env,
        });
        return {
          ok: true,
          action,
          installed: Boolean(newlyInstalled),
          message: String(stdout || stderr || '已同步 qpilot Skill 到本地 Harness').trim(),
        };
      }
      if (newlyInstalled) {
        return { ok: true, action, installed: true, message: `已安装 qpilot v${newlyInstalled.version}，可按需同步 Skill。` };
      }
      const { stdout, stderr } = await execFileAsync(bin, ['upgrade', '--json'], {
        timeout: 60_000,
        signal: options.signal,
        windowsHide: true,
        env,
      });
      const parsed = tryParseJson(stdout);
      return {
        ok: true,
        action: 'upgrade',
        parsed,
        message: describeUpgrade(parsed, stdout, stderr),
      };
    } catch (error) {
      if (options.signal?.aborted) {
        return { ok: false, code: 'PLUGIN_TIMEOUT', message: 'qpilot 操作超时或已取消，请稍后重试。' };
      }
      return { ok: false, code: 'PLUGIN_CALL_FAILED', message: execErrorMessage(error, bin) };
    }
  }

  const unavailable = { available: false, rawCount: 0, sessions: [], runs: [], failures: [] };
  const { signal } = options;
  if (signal?.aborted) return unavailable;

  const bin = resolveQpilotBinary(config);

  // v0.4.0 exposes a live stream, not a finite history query.
  try {
    const sample = await new Promise((resolve) => {
      const child = spawn(bin, ['events'], {
        windowsHide: true,
        env,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let stdout = '';
      let truncated = false;
      let stopping = false;
      let aborted = false;
      let settled = false;
      let deadline;
      let reap;

      function finish(result) {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        clearTimeout(reap);
        signal?.removeEventListener('abort', abort);
        resolve(result);
      }
      function stop() {
        if (stopping) return;
        stopping = true;
        try { child.kill(); } catch { /* already exited */ }
        reap = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch { /* already exited */ }
          finish(null);
        }, 200);
      }
      function abort() {
        aborted = true;
        stop();
      }

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        const remaining = 1024 * 1024 - stdout.length;
        if (chunk.length > remaining) truncated = true;
        if (remaining > 0) stdout += chunk.slice(0, remaining);
      });
      child.once('error', () => finish(null));
      child.once('close', (code) => {
        if (aborted || (code !== 0 && !(stopping && code === null))) {
          finish(null);
          return;
        }
        // A stopped or capped stream can end in the middle of a JSON record.
        finish(stopping || truncated ? stdout.slice(0, stdout.lastIndexOf('\n') + 1) : stdout);
      });
      deadline = setTimeout(stop, 600);
      signal?.addEventListener('abort', abort, { once: true });
    });
    if (sample === null) return unavailable;
    const normalized = sample.split(/\r?\n/).map((line) => {
      const event = tryParseJson(line);
      if (event?.schema !== 'qpilot.event.v1') return line;
      const payload = event.payload;
      const timestamp = Number.isFinite(event.tsMs) ? new Date(event.tsMs) : null;
      return JSON.stringify({
        ...(payload && typeof payload === 'object' ? payload : {}),
        type: event.kind,
        sessionId: event.sessionId,
        timestamp: timestamp && Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : '',
      });
    }).join('\n');
    return summarizeEvents(normalized);
  } catch {
    return unavailable;
  }
}
