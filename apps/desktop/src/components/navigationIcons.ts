import { pluginIcon } from './plugins/pluginIcons';

// Small, offline glyphs drawn on the same 24px grid as the catalog icons.
const paths: Record<string, string> = {
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  todos: 'm3 6 2 2 3-4 M12 6h9 M3 15l2 2 3-4 M12 15h9',
  cockpit: 'M4 18a10 10 0 1 1 16 0H4Z M12 14l4-5 M12 14h.01',
  'plugins-hub': 'M3 4h7v7H3z M17 2l5 5-5 5-5-5z M3 15h7v6H3z M14 15h7v6h-7z',
  history: 'M3 4v6h6 M3 10a9 9 0 1 1 1.4 7 M12 7v5l3 2',
  workspaces: 'M3 8V5q0-1 1-1h5l3 3h8q1 0 1 1v2 M3 10h18v9q0 1-1 1H4q-1 0-1-1Z',
  settings: 'M9 4l1-2h4l1 2 3 2 2 .1 2 4-2 2v1l2 2-2 3-3 .2L15 20l-1 2h-4l-1-2-3-2-2-.1-2-4 2-2v-1L2 9l2-3 3-.2Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  sidebar: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2Z M9 3v18',
  pin: 'M11 3l10 10-3 .5-4 4-.5 3L3 10l3-.5 4-4z M8 16l-5 5',
  more: 'M5 12h.2 M12 12h.2 M19 12h.2',
  'sources-other': 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7 M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  next: 'M9 5l7 7-7 7',
};

const catalogIcons: Record<string, string> = {
  tools: 'package', library: 'layers', runtime: 'activity', 'sources-feishu': 'table-2', 'sources-lanhu': 'layers',
  'sources-api': 'book-open', 'feishu-cli': 'terminal',
  setup: 'sparkles', toolchain: 'code-xml', 'port-radar': 'network',
  'git-safety': 'shield-check', 'skills-hub': 'book-open',
};

export function navigationIcon(id: string) {
  if (!Object.hasOwn(paths, id)) return pluginIcon('lucide:' + (catalogIcons[id] ?? 'package'));
  return {
    width: 24, height: 24,
    body: `<path d="${paths[id]}" fill="none" stroke="currentColor" stroke-width="${id === 'more' ? 3 : 1.8}" stroke-linecap="round" stroke-linejoin="round"/>`,
  };
}
