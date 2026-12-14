import { invoke } from '@tauri-apps/api/core';
import type { GlobalSourcesRequest, GlobalSourcesResult, LibraryInspection, LibrarySource } from '@shadow/protocol';
import { isTauriRuntime, type manageLanhuCatalog } from '../composables/useShadowBridge';

async function requestLibrary(request: GlobalSourcesRequest | LibraryInspection) {
  if (!isTauriRuntime()) throw new Error('请在桌面端管理本机资料库。');
  const reply = JSON.parse(await invoke<string>('global_sources', { requestJson: JSON.stringify(request) }));
  if (reply?.ok !== true || !reply.result) {
    throw new Error(reply?.error?.message ?? '未收到有效的资料库响应。');
  }
  return reply.result;
}

export async function globalSources(request: GlobalSourcesRequest): Promise<GlobalSourcesResult> {
  const result = await requestLibrary(request);
  if (!Array.isArray(result.entries)) throw new Error('资料库列表无效。');
  return result;
}

export async function inspectLibrarySource(
  entry: LibrarySource, op: LibraryInspection['op'], options?: Pick<LibraryInspection, 'selectedUrls' | 'pageUrl' | 'confirmed' | 'schedule'>,
): ReturnType<typeof manageLanhuCatalog> {
  const result = await requestLibrary({ action: 'inspect', id: entry.id, revision: entry.revision, op, ...options });
  if (typeof result.compactText !== 'string') throw new Error('未收到文档读取结果。');
  return result;
}
