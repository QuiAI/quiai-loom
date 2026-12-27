/** Desktop and CLI link library. Project Agents receive only the authorized source. */
export interface LibraryLink {
  kind: 'feishu-table' | 'lanhu' | 'api-doc' | 'scenario' | 'mastergo' | 'custom';
  pluginId: string;
  alias: string;
  label: string;
  url: string;
  releaseVersion: string;
  purpose?: string;
}

export interface LibrarySourceOptions {
  source: LibraryLink;
  /** Desktop visibility only. Explicit associations also control ordering. */
  global: boolean;
  projects: string[];
  groups: string[];
  /** Read-only, separate from visibility. A group approval covers the listed roots only. */
  agentProjects: string[];
  agentGroups: { id: string; projects: string[] }[];
}

export interface LibrarySource extends LibrarySourceOptions {
  id: string;
  revision: number;
}

export type GlobalSourcesRequest =
  | { action: 'list'; projectRoot?: string; all?: boolean }
  | { action: 'save'; entry: LibrarySourceOptions | LibrarySource }
  | { action: 'remove'; id: string; revision: number; confirmed: true };

export interface GlobalSourcesResult {
  entries: LibrarySource[];
}

/** Human preview in the global service's own document session and snapshot cache. */
export interface LibraryInspection {
  action: 'inspect';
  id: string;
  revision: number;
  schedule?: LanhuScheduleInput;
  op: 'schedule' | 'status' | 'start' | 'finish' | 'forget' | 'read' | 'get' | 'sync' | 'select' | 'enqueue' | 'enqueue-refresh' | 'retry-failed' | 'confirm-blank' | 'cancel' | 'page';
  pageUrl?: string;
  selectedUrls?: string[];
  confirmed?: boolean;
}

export const LANHU_MIN_MINUTES = 10;
export interface LanhuScheduleInput {
  enabled: boolean;
  minutes: number;
}
export interface LanhuSchedule extends LanhuScheduleInput {
  lastAttemptAt?: number;
  lastSyncAt?: number;
  nextRunAt?: number;
  message?: string;
  running?: boolean;
  paused?: boolean;
}
