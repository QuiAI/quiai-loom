import fs from 'node:fs';
import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { ShadowWorkspace } from '../workspace/shadow-workspace.js';
import { connectPluginDaemon, runPluginCommand } from './plugin-cli.js';

const actions = new Map([
  ['codegraph', ['build', 'sync', 'status', 'query', 'callers', 'callees', 'impact']],
  ['graphify', ['build', 'status', 'god-nodes']],
  ['flutter-dart', ['devices']], ['web-electron-verify', ['attach-check']], ['context7', ['scan']],
]);

export async function runWorkspace(group: DirectoryWorkspace, [id, action, ...args]: string[]) {
  const snapshot = id === 'git-safety' && action === 'snapshot';
  const management = action === 'doctor' || (action === 'enable' && (id === 'git-safety' || actions.has(id)));
  const symbol = id === 'codegraph' && ['query', 'callers', 'callees', 'impact'].includes(action);
  if (snapshot || action === 'enable') {
    if (args.pop() !== '--yes') throw new Error('批量启用插件或创建快照需要 --yes。');
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id ?? '') || (!management && !snapshot && !actions.get(id)?.includes(action))
      || args.length !== (symbol || snapshot ? 1 : 0) || args.some(arg => !arg.trim() || arg.startsWith('-'))) {
    throw new Error('无效的批量操作，请使用 workspaces run <名称> <插件> <动作> [参数]。');
  }
  const items = [];
  const seen = new Set<string>();
  for (const folder of group.folders) {
    try {
      const root = fs.realpathSync(folder);
      if (!fs.statSync(root).isDirectory() || seen.has(root)) throw new Error('目录无效或重复。');
      seen.add(root);
      if (snapshot) {
        const client = await connectPluginDaemon(new ShadowWorkspace(root));
        const result = await client.call('create_snapshot', { label: args[0], caller: 'cli' }, 31_000);
        items.push({ folder, ok: true, result });
      } else {
        const argv = management ? [action, id] : [id, action, ...args];
        const reply = await runPluginCommand([...argv, '--project', root, '--json']);
        if (action === 'doctor' && reply.ok && reply.result && typeof reply.result === 'object' &&
            'status' in reply.result && reply.result.status === 'fail') {
          items.push({ folder, result: reply.result, ok: false, incomplete: true, code: 'WORKSPACE_DOCTOR_FAILED' });
        } else items.push({ folder, ...reply });
      }
    } catch (err) {
      items.push({ folder, ok: false, incomplete: true, code: 'WORKSPACE_OPERATION_FAILED', message: String(err) });
    }
  }
  return { items, incomplete: items.some(item => !item.ok) };
}
