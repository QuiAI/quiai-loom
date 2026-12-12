import fs from 'node:fs';
import path from 'node:path';
import { currentHistoryCaller } from '../../runtime/operation-history.mjs';
import { manageGlobalSources, resolveLibraryInspection } from '../tools/global-sources.js';
import { globalServiceRoot, ShadowWorkspace } from '../workspace/shadow-workspace.js';

function parseRequest(args: string[]) {
  const [action = 'list', ...options] = args;
  if (action === 'list') {
    if (!options.length) return { action };
    if (options.length === 1 && options[0] === '--all') return { action, all: true };
    if (options.length === 2 && options[0] === '--project' && options[1] && !options[1].startsWith('--')) {
      return { action, projectRoot: path.resolve(options[1]) };
    }
  }
  if ((action === 'save' || action === 'inspect') && options.length === 1 && options[0] === '--stdin') {
    try {
      const entry = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
      return action === 'save' ? { action, entry } : { ...entry, action };
    }
    catch { throw new Error('请通过标准输入提供一个资料库链接的 JSON 对象。'); }
  }
  if (action === 'remove' && options.length === 4 && options[1] === '--revision' &&
      /^[1-9]\d*$/.test(options[2]) && options[3] === '--yes') {
    return { action, id: options[0], revision: Number(options[2]), confirmed: true };
  }
  throw new Error('global-sources list [--project <path>|--all] | save --stdin | inspect --stdin | remove <id> --revision <n> --yes');
}

/** Explicit human management only. Project and Agent lookups go through list_sources / pull_source. */
export async function globalSourcesCli(args: string[]): Promise<number> {
  try {
    if (currentHistoryCaller() !== 'cli' || process.env.SHADOW_AGENT || process.env.SHADOW_CALLER ||
        args.some(arg => /^--(?:agent|loom-managed)(=|$)/.test(arg))) {
      throw new Error('Agent 请使用工作区的 list_sources 或 pull_source。');
    }
    const request = parseRequest(args.filter(arg => arg !== '--json'));
    const workspace = new ShadowWorkspace(globalServiceRoot());
    let result;
    if (request.action === 'inspect') {
      const { params } = resolveLibraryInspection(workspace, request);
      const { connectPluginDaemon } = await import('./plugin-cli.js');
      result = await (await connectPluginDaemon(workspace)).call('global_sources', params, 310_000);
    } else {
      result = manageGlobalSources(workspace, request);
    }
    console.log(JSON.stringify({ ok: true, result }));
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(JSON.stringify({ ok: false, code: 'GLOBAL_SOURCES_ERROR', message, incomplete: true }));
    return 1;
  }
}
