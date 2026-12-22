// Edit only Loom's entries. Keep user-owned keys, hooks, comments and TOML tables.
import { isDeepStrictEqual as same } from 'node:util';
import type { ParseError } from 'jsonc-parser';
import { toolchainRequire } from './dependencies.js';

const { applyEdits, modify, parse }: typeof import('jsonc-parser') = toolchainRequire('jsonc-parser');
const { parse: parseToml }: typeof import('smol-toml') = toolchainRequire('smol-toml');
const { isSeq, parseDocument }: typeof import('yaml') = toolchainRequire('yaml');

export type Format = 'json' | 'hooks' | 'agy-hooks' | 'toml' | 'dsh';

export const AGY_HOOK_NAME = 'quiteer-loom';
const HOOK_FORMATS = new Set<Format>(['hooks', 'agy-hooks']);
export type Fields = Record<string, unknown>;
export interface Edit { text: string; claims: Fields; conflicts: string[] }

function object(v: unknown): v is Fields { return !!v && typeof v === 'object' && !Array.isArray(v); }
function json(text: string): Fields {
  const errors: ParseError[] = [];
  const value = parse(text || '{}', errors, { allowTrailingComma: true });
  if (errors.length || !object(value)) throw new Error('JSON 配置无法解析。');
  return value;
}
function set(text: string, path: (string | number)[], value: unknown): string {
  return applyEdits(text || '{}', modify(text || '{}', path, value, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: text.includes('\r\n') ? '\r\n' : '\n' },
  }));
}
function loomServer(value: unknown): boolean {
  if (!object(value) || typeof value.command !== 'string') return false;
  return /(?:^|[\\/])shadow-mcp(?:\.cmd|\.exe)?$/i.test(value.command) ||
    (Array.isArray(value.args) && typeof value.args[0] === 'string' &&
      /(?:^|[\\/])mcp[\\/](?:server|managed|plugin-bridge)\.js$/i.test(value.args[0]));
}

function loomHook(hook: unknown): boolean {
  return object(hook) && typeof hook.command === 'string' &&
    /^(?:["']?(?:.*[\\/])?shadow-check(?:\.exe)?["']?)\s+(?:bootstrap|guard|--fresh|source-prompt)(?:\s|$)/i.test(hook.command.trim());
}

export function editConfig(format: Format, input: string, owned: Fields, desired: Fields, name = 'shadow-toolchain', strict = false): Edit {
  const suffix = name === 'shadow-toolchain' ? '' : ' [' + name + ']';
  const start = '# >>> QuiAI Loom managed MCP' + suffix;
  const end = '# <<< QuiAI Loom managed MCP' + suffix;
  let text = input;
  const claims = { ...owned };
  const conflicts: string[] = [];
  if (format === 'json') {
    const servers = json(text).mcpServers ?? {};
    if (!object(servers)) throw new Error('mcpServers 格式无效。');
    const current = servers[name];
    if (current !== undefined && !same(current, owned.mcp) && !(!strict && desired.mcp && loomServer(current))) conflicts.push(name);
    else if (!same(current, desired.mcp)) text = set(text, ['mcpServers', name], desired.mcp);
    if (!conflicts.length) { if (desired.mcp) claims.mcp = desired.mcp; else delete claims.mcp; }
  } else if (format === 'hooks') {
    const managedEvents = new Set([...Object.keys(owned), ...Object.keys(desired)]);
    const existingHooks = json(text).hooks ?? {};
    if (!object(existingHooks)) throw new Error('hooks 格式无效。');
    // Drop hooks Loom installed in events it no longer owns (e.g. retired PostToolUse checks).
    for (const event of Object.keys(existingHooks)) {
      if (managedEvents.has(event)) continue;
      const list = existingHooks[event];
      if (!Array.isArray(list)) continue;
      let changed = false;
      const kept = list.flatMap(row => {
        if (!object(row) || !Array.isArray(row.hooks) || !row.hooks.some(loomHook)) return [row];
        changed = true;
        const others = row.hooks.filter((hook: unknown) => !loomHook(hook));
        return others.length ? [{ ...row, hooks: others }] : [];
      });
      if (!changed) continue;
      text = kept.length ? set(text, ['hooks', event], kept) : set(text, ['hooks', event], undefined);
    }
    for (const event of managedEvents) {
      const hooks = json(text).hooks ?? {};
      if (!object(hooks)) throw new Error('hooks 格式无效。');
      const list = hooks[event] ?? [];
      if (!Array.isArray(list)) throw new Error(event + ' 格式无效。');
      const want = desired[event];
      let found = false;
      for (let i = list.length - 1; i >= 0; i--) {
        const row = list[i];
        const managed = same(row, owned[event]);
        if (!managed && (!Array.isArray(row?.hooks) || !row.hooks.some(loomHook))) continue;
        if ((!want || strict) && !managed) { conflicts.push(event); continue; }
        const others = managed ? [] : row.hooks.filter((hook: unknown) => !loomHook(hook));
        const replacement = others.length ? { ...row, hooks: others } : found ? undefined : want;
        if (!others.length) found = true;
        if (!same(row, replacement)) text = set(text, ['hooks', event, i], replacement);
      }
      if (!found && want) text = set(text, ['hooks', event, -1], want);
      if (want) claims[event] = want; else delete claims[event];
    }
  } else if (format === 'agy-hooks') {
    const root = json(text);
    // Older Loom builds wrote Claude-style hooks under a top-level "hooks" key,
    // which Antigravity rejects as an invalid named hook.
    if (object(root.hooks)) {
      const legacy = root.hooks;
      for (const event of Object.keys(legacy)) {
        const list = legacy[event];
        if (!Array.isArray(list)) continue;
        const kept: unknown[] = [];
        for (const row of list) {
          if (object(row) && Array.isArray(row.hooks)) {
            const others = row.hooks.filter((hook: unknown) => !loomHook(hook));
            if (others.length) kept.push({ ...row, hooks: others });
          } else if (!loomHook(row)) kept.push(row);
        }
        if (kept.length) legacy[event] = kept; else delete legacy[event];
      }
      if (!Object.keys(legacy).length) delete root.hooks;
    }
    const existing = root[AGY_HOOK_NAME];
    if (existing !== undefined && !object(existing)) throw new Error(AGY_HOOK_NAME + ' Hook 格式无效。');
    const entry = object(existing) ? existing : (Object.keys(desired).length ? {} : undefined);
    if (entry) {
      const managedEvents = new Set([...Object.keys(owned), ...Object.keys(desired)]);
      for (const event of Object.keys(entry)) {
        if (managedEvents.has(event)) continue;
        const list = entry[event];
        if (!Array.isArray(list)) continue;
        const kept = list.flatMap(row => {
          if (!object(row) || !Array.isArray(row.hooks)) return loomHook(row) ? [] : [row];
          if (!row.hooks.some((hook: unknown) => loomHook(hook))) return [row];
          const others = row.hooks.filter((hook: unknown) => !loomHook(hook));
          return others.length ? [{ ...row, hooks: others }] : [];
        });
        if (kept.length) entry[event] = kept; else delete entry[event];
      }
      for (const event of managedEvents) {
        const list = entry[event] ?? [];
        if (!Array.isArray(list)) throw new Error(event + ' 格式无效。');
        const want = desired[event];
        const grouped = event === 'PreToolUse' || event === 'PostToolUse';
        const nextList: unknown[] = [];
        let replaced = false;
        for (const row of list) {
          const managed = same(row, owned[event]);
          const ours = managed || (grouped
            ? object(row) && Array.isArray(row.hooks) && row.hooks.some((hook: unknown) => loomHook(hook))
            : loomHook(row));
          if (!ours) { nextList.push(row); continue; }
          if ((!want || strict) && !managed) { conflicts.push(event); nextList.push(row); continue; }
          if (grouped && !managed) {
            const others = (row as Fields).hooks as unknown[];
            const kept = others.filter((hook: unknown) => !loomHook(hook));
            if (kept.length) { nextList.push({ ...(row as Fields), hooks: kept }); continue; }
          }
          if (!replaced && want) { nextList.push(want); replaced = true; }
        }
        if (!replaced && want) nextList.push(want);
        if (nextList.length) entry[event] = nextList; else delete entry[event];
      }
      if (Object.keys(entry).length) root[AGY_HOOK_NAME] = entry; else delete root[AGY_HOOK_NAME];
    }
    for (const event of new Set([...Object.keys(owned), ...Object.keys(desired)])) {
      if (desired[event]) claims[event] = desired[event]; else delete claims[event];
    }
    if (!conflicts.length) {
      const next = JSON.stringify(root, null, 2);
      if (next !== text) text = next;
    }
  } else if (format === 'toml') {
    const servers = parseToml(text).mcp_servers;
    const block = owned.block;
    const mcp = desired.mcp as { command: string; args: string[] } | undefined;
    const header = '[mcp_servers.' + name + ']';
    const next = mcp ? [start, header, 'command = ' + JSON.stringify(mcp.command),
      'args = ' + JSON.stringify(mcp.args), end, ''].join('\n') : '';
    const current = object(servers) ? servers[name] : undefined;
    const launch = object(current) ? { command: current.command, args: current.args } : undefined;
    if (typeof block === 'string' && text.includes(block) && same(launch, owned.mcp)) {
      if (same(desired.mcp, owned.mcp)) return { text, claims, conflicts };
      text = text.replace(block, () => next);
      parseToml(text);
      return { text, claims: mcp ? { block: next, mcp } : {}, conflicts };
    } else if (!strict && desired.mcp && loomServer(current) && object(current)) {
      // Keep nested tool permissions outside the managed launcher block.
      const lines = text.split(/(?<=\n)/);
      const first = lines.findIndex(line => line.trim() === header);
      if (first < 0) return { text, claims, conflicts: [name] };
      let last = first + 1;
      while (last < lines.length && !/^\s*\[/.test(lines[last]) && lines[last].trim() !== end) last++;
      const prefix = first > 0 && lines[first - 1].trim() === start ? first - 1 : first;
      const stop = lines[last]?.trim() === end ? last + 1 : last;
      const remaining = lines.slice(first + 1, last).filter(line => !/^\s*(command|args)\s*=/.test(line));
      lines.splice(prefix, stop - prefix, next, ...remaining);
      text = lines.join('');
      const parsed = parseToml(text).mcp_servers;
      if (!object(parsed) || !same(parsed[name], { ...current, ...mcp })) throw new Error('无法单独更新 Loom MCP 启动项。');
      return { text, claims: { block: next, mcp }, conflicts };
    } else if (current !== undefined || text.split(/\r?\n/).some(line => line === start || line === end)) {
      return { text, claims, conflicts: [name] };
    } else { delete claims.mcp; delete claims.block; }
    if (mcp) {
      text += (text && !text.endsWith('\n') ? '\n' : '') + next;
      parseToml(text);
      claims.block = next; claims.mcp = mcp;
    }
  } else {
    let doc = parseDocument(text);
    if (!doc.errors.length && !doc.contents) doc = parseDocument(text + '\n[]\n');
    if (doc.errors.length || (doc.contents && !isSeq(doc.contents))) throw new Error('Cordis patch 必须是有效的 YAML 列表。');
    const entries: unknown[] = doc.toJS() ?? [];
    const index = owned.mcp ? entries.findIndex(row => same(row, owned.mcp)) : -1;
    const providerId = name === 'shadow-toolchain' ? 'quiteer-loom' : name;
    const serverName = name === 'shadow-toolchain' ? 'loom' : name;
    const collision = entries.some((row, n) => n !== index && object(row) && Array.isArray(row.insert)
      && row.insert.some((p: Fields) => p?.id === providerId || (object(p?.config) && p.config.serverName === serverName)));
    if (!strict && collision && desired.mcp && index < 0) {
      for (const [i, row] of entries.entries()) {
        if (!object(row) || !Array.isArray(row.insert)) continue;
        const j = row.insert.findIndex(p => p?.id === providerId && loomServer(p.config));
        if (j < 0) continue;
        if (row.insert.length === 1) doc.delete(i);
        else doc.deleteIn([i, 'insert', j]);
        return editConfig(format, String(doc), {}, desired, name);
      }
    }
    if (collision) return { text, claims, conflicts: [serverName] };
    if (index >= 0 && same(owned.mcp, desired.mcp)) return { text, claims, conflicts };
    if (index >= 0) doc.delete(index);
    if (desired.mcp) {
      doc.add(desired.mcp); claims.mcp = desired.mcp;
    } else delete claims.mcp;
    if (index >= 0 || desired.mcp) text = String(doc);
  }
  return { text, claims, conflicts };
}

/** Reconcile all entries in memory before the host file is replaced once. */
export function editHostConfig(format: Format, original: string, owned: Fields, desired: Fields, pluginsOnly = false, strict = false): Edit {
  if (pluginsOnly && HOOK_FORMATS.has(format)) return { text: original, claims: {}, conflicts: [] };
  if (HOOK_FORMATS.has(format)) return editConfig(format, original, owned, desired, undefined, strict);
  const { plugins: before = {}, ...coreOwned } = owned;
  const { plugins: after = {}, ...coreDesired } = desired;
  if (!object(before) || !object(after)) throw new Error('Invalid plugin claims.');
  const edit: Edit = pluginsOnly ? { text: original, claims: {}, conflicts: [] } : editConfig(format, original, coreOwned, coreDesired, undefined, strict);
  const claims: Fields = Object.create(null);
  for (const id of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const previous = before[id];
    const next = after[id];
    const result = editConfig(format, edit.text, object(previous) ? previous : {}, object(next) ? next : {}, 'loom-' + id, strict);
    edit.text = result.text;
    edit.conflicts.push(...result.conflicts);
    if (Object.keys(result.claims).length) claims[id] = result.claims;
  }
  if (Object.keys(claims).length) edit.claims.plugins = claims;
  return edit;
}
