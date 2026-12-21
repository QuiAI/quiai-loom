import type { LoomPluginManifest } from '@quiai/loom-protocol';

/** Only the manifest fields the gate needs, so tests and callers can pass list items directly. */
export interface GateCandidate {
  manifest: Pick<LoomPluginManifest, 'id' | 'name' | 'injection'>;
}

export type GatePhase = 'session_start' | 'user_prompt';

export interface GateOptions {
  callerKey: string;
  prompt?: string;
  cli: string;
}

export interface GateResult {
  enabled: boolean;
  activePlugins: string[];
  note?: string;
  compactText: string;
}

/** Declared triggers make a plugin an on-demand data source; everything else is a base gate. */
export function isKeywordPlugin(manifest: GateCandidate['manifest']): boolean {
  return (manifest.injection?.triggers?.length ?? 0) > 0;
}

/** Builds the injected rule from manifest metadata; `{cli}` resolves to the real command. */
export function gateDirective(manifest: GateCandidate['manifest'], cli: string): string {
  const summary = manifest.injection?.summary ??
    `${manifest.name || manifest.id} 插件门禁已开启；相关任务必须优先调用 \`${cli} plugin run ${manifest.id}\` 获取准确结果。`;
  return summary.replaceAll('{cli}', cli);
}

function matchesPrompt(manifest: GateCandidate['manifest'], prompt: string): boolean {
  const text = prompt.toLowerCase();
  return (manifest.injection?.triggers ?? []).some((trigger) => text.includes(trigger.toLowerCase()));
}

/**
 * Pure gate builder: no plugin process is started and no doctor/status probe runs here.
 * Output shape (headings, bullets, note prefixes) stays compatible with the hook callers
 * and desktop gate audit parsing.
 */
export function buildPluginGate(
  phase: GatePhase, candidates: readonly GateCandidate[], options: GateOptions,
): GateResult {
  if (phase === 'user_prompt') {
    const prompt = options.prompt?.trim() ?? '';
    if (!prompt) return { enabled: false, activePlugins: [], compactText: '' };
    const matched = candidates.filter((item) => matchesPrompt(item.manifest, prompt));
    if (!matched.length) return { enabled: false, activePlugins: [], compactText: '' };
    const ids = matched.map((item) => item.manifest.id);
    const lines = [
      `- [Loom 数据源门禁命中 · ${ids.join(', ')}] 本轮提问命中已开启数据源，禁止凭旧记忆猜测：`,
      ...matched.map((item) => `  · [${item.manifest.id}] ${gateDirective(item.manifest, options.cli)}`),
    ];
    return { enabled: true, activePlugins: ids, note: `keyword: ${ids.join(', ')}`, compactText: lines.join('\n') };
  }

  const base = candidates.filter((item) => !isKeywordPlugin(item.manifest));
  const data = candidates.filter((item) => isKeywordPlugin(item.manifest));
  // Antigravity/Gemini lack a UserPromptSubmit hook, so they still get a one-line data fallback.
  const noPromptHookCaller = options.callerKey === 'antigravity' || options.callerKey === 'gemini';
  if (!base.length && !(noPromptHookCaller && data.length)) {
    return { enabled: false, activePlugins: [], compactText: '' };
  }
  const ids = base.map((item) => item.manifest.id);
  const lines = [
    `- [Loom 工程底座门禁 · 已开启 ${ids.length} 项] 以下插件为本次会话的强制工程与验收入口：`,
    ...base.map((item) => `  · [${item.manifest.id}] ${gateDirective(item.manifest, options.cli)}`),
  ];
  if (noPromptHookCaller && data.length) {
    lines.push(`  · [按需数据源] 已开启 ${data.map((item) => item.manifest.id).join(' / ')}；仅当用户明确问及对应设计稿、飞书、库表、文档或报错时再调用对应工具。`);
  }
  return {
    enabled: true, activePlugins: ids,
    note: `session: ${ids.length} gates (${ids.join(', ')})`,
    compactText: lines.join('\n'),
  };
}
