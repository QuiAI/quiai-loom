import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function resolveQpilotBinary(config = {}) {
  const configured = typeof config?.binaryPath === 'string' ? config.binaryPath.trim() : '';
  return configured || 'qpilot';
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

export async function doctor(config = {}, options = {}) {
  const bin = resolveQpilotBinary(config);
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
      const ok = typeof browser === 'boolean' ? browser : Boolean(browser?.available ?? browser?.ok ?? browser?.path);
      const detail =
        typeof browser === 'object' && browser
          ? String(browser.path ?? browser.detail ?? browser.version ?? (ok ? '可用' : '未检测到浏览器'))
          : ok
            ? '本地浏览器 / CDP 可用'
            : '未检测到可用浏览器';
      checks.push({
        key: 'qpilot-browser',
        label: '本地浏览器 / CDP 运行时',
        status: ok ? 'pass' : 'warn',
        detail,
      });
    }

    const daemon = data.daemon;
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
      const synced =
        typeof skill === 'string'
          ? /ok|synced|installed|ready/i.test(skill)
          : Boolean(skill?.installed ?? skill?.synced ?? skill?.ok);
      const detail =
        typeof skill === 'string'
          ? skill
          : String(skill?.detail ?? skill?.status ?? (synced ? '已同步到 Harness' : '尚未同步，可点击顶部「同步 Skill」'));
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
        detail: `未检测到 ${bin}：${err instanceof Error ? err.message : String(err)}`,
        installCmd:
          '从 https://github.com/TaiAiAc/quiteer-pilot/releases/tag/v0.4.0 下载 qpilot 并加入 PATH，或在插件配置中填写 binaryPath',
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
  const bin = resolveQpilotBinary(config);
  const env = buildQpilotEnv(config);

  if (action === 'upgrade') {
    const { stdout, stderr } = await execFileAsync(bin, ['upgrade', '--with-skill', '--json'], {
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
      message: parsed?.message || String(stdout || stderr || 'qpilot 升级检查完成').trim(),
    };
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
      action: 'install-skill',
      message: String(stdout || stderr || '已同步 qpilot Skill 到本地 Harness').trim(),
    };
  }

  const unavailable = { available: false, rawCount: 0, sessions: [], runs: [], failures: [] };
  const { signal } = options;
  if (signal?.aborted) return unavailable;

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
