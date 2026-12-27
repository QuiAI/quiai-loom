import type { GraphLocation, WorkspaceGraph, WorkspaceRelation } from '@quiai/loom-protocol';

export type Star = {
  id: string;
  label: string;
  repo: number;
  degree: number;
  cross: number;
  x: number;
  y: number;
};
export const fileId = ({ repo, file }: Pick<GraphLocation, 'repo' | 'file'>) => repo + ':' + file;
export const filename = (file: string) => file.split(/[\\/]/).pop() || file;
export const crosses = (edge: WorkspaceRelation) => edge.from.repo !== edge.to.repo;

export function starMap(graph: WorkspaceGraph, filter: string, kind: string, crossOnly: boolean) {
  const needle = filter.trim().toLowerCase();
  const matches = (s?: string) => s?.toLowerCase().includes(needle);
  const stars = new Map<string, Star>();
  function add(point: Pick<GraphLocation, 'repo' | 'file'>) {
    const id = fileId(point);
    if (!stars.has(id))
      stars.set(id, { id, label: filename(point.file), repo: point.repo, degree: 0, cross: 0, x: 0, y: 0 });
    return stars.get(id)!;
  }
  const relations = graph.relations.filter((edge) => {
    const { from, to } = edge;
    if ((kind && kind !== edge.kind) || (crossOnly && !crosses(edge))) return false;
    if (needle && ![from.file, to.file, from.symbol, to.symbol, edge.specifier].some(matches)) return false;
    for (const star of [add(from), add(to)]) {
      star.degree++;
      if (crosses(edge)) star.cross++;
    }
    return true;
  });
  if (!kind && !crossOnly) {
    for (const file of graph.files ?? []) if (!needle || matches(file.file)) add(file);
  }
  // Keep the layout bounded, but search the entire graph before ranking.
  const nodes = [...stars.values()].sort((a, b) => b.cross - a.cross || b.degree - a.degree).slice(0, 260);
  const shown = new Set(nodes.map((n) => n.id));
  const pairs = new Map<string, { a: Star; b: Star; count: number }>();
  for (const edge of relations) {
    const a = add(edge.from),
      b = add(edge.to);
    if (a === b || !shown.has(a.id) || !shown.has(b.id)) continue;
    const key = JSON.stringify([a.id, b.id].sort());
    const link = pairs.get(key);
    if (link) link.count++;
    else pairs.set(key, { a, b, count: 1 });
  }
  const links = [...pairs.values()].sort(
    (a, b) => Number(b.a.repo !== b.b.repo) - Number(a.a.repo !== a.b.repo) || b.count - a.count,
  );
  // Place hubs first. Springs bring related files together and repulsion separates dense clusters.
  const centers = new Map([...new Set(nodes.map((n) => n.repo))].map((id, i) => [id, i]));
  const initial = nodes.map((n, i) => {
    const angle = (centers.get(n.repo)! * 2 * Math.PI) / centers.size;
    const r = Math.sqrt((i + 0.5) / nodes.length) * (centers.size > 1 ? 162 : 185);
    n.x = (centers.size > 1 ? Math.cos(angle) * 150 : 0) + 1.6 * r * Math.cos(i * 2.4);
    n.y = (centers.size > 1 ? Math.sin(angle) * 105 : 0) + r * Math.sin(i * 2.4);
    return { x: n.x, y: n.y };
  });
  for (let step = 0; step < 65; step++) {
    const cooling = 1 - step / 70;
    for (const { a, b } of links) {
      const dx = (b.x - a.x) * 0.009 * cooling,
        dy = (b.y - a.y) * 0.009 * cooling;
      a.x += dx;
      b.x -= dx;
      a.y += dy;
      b.y -= dy;
    }
    nodes.forEach((n, i) => {
      for (let j = 0; j < i; j++) {
        const other = nodes[j],
          x = n.x - other.x,
          y = n.y - other.y;
        const d = Math.max(1, x * x + y * y);
        if (d > 12000) continue;
        const force = Math.min(0.35, (nodes.length < 30 ? 84 : 34) / d) * cooling;
        n.x += x * force;
        n.y += y * force;
        other.x -= x * force;
        other.y -= y * force;
      }
      n.x += (initial[i].x - n.x) * 0.014;
      n.y += (initial[i].y - n.y) * 0.014;
    });
  }
  const width = Math.max(110, ...nodes.map((n) => Math.abs(n.x)));
  const height = Math.max(75, ...nodes.map((n) => Math.abs(n.y)));
  nodes.forEach((n) => {
    n.x *= 340 / width;
    n.y *= 186 / height;
  });
  return { nodes, links, relations, total: stars.size };
}
