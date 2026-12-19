import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  BookOpen,
  Bug,
  CodeXml,
  Compass,
  Database,
  GitBranch,
  Globe,
  Layers,
  MonitorCheck,
  Network,
  Package,
  Plug,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Table2,
  Terminal,
  Wrench,
} from 'lucide-react';
import { cn } from '@/lib/utils';

const PLUGIN_ICON_MAP: Record<string, LucideIcon> = {
  'quiteer-pilot': Compass,
  'quiteer-plugin-feishu-tables': Table2,
  'feishu-tables': Table2,
  'lanhu-design': Layers,
  'ai-harness': Plug,
  context7: BookOpen,
  'sentry-observability': Bug,
  codegraph: Network,
  graphify: GitBranch,
  'frontend-diagnostics': CodeXml,
  'frontend-lint': CodeXml,
  'frontend-typecheck': ShieldCheck,
  'flutter-dart': Smartphone,
  dbhub: Database,
  'web-electron-verify': MonitorCheck,
  'port-radar': Network,
  'git-safety': ShieldCheck,
};

const LUCIDE_NAME_MAP: Record<string, LucideIcon> = {
  activity: Activity,
  'book-open': BookOpen,
  bug: Bug,
  'code-xml': CodeXml,
  compass: Compass,
  database: Database,
  'git-branch': GitBranch,
  globe: Globe,
  layers: Layers,
  'monitor-check': MonitorCheck,
  network: Network,
  package: Package,
  plug: Plug,
  'shield-check': ShieldCheck,
  smartphone: Smartphone,
  sparkles: Sparkles,
  'table-2': Table2,
  terminal: Terminal,
  wrench: Wrench,
};

export function resolvePluginIcon(pluginId: string, iconHint?: string): LucideIcon {
  if (iconHint) {
    const clean = iconHint.replace(/^lucide:/, '').trim().toLowerCase();
    if (LUCIDE_NAME_MAP[clean]) return LUCIDE_NAME_MAP[clean];
  }
  if (PLUGIN_ICON_MAP[pluginId]) return PLUGIN_ICON_MAP[pluginId];
  if (pluginId.startsWith('feishu')) return Table2;
  if (pluginId.includes('sentry')) return Bug;
  if (pluginId.includes('db')) return Database;
  if (pluginId.includes('lanhu')) return Layers;
  if (pluginId.includes('port')) return Network;
  if (pluginId.includes('git')) return ShieldCheck;
  return Package;
}

export function PluginIcon({
  pluginId,
  iconHint,
  framed = true,
  className,
}: {
  pluginId: string;
  iconHint?: string;
  framed?: boolean;
  className?: string;
}) {
  const Icon = resolvePluginIcon(pluginId, iconHint);
  if (!framed) {
    return <Icon className={cn('h-4 w-4 shrink-0 text-[var(--fg-muted)]', className)} />;
  }
  return (
    <span
      className={cn(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--fg)]',
        className,
      )}
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}
