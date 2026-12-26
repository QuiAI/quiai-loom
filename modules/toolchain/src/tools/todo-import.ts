import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { migrateTodoDocument, projectContext } from '../../runtime/operation-history.mjs';
import type { ShadowWorkspace } from '../workspace/shadow-workspace.js';
import type { TodoAttachment, TodoStoreFile } from './todos.js';

// Never follow arbitrary paths from a legacy record. The desktop preview uses the same pool layout.
function importAttachment(source: string, target: string, item: TodoAttachment): TodoAttachment {
  const ext = path.extname(item.path ?? '');
  if (!/^[a-f0-9]{64}$/i.test(item.sha256) || !/^\.(png|jpg|webp|gif|svg)$/.test(ext)) return item;
  const name = item.sha256.slice(0, 16) + ext;
  const pool = path.join(source, 'assets-pool');
  const file = path.join(pool, name);
  if (!fs.lstatSync(pool, { throwIfNoEntry: false })?.isDirectory() ||
      !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return item;
  const bytes = fs.readFileSync(file);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== item.sha256) return item;
  const dest = path.join(target, 'assets-pool');
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dest).isDirectory()) throw new Error('全局待办附件目录无效');
  const output = path.join(dest, name);
  const existing = fs.lstatSync(output, { throwIfNoEntry: false });
  if (!existing) fs.writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 });
  else if (!existing.isFile() || !fs.readFileSync(output).equals(bytes)) throw new Error('全局待办附件冲突');
  return { ...item, path: output };
}

const scanned = new Set<string>();

// Scan only Loom's own cache, including queues whose original repository was moved.
// The durable marker and rows are committed together. Deleting an imported task cannot resurrect it.
export function importLegacyTodos(global: ShadowWorkspace, read: (file: string) => TodoStoreFile) {
  const { rootDir, projectRoot, projectHash } = global.paths;
  const cache = path.dirname(rootDir);
  if (scanned.has(rootDir) || !fs.existsSync(cache)) return;
  const sources = fs.readdirSync(cache, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^[0-9a-f]{16}$/.test(entry.name) && entry.name !== projectHash)
    .map(entry => entry.name)
    .filter(hash => fs.lstatSync(path.join(cache, hash, 'todos.json'), { throwIfNoEntry: false })?.isFile())
    .sort();
  if (sources.length) {
    migrateTodoDocument(projectContext(projectRoot, cache), file => {
      const store = read(file);
      const pending = sources.filter(hash => !store.importedQueues?.includes(hash));
      if (!pending.length) return;
      const keys = new Set(store.creates?.map(r => r.key));
      for (const hash of pending) {
        const source = path.join(cache, hash);
        const legacy = read(path.join(source, 'todos.json'));
        const ids = new Map<string, string>();
        // Keep old IDs where possible, without reusing numbers retired by the global queue.
        const floor = store.nextSeq;
        store.nextSeq = Math.max(store.nextSeq, legacy.nextSeq);
        for (const todo of legacy.items) {
          const id = Number(todo.id.slice(2)) >= floor ? todo.id : 'T-' + String(store.nextSeq++).padStart(2, '0');
          ids.set(todo.id, id);
          const attachments = todo.attachments?.map(item => importAttachment(source, rootDir, item));
          store.items.push({ ...todo, id, attachments, legacyProjectHash: hash });
        }
        for (const receipt of legacy.creates ?? []) {
          if (keys.has(receipt.key)) continue;
          keys.add(receipt.key);
          const todoId = ids.get(receipt.todoId) ?? 'T-' + String(store.nextSeq++).padStart(2, '0');
          (store.creates ??= []).push({ ...receipt, todoId });
        }
        (store.importedQueues ??= []).push(hash);
      }
      if (!Number.isSafeInteger(store.nextSeq + 1)) throw new Error('待办编号超出范围');
      return store;
    });
  }
  scanned.add(rootDir);
}
