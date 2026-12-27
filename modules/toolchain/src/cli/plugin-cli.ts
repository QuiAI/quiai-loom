import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { PluginError } from '@quiai/loom-protocol';
import type { PluginCommandName, PluginCommandResult } from '@quiai/loom-protocol';
import { IpcClient } from '../ipc/client.js';
import { pluginFailure } from '../plugins/market.js';
import { globalServiceRoot, ShadowWorkspace } from '../workspace/shadow-workspace.js';

const aliases = new Map<string, PluginCommandName>([
  ['sentry_list_issues', 'plugin_sentry'], ['sentry_get_crash_packet', 'plugin_sentry'],
  ['sentry_release_regressions', 'plugin_sentry'],
  ['schema', 'plugin_schema'],
  ['list', 'plugin_list'], ['doctor', 'plugin_doctor'],
  ['enable', 'plugin_enable'], ['disable', 'plugin_disable'],
  ['config get', 'plugin_config_get'], ['config set', 'plugin_config_set'],
  ['cache clear', 'plugin_cache_clear'], ['status', 'plugin_status'],
  ['logs', 'plugin_logs'], ['restart', 'plugin_restart'], ['recover', 'plugin_recover'],
]);

export function parsePluginArgs(argv: string[]) {
  const args = [...argv];
  let action = args.shift();
  if (action && ['codegraph', 'graphify', 'context7', 'flutter-dart', 'web-electron-verify', 'quiteer-pilot'].includes(action)) {
    const global = args.indexOf('--global');
    if (global >= 0) {
      if (action === 'codegraph' || action === 'graphify' || action === 'context7' || args.some(arg => /^--project(?:=|$)/.test(arg)) || global !== args.lastIndexOf('--global')) {
        throw new PluginError('INVALID_PLUGIN_REQUEST', 'Code graph and dependency scans require a workspace. Do not combine --global with --project.');
      }
      args.splice(global, 1);
    }
    const project = args.indexOf('--project');
    const projectRoot = global >= 0 ? globalServiceRoot() : project < 0 ? process.cwd() : args.splice(project, 2)[1];
    if (!projectRoot || projectRoot.startsWith('--') || args.includes('--project')) {
      throw new PluginError('INVALID_PLUGIN_REQUEST', 'Invalid --project.');
    }
    const fromStdin = action === 'flutter-dart' && ['session-status', 'runtime-errors'].includes(args[0]) && args.includes('--stdin');
    return { projectRoot, fromStdin, params: { command: 'plugin_cli' as const, id: action,
      args: args.filter(arg => arg !== '--json'), value: undefined as string | undefined } };
  }
  if (action === 'sentry-observability') {
    const task = args.shift();
    action = task && ['list_issues', 'get_crash_packet', 'release_regressions'].includes(task) ? 'sentry_' + task : undefined;
  }
  if (action === 'dbhub' && args[0] === 'schema') {
    action = args.shift();
    args.unshift('dbhub');
  }
  const command = aliases.get(action === 'config' || action === 'cache' ? action + ' ' + args.shift() : action ?? '');
  const invalid = () => new PluginError('INVALID_PLUGIN_REQUEST',
    'Usage: loom plugin sentry_list_issues|sentry_get_crash_packet|sentry_release_regressions [filters] --json, or loom plugin list|schema|doctor|enable|disable|config get|config set|cache clear|status|logs|restart|recover [id] [--project dir | --global] [--disable-missing (doctor only)] --json');
  if (!command) throw invalid();
  const id = command === 'plugin_sentry' ? 'sentry-observability' : command === 'plugin_list' || command === 'plugin_status' ? undefined : args.shift();
  if (id?.startsWith('-') || (id === undefined && command !== 'plugin_list' && command !== 'plugin_status')) throw invalid();

  const flags = new Map<string, string>();
  const allowed = new Set(['--project', '--json', '--global']);
  if (command === 'plugin_config_set') {
    allowed.add('--key');
    allowed.add('--value');
    allowed.add('--stdin');
  }
  const sentryFlags = action === 'sentry_get_crash_packet' ? ['issue-id'] : action === 'sentry_release_regressions'
    ? ['release', 'environment'] : ['status', 'environment', 'release', 'sort'];
  if (command === 'plugin_sentry') for (const flag of sentryFlags) allowed.add('--' + flag);
  if (command === 'plugin_schema') {
    allowed.add('--object-type');
    allowed.add('--pattern');
  }
  if (command === 'plugin_enable') allowed.add('--switch');
  if (command === 'plugin_doctor') allowed.add('--disable-missing');
  if (command === 'plugin_logs') allowed.add('--tail');
  while (args.length) {
    const flag = args.shift()!;
    if (!allowed.has(flag) || flags.has(flag)) throw invalid();
    const standalone = ['--json', '--stdin', '--switch', '--global', '--disable-missing'].includes(flag);
    const value = standalone ? '' : args.shift();
    if (value === undefined || (!standalone && flag !== '--value' && (!value || value.startsWith('--')))) throw invalid();
    flags.set(flag, value);
  }
  if (flags.has('--project') && flags.has('--global')) throw invalid();
  const key = flags.get('--key');
  const value = flags.get('--value');
  const fromStdin = flags.has('--stdin');
  const secret = (id === 'dbhub' && key === 'dsn') || (id === 'sentry-observability' && key === 'authToken');
  if (command === 'plugin_config_set' && (!key || fromStdin === (value !== undefined) || (secret && !fromStdin))) throw invalid();
  const tail = flags.get('--tail');
  if (tail !== undefined && !/^\d+$/.test(tail)) throw invalid();
  return {
    projectRoot: flags.has('--global') ? globalServiceRoot() : flags.get('--project') ?? process.cwd(),
    fromStdin,
    params: { command, id, ...(flags.has('--disable-missing') && { disableMissing: true }), ...(flags.has('--switch') && { switchConflicts: true }), ...(command === 'plugin_sentry' && { action, input: Object.fromEntries(
      sentryFlags.filter(flag => flags.has('--' + flag)).map(flag => [flag === 'issue-id' ? 'issueId' : flag, flags.get('--' + flag)])) }), key, value, textValue: fromStdin || value !== undefined, tail: tail === undefined ? undefined : Number(tail),
      objectType: flags.get('--object-type'), pattern: flags.get('--pattern') },
  };
}

export async function connectPluginDaemon(workspace: ShadowWorkspace): Promise<IpcClient> {
  const client = new IpcClient(workspace.paths.socketPath, { timeoutMs: 1_000 });
  if (await client.isDaemonRunning()) return client;
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../dist/cli/daemon-cli.js', import.meta.url)), 'start', '--project', workspace.paths.projectRoot], {
    detached: true, stdio: 'ignore', windowsHide: true,
  });
  let failed = false;
  child.on('error', () => { failed = true; });
  child.unref();
  const deadline = Date.now() + 15_000;
  while (!failed && Date.now() < deadline) {
    await delay(100);
    if (await client.isDaemonRunning()) return client;
  }
  throw new PluginError('PLUGIN_RUNTIME_UNAVAILABLE', 'Could not connect to the workspace daemon.');
}

// Only repeat graph reads and cache builds. Never replay configuration changes.
export async function reconnectGraph<T extends { ok: boolean; code?: string }>(invoke: () => Promise<T>): Promise<T> {
  try {
    const reply = await invoke();
    if (reply.ok || reply.code !== 'PLUGIN_TIMEOUT') return reply;
  } catch (error) {
    if (!(error instanceof Error) || !/IPC connection closed|IPC request .*timed out|ECONNRESET|EPIPE|ECONNREFUSED|Could not connect to the workspace daemon/.test(error.message)) throw error;
  }
  await delay(350);
  return invoke();
}

export async function runPluginCommand(argv: string[]): Promise<PluginCommandResult<PluginCommandName>> {
  try {
    const { projectRoot, params, fromStdin } = parsePluginArgs(argv);
    if (!fs.statSync(projectRoot, { throwIfNoEntry: false })?.isDirectory()) {
      throw new PluginError('INVALID_PLUGIN_REQUEST', 'Project directory does not exist.');
    }
    if (fromStdin) {
      let input = '';
      process.stdin.setEncoding('utf8');
      for await (const chunk of process.stdin) {
        input += chunk;
        if (input.length > 16_386) throw new PluginError('PLUGIN_CONFIG_INVALID', 'Secret exceeds the input limit.');
      }
      params.value = input.replace(/\r?\n$/, '');
    }
    const workspace = new ShadowWorkspace(projectRoot);
    const graph = params.command === 'plugin_cli' && params.id === 'graphify' &&
      ['build', 'query', 'god-nodes'].includes(params.args?.[0] ?? '');
    const invoke = async () => {
      const client = await connectPluginDaemon(workspace);
      return client.call<PluginCommandResult<PluginCommandName>>('plugin_command', params,
        graph && params.args?.[0] === 'build' ? 435_000 : 310_000);
    };
    return graph ? await reconnectGraph(invoke) : await invoke();
  } catch (error) {
    return pluginFailure(error);
  }
}

export async function pluginCli(argv: string[]): Promise<number> {
  const result = await runPluginCommand(argv);
  console.log(JSON.stringify(result));
  return result.ok ? 0 : 1;
}
