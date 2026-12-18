import type { TelemetryEventItem } from '@/bridge/monitor';
import type { MarketplacePlugin } from '@/bridge/plugins';
import { toolDisplayName } from '@/lib/telemetryDisplay';

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
const FALLBACK_SESSION_WINDOW_MS = 30 * 60 * 1000;

/** Canonicalize plugin IDs across backend manifest aliases. */
export function normalizePluginId(id: string): string {
  const key = id.trim().toLowerCase();
  if (key === 'feishu-tables' || key === 'quiteer-plugin-feishu-tables') return 'quiteer-plugin-feishu-tables';
  if (key === 'sentry' || key === 'sentry-observability') return 'sentry-observability';
  return key;
}

const DATA_SOURCE_IDS = new Set([
  'lanhu-design',
  'quiteer-plugin-feishu-tables',
  'feishu-tables',
  'dbhub',
  'context7',
  'sentry-observability',
  'sentry',
]);

/** Core check/verify engineering gates that should fire during active coding sessions. */
const ACTIVE_CHECK_GATES = new Set([
  'graphify',
  'frontend-lint',
  'frontend-typecheck',
  'frontend-diagnostics',
  'flutter-dart',
  'quiteer-pilot',
  'web-electron-verify',
]);

export function isDataSourcePlugin(id: string): boolean {
  return DATA_SOURCE_IDS.has(normalizePluginId(id));
}

/** Map a telemetry event back to the canonical Loom plugin ID that delivered the work. */
export function inferTelemetryPluginId(ev: TelemetryEventItem): string | null {
  const tool = (ev.tool || '').toLowerCase();
  if (tool === 'plugin_gate') return null;
  if (tool === 'graphify_gate') return 'graphify';
  const detail = `${ev.note ?? ''} ${(ev.files ?? []).join(' ')}`.toLowerCase();
  if (tool.includes('sentry') || detail.includes('sentry')) return 'sentry-observability';
  if (tool.includes('dbhub') || tool.includes('schema') || detail.includes('dbhub')) return 'dbhub';
  if (tool.includes('feishu') || detail.includes('feishu')) return 'quiteer-plugin-feishu-tables';
  if (tool.includes('lanhu') || detail.includes('lanhu')) return 'lanhu-design';
  if (tool === 'pull_source' || tool === 'list_sources' || tool === 'report_back_source') {
    if (detail.includes('feishu')) return 'quiteer-plugin-feishu-tables';
    return 'lanhu-design';
  }
  if (tool === 'trigger_lint') return 'frontend-lint';
  if (tool === 'get_diagnostics' || tool === 'check_ipc_bridge') return 'frontend-typecheck';
  if (
    tool === 'create_snapshot' ||
    tool === 'list_file_locks' ||
    tool === 'release_file_locks' ||
    tool === 'scan_branch_overlaps'
  ) {
    return 'git-safety';
  }
  if (tool.includes('port')) return 'port-radar';
  if (tool.includes('context7')) return 'context7';
  if (
    tool.includes('graphify') ||
    tool === 'get_repo_map' ||
    tool === 'read_code_skeleton' ||
    tool === 'get_file_impact'
  ) {
    return 'graphify';
  }
  if (tool.includes('flutter') || tool.includes('dart')) return 'flutter-dart';
  if (tool.includes('qpilot') || tool.includes('pilot')) return 'quiteer-pilot';
  if (tool.includes('playwright') || tool.includes('verify')) return 'web-electron-verify';
  if (
    tool === 'get_project_context' ||
    tool === 'config_hot_reload' ||
    tool === 'list_todos' ||
    tool === 'add_todo' ||
    tool === 'update_todo' ||
    tool === 'update_todo_status' ||
    tool === 'delete_todo'
  ) {
    return 'ai-harness';
  }
  return null;
}

/** Extract matched plugin IDs from a `plugin_gate` keyword event note (`keyword: lanhu-design, feishu-tables`). */
export function extractKeywordGateHits(ev: TelemetryEventItem): string[] {
  if ((ev.tool || '').toLowerCase() !== 'plugin_gate') return [];
  const note = (ev.note || '').trim();
  if (!note.toLowerCase().startsWith('keyword:')) return [];
  return note
    .slice('keyword:'.length)
    .split(',')
    .map((s) => normalizePluginId(s))
    .filter(Boolean);
}

export function formatRelativeAge(iso?: string, nowMs = Date.now()): string {
  if (!iso) return '14 天内未触发';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diff = Math.max(0, nowMs - ts);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  const days = Math.floor(hrs / 24);
  return `${days} 天前`;
}

export type GateComplianceStatus = 'fulfilled' | 'bypassed' | 'standby';

export interface GateComplianceItem {
  plugin: MarketplacePlugin;
  canonicalId: string;
  tier: 'engineering' | 'datasource';
  status: GateComplianceStatus;
  sessionCalls: number;
  keywordHit: boolean;
  reason: string;
}

export interface GateComplianceReport {
  items: GateComplianceItem[];
  fulfilledCount: number;
  bypassedCount: number;
  standbyCount: number;
  sessionStartedAt?: string;
  hasSessionActivity: boolean;
}

export function computeGateCompliance(
  plugins: MarketplacePlugin[],
  events: TelemetryEventItem[],
  nowMs = Date.now(),
): GateComplianceReport {
  const enabled = plugins.filter((p) => p.enabled && p.status !== 'circuit_open');
  const hasSplitDiag = enabled.some(
    (p) => p.id === 'frontend-lint' || p.id === 'frontend-typecheck',
  );
  const activePlugins = enabled.filter(
    (p) => !(hasSplitDiag && p.id === 'frontend-diagnostics'),
  );

  const sorted = [...events].sort(
    (a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0),
  );
  const latestGateEv = sorted.find((ev) => {
    const t = (ev.tool || '').toLowerCase();
    if (t === 'graphify_gate') return true;
    if (t === 'plugin_gate') {
      const note = (ev.note || '').toLowerCase();
      return !note.startsWith('keyword:');
    }
    return false;
  });

  const gateTs = latestGateEv ? Date.parse(latestGateEv.timestamp) : NaN;
  const windowStartMs =
    !Number.isNaN(gateTs) && nowMs - gateTs <= 6 * 60 * 60 * 1000
      ? gateTs - 1000
      : nowMs - FALLBACK_SESSION_WINDOW_MS;

  const sessionEvents = sorted.filter((ev) => {
    const ts = Date.parse(ev.timestamp);
    return !Number.isNaN(ts) && ts >= windowStartMs;
  });

  const callsByPlugin = new Map<string, number>();
  const keywordHits = new Set<string>();
  let nonGateCalls = 0;

  for (const ev of sessionEvents) {
    const hits = extractKeywordGateHits(ev);
    for (const h of hits) keywordHits.add(h);
    const pid = inferTelemetryPluginId(ev);
    if (pid) {
      const norm = normalizePluginId(pid);
      callsByPlugin.set(norm, (callsByPlugin.get(norm) ?? 0) + 1);
      if ((ev.tool || '').toLowerCase() !== 'plugin_gate') {
        nonGateCalls += 1;
      }
    }
  }

  const hasSessionActivity = nonGateCalls > 0 || keywordHits.size > 0;

  const items: GateComplianceItem[] = activePlugins.map((plugin) => {
    const canonicalId = normalizePluginId(plugin.id);
    const isDs = isDataSourcePlugin(canonicalId);
    const sessionCalls = callsByPlugin.get(canonicalId) ?? 0;
    const keywordHit = keywordHits.has(canonicalId);

    let status: GateComplianceStatus = 'standby';
    let reason = isDs ? '按词待命（本轮未命中关键词）' : '等待会话活动';

    if (sessionCalls > 0) {
      status = 'fulfilled';
      reason = `本轮已履约 · 调用 ${sessionCalls} 次`;
    } else if (isDs) {
      if (keywordHit) {
        status = 'bypassed';
        reason = '关键词门禁已触发，但本轮 0 次工具调用（疑似绕行）';
      } else {
        status = 'standby';
        reason = '按词待命（未命中关键词，零噪音）';
      }
    } else if (hasSessionActivity && ACTIVE_CHECK_GATES.has(canonicalId)) {
      status = 'bypassed';
      reason = '常驻门禁已开启，本轮会话尚未过检（0 次调用）';
    } else if (hasSessionActivity) {
      status = 'standby';
      reason = '后台护航待命';
    }

    return {
      plugin,
      canonicalId,
      tier: isDs ? 'datasource' : 'engineering',
      status,
      sessionCalls,
      keywordHit,
      reason,
    };
  });

  const order: Record<GateComplianceStatus, number> = { bypassed: 0, fulfilled: 1, standby: 2 };
  items.sort((a, b) => order[a.status] - order[b.status] || b.sessionCalls - a.sessionCalls);

  return {
    items,
    fulfilledCount: items.filter((i) => i.status === 'fulfilled').length,
    bypassedCount: items.filter((i) => i.status === 'bypassed').length,
    standbyCount: items.filter((i) => i.status === 'standby').length,
    sessionStartedAt: latestGateEv?.timestamp,
    hasSessionActivity,
  };
}

export type PluginRoiTier = 'mvp' | 'active' | 'zombie';

export interface PluginRoiItem {
  plugin: MarketplacePlugin;
  calls14d: number;
  keywordHits14d: number;
  tokensSaved14d: number;
  pct: number;
  lastAt?: string;
  relativeAge: string;
  topActions: string[];
  tier: PluginRoiTier;
}

export function computePluginRoi(
  enabledPlugins: MarketplacePlugin[],
  events: TelemetryEventItem[],
  nowMs = Date.now(),
): PluginRoiItem[] {
  const cutoff = nowMs - FOURTEEN_DAYS_MS;
  type PluginRoiStats = {
    calls: number;
    kwHits: number;
    tokensSaved: number;
    lastAt?: string;
    actions: Map<string, number>;
  };
  const stats = new Map<string, PluginRoiStats>();

  for (const ev of events) {
    const ts = Date.parse(ev.timestamp);
    if (!Number.isNaN(ts) && ts < cutoff) continue;

    const kwHits = extractKeywordGateHits(ev);
    for (const hitId of kwHits) {
      const cur: PluginRoiStats = stats.get(hitId) ?? { calls: 0, kwHits: 0, tokensSaved: 0, actions: new Map() };
      cur.kwHits += 1;
      if (!cur.lastAt) cur.lastAt = ev.timestamp;
      stats.set(hitId, cur);
    }

    const pid = inferTelemetryPluginId(ev);
    if (!pid) continue;
    const norm = normalizePluginId(pid);
    const cur: PluginRoiStats = stats.get(norm) ?? { calls: 0, kwHits: 0, tokensSaved: 0, actions: new Map() };
    cur.calls += 1;
    cur.tokensSaved += Number(ev.estimatedTokensSaved ?? 0);
    if (!cur.lastAt) cur.lastAt = ev.timestamp;
    const label = toolDisplayName(ev.tool);
    cur.actions.set(label, (cur.actions.get(label) ?? 0) + 1);
    stats.set(norm, cur);
  }

  const maxCalls = Math.max(1, ...Array.from(stats.values()).map((v) => v.calls + v.kwHits));

  const rows: PluginRoiItem[] = enabledPlugins.map((plugin) => {
    const norm = normalizePluginId(plugin.id);
    const st = stats.get(norm);
    const calls14d = st?.calls ?? 0;
    const keywordHits14d = st?.kwHits ?? 0;
    const tokensSaved14d = Math.round(st?.tokensSaved ?? 0);
    const activity = calls14d + keywordHits14d;
    const topActions = st
      ? Array.from(st.actions.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 2)
          .map(([name, c]) => `${name} ×${c}`)
      : [];

    return {
      plugin,
      calls14d,
      keywordHits14d,
      tokensSaved14d,
      pct: Math.round((activity / maxCalls) * 100),
      lastAt: st?.lastAt,
      relativeAge: formatRelativeAge(st?.lastAt, nowMs),
      topActions,
      tier: activity === 0 ? 'zombie' : 'active',
    };
  });

  rows.sort(
    (a, b) =>
      b.calls14d * 10 +
      b.keywordHits14d * 3 +
      (b.tokensSaved14d > 0 ? 1 : 0) -
      (a.calls14d * 10 + a.keywordHits14d * 3 + (a.tokensSaved14d > 0 ? 1 : 0)),
  );

  let mvpCount = 0;
  for (const row of rows) {
    if (mvpCount < 2 && row.calls14d >= 3) {
      row.tier = 'mvp';
      mvpCount += 1;
    }
  }

  return rows;
}
