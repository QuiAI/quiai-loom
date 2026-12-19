import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { managedResourceRoot } from '../../../toolchain/runtime/plugin-resources.mjs';
import { GraphifyError } from './cache.mjs';

export const PIN = '0.9.129';
const BRIDGE = fileURLToPath(new URL('./bridge.py', import.meta.url));

function run(executable, args, cwd, signal, timeout) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(path|pathext|systemroot|windir|home|userprofile|localappdata|appdata)$/i.test(key)));
    const child = spawn(executable, args, {
      cwd, windowsHide: true, detached: process.platform !== 'win32',
      env: {
        ...env, TMP: cwd, TEMP: cwd, TMPDIR: cwd, XDG_CACHE_HOME: cwd,
        GRAPHIFY_OUT: path.join(cwd, 'graphify-out'), GRAPHIFY_BACKEND: 'none',
        PYTHONHASHSEED: '0', PYTHONUTF8: '1', GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: os.devNull,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let failure;
    let length = 0;
    const stdout = [];
    const stderr = [];
    const stop = (code, message) => {
      if (failure) return;
      failure = new GraphifyError(code, message);
      if (!child.pid) return;
      if (process.platform !== 'win32') {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      } else {
        const killer = spawn(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/taskkill.exe'),
          ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => child.kill('SIGKILL'));
        killer.once('exit', code => { if (code !== 0) child.kill('SIGKILL'); });
      }
    };
    const abort = () => stop('PLUGIN_TIMEOUT', 'Graphify invocation was interrupted.');
    const timer = setTimeout(() => stop('PLUGIN_TIMEOUT', 'Graphify invocation timed out.'), timeout);
    const collect = target => chunk => {
      if (failure) return;
      length += chunk.length;
      if (length > 4 * 1024 * 1024) stop('PLUGIN_PROCESS_EXIT', 'Graphify exceeded the output limit.');
      else target.push(chunk);
    };
    child.stdout.on('data', collect(stdout));
    child.stderr.on('data', collect(stderr));
    child.once('error', error => {
      failure ??= new GraphifyError(error.code === 'ENOENT' ? 'PLUGIN_RUNTIME_UNAVAILABLE' : 'PLUGIN_PROCESS_EXIT',
        'Could not start ' + path.basename(executable) + '.');
    });
    child.once('close', (code, exitSignal) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (failure) reject(failure);
      else if (exitSignal) reject(new GraphifyError('PLUGIN_PROCESS_EXIT', 'Graphify process was terminated.'));
      else resolve({ code, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') });
    });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

async function probe(executable, prefix, cwd, signal) {
  try {
    const { code, stdout } = await run(executable, [...prefix, '-BP', BRIDGE, 'probe'], cwd, signal, 10_000);
    if (code !== 0) return null;
    const result = JSON.parse(stdout);
    if (typeof result?.python !== 'string' || typeof result.supported !== 'boolean' || typeof result.leiden !== 'boolean'
      || (result.graphify !== null && typeof result.graphify !== 'string')) return null;
    return { ...result, executable, prefix };
  } catch (error) {
    // A missing executable is definitive. A failed or unreadable probe is not.
    if (error.code === 'PLUGIN_RUNTIME_UNAVAILABLE') return undefined;
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function pythonCandidates(env = process.env, managed = managedResourceRoot('graphify')) {
  const candidates = [];
  if (env.QUITEER_GRAPHIFY_PYTHON) {
    candidates.push([path.resolve(env.QUITEER_GRAPHIFY_PYTHON), []]);
  } else {
    candidates.push(['python3', []], ['python', []]);
    if (process.platform === 'win32') candidates.push(['py', ['-3']]);
    // Reuse an existing uv tool environment without invoking uv or changing its files.
    const data = process.platform === 'win32' ? env.APPDATA : env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share');
    const tools = env.UV_TOOL_DIR || (data && path.join(data, 'uv/tools'));
    if (tools && path.isAbsolute(tools)) {
      const existing = path.join(tools, 'graphifyy', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
      if (fs.existsSync(existing)) candidates.push([existing, []]);
    }
  }
  // Explicit overrides come first. Otherwise prefer the verified installation
  // over PATH shims such as the macOS developer tools stub.
  if (managed) candidates.splice(env.QUITEER_GRAPHIFY_PYTHON ? 1 : 0, 0,
    [path.join(managed, 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3'), ['-s']]);
  return candidates;
}

export async function diagnose(cwd, signal) {
  const candidates = pythonCandidates();
  let python;
  let graphify;
  let inconclusive = false;
  for (const [executable, prefix] of candidates) {
    const result = await probe(executable, prefix, cwd, signal);
    if (result === null) inconclusive = true;
    if (result) {
      if (!python || result.supported) python = result;
      if (result.graphify && (!graphify || result.graphify === PIN)) graphify = result;
      if (result.leiden) break;
    }
  }
  return {
    engine: graphify?.leiden ? graphify : null,
    checks: [
      {
        key: 'python', label: 'Python', status: python?.supported ? 'pass' : 'fail', version: python?.python,
        ...(!inconclusive && !python && { missingRequired: 'component' }),
        ...(!python?.supported && { detail: '未检测到可用的 Python 3.11.5–3.14。安装运行环境时会一并提供。' }),
      },
      {
        key: 'graphify', label: 'Graphify CLI (graphifyy)', status: graphify?.leiden ? 'pass' : 'fail', version: graphify?.graphify,
        ...(!inconclusive && python?.supported && !graphify && { missingRequired: 'component' }),
        ...(!graphify?.leiden && { detail: '缺少 Graphify ' + PIN + ' 或 Leiden 组件。' }),
      },
    ],
  };
}

export async function extract(engine, project, stage, signal) {
  const { code, stdout, stderr } = await run(engine.executable,
    [...engine.prefix, '-BP', BRIDGE, 'build', project], stage, signal, 420_000);
  if (code !== 0) {
    throw new GraphifyError('PLUGIN_CALL_FAILED', 'Graphify code-only build failed.',
      { exitCode: code, diagnostic: (stderr.trim() || stdout.trim()).slice(-2400) });
  }
  return (stdout + '\n' + stderr).split(/\r?\n/).filter(line =>
    /skipped|unsupported|unresolved|failed|warning/i.test(line)).slice(0, 20);
}
