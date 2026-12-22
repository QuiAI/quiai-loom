import fs from 'node:fs';
import path from 'node:path';
import { listSourceFiles } from './source-files.js';

const JS_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue']);
const RUST_EXTS = new Set(['.rs']);

export interface IpcCallSite {
  channel: string;
  file: string;
  line: number;
  kind: 'tauri' | 'electron';
}

export interface IpcBridgeCheckResult {
  matchedCount: number;
  missingInBackend: IpcCallSite[];
  unusedInFrontend: IpcCallSite[];
  compactText: string;
}

function lineStarts(content: string): number[] {
  const starts = [0];
  for (let i = content.indexOf('\n'); i !== -1; i = content.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

function lineAt(starts: number[], index: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= index) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

function bySite(a: IpcCallSite, b: IpcCallSite): number {
  return a.file.localeCompare(b.file) || a.line - b.line || a.channel.localeCompare(b.channel);
}

/**
 * Electron / Tauri 跨进程 IPC 对齐静态检查：
 * 比对前端 invoke() / ipcRenderer.invoke() 与后端 #[tauri::command] / ipcMain.handle()。
 * 只扫描 Git 跟踪或未被忽略的源码文件，避免把构建产物和临时目录里的 invoke() 当成真实调用。
 */
export function checkIpcBridge(projectRoot: string): IpcBridgeCheckResult {
  const absRoot = path.resolve(projectRoot);
  const rel = (p: string): string => path.relative(absRoot, p).split(path.sep).join('/');

  const frontendCalls: IpcCallSite[] = [];
  const backendHandlers = new Map<string, IpcCallSite>();

  // 1. 扫描前端调用点与 Electron ipcMain 注册点
  const jsFiles = listSourceFiles(absRoot, JS_EXTS, { gitFailure: 'walk' });
  const tauriInvokeRe = /\binvoke(?:<[^>]+>)?\(\s*['"]([a-zA-Z0-9_:-]+)['"]/g;
  const electronInvokeRe = /\bipcRenderer\.(?:invoke|send)\(\s*['"]([a-zA-Z0-9_:-]+)['"]/g;
  const electronHandleRe = /\bipcMain\.(?:handle|on)\(\s*['"]([a-zA-Z0-9_:-]+)['"]/g;

  for (const file of jsFiles) {
    let content: string;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const relPath = rel(file);
    const starts = lineStarts(content);

    let m: RegExpExecArray | null;
    tauriInvokeRe.lastIndex = 0;
    while ((m = tauriInvokeRe.exec(content)) !== null) {
      frontendCalls.push({ channel: m[1], file: relPath, line: lineAt(starts, m.index), kind: 'tauri' });
    }

    electronInvokeRe.lastIndex = 0;
    while ((m = electronInvokeRe.exec(content)) !== null) {
      frontendCalls.push({ channel: m[1], file: relPath, line: lineAt(starts, m.index), kind: 'electron' });
    }

    electronHandleRe.lastIndex = 0;
    while ((m = electronHandleRe.exec(content)) !== null) {
      backendHandlers.set(m[1], { channel: m[1], file: relPath, line: lineAt(starts, m.index), kind: 'electron' });
    }
  }

  // 2. 扫描 Tauri Rust #[tauri::command] 注册点
  for (const file of listSourceFiles(absRoot, RUST_EXTS, { gitFailure: 'walk' })) {
    let content: string;
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (!content.includes('tauri::command')) continue;
    const relPath = rel(file);
    const starts = lineStarts(content);
    const tauriCmdRe = /#\[tauri::command[^\]]*\]\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-zA-Z0-9_]+)/g;
    let m: RegExpExecArray | null;
    while ((m = tauriCmdRe.exec(content)) !== null) {
      backendHandlers.set(m[1], { channel: m[1], file: relPath, line: lineAt(starts, m.index), kind: 'tauri' });
    }
  }

  const calledSet = new Set<string>();
  const missingInBackend: IpcCallSite[] = [];
  for (const call of frontendCalls) {
    calledSet.add(call.channel);
    if (!backendHandlers.has(call.channel)) {
      missingInBackend.push(call);
    }
  }
  missingInBackend.sort(bySite);

  const unusedInFrontend: IpcCallSite[] = [];
  let matchedCount = 0;
  for (const [channel, site] of backendHandlers.entries()) {
    if (calledSet.has(channel)) {
      matchedCount += 1;
    } else {
      unusedInFrontend.push(site);
    }
  }
  unusedInFrontend.sort(bySite);

  if (missingInBackend.length === 0 && unusedInFrontend.length === 0) {
    return {
      matchedCount,
      missingInBackend,
      unusedInFrontend,
      compactText: `OK: ${matchedCount} IPC channels aligned`,
    };
  }

  const lines = [`# IPC Bridge Check (${matchedCount} aligned)`];
  for (const miss of missingInBackend) {
    lines.push(`MISSING_BACKEND [${miss.kind}] '${miss.channel}' <- ${miss.file}:${miss.line}`);
  }
  for (const unused of unusedInFrontend) {
    lines.push(`UNUSED_BACKEND  [${unused.kind}] '${unused.channel}' @ ${unused.file}:${unused.line}`);
  }

  return {
    matchedCount,
    missingInBackend,
    unusedInFrontend,
    compactText: lines.join('\n'),
  };
}
