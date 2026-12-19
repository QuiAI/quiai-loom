import type { MarketplacePlugin } from '@/bridge/plugins';

export const graphEngines = [
  {
    id: 'codegraph',
    name: 'CodeGraph CLI',
    useCase: '追踪调用与改动影响',
    description: '在桌面或命令行搜索符号，查看上游调用方、下游被调用方和两层影响范围。',
    update: '源码变化后需先增量同步才能继续查询。',
    requires: 'Git 工作区 · CodeGraph CLI 1.6.7',
  },
  {
    id: 'graphify',
    name: 'Graphify',
    useCase: '理解架构与模块关系',
    description: '在桌面建图并查看关键节点，也可通过命令行查询相邻节点和最短路径。',
    update: '查询读取上次建图结果，源码变化后需重新建图。',
    requires: 'Python 3.11.5–3.14 · Graphify 0.9.129 · Leiden',
  },
] as const;

export function isGraphEngine(id: string) {
  return graphEngines.some(engine => engine.id === id);
}

export function graphSelection(plugins: MarketplacePlugin[]) {
  const engines = plugins.filter(p => isGraphEngine(p.id));
  const enabled = engines.filter(p => p.enabled);
  const active = enabled.length === 1 ? enabled[0] : undefined;
  return { engines, enabled, active, conflict: enabled.length > 1 };
}

type MarketEntry = Pick<MarketplacePlugin, 'id' | 'name' | 'description' | 'category' | 'enabled' | 'circuitOpen' | 'doctorStatus'> & {
  engineName?: string;
  conflict?: boolean;
};

// Keep the real IDs in the runtime, activity records and existing detail links.
export function marketEntries(plugins: MarketplacePlugin[]) {
  const { engines, active, conflict } = graphSelection(plugins);
  return plugins.flatMap((p): MarketEntry[] => {
    if (!isGraphEngine(p.id)) return [p];
    if (p !== engines[0]) return [];
    return [{
      id: active?.id ?? p.id,
      name: '代码图谱',
      category: p.category,
      enabled: !!active,
      circuitOpen: active?.circuitOpen,
      engineName: active?.name,
      doctorStatus: active?.doctorStatus,
      conflict,
      description: '用 CodeGraph CLI 追踪调用和改动影响，或用 Graphify 探索模块聚类和最短路径。',
    }];
  });
}
