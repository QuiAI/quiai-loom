import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** 128-bit lowercase hex id required by the daemon's todo creation receipt. */
export function newTodoCreationKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

/** Deterministic 128-bit hex key for idempotent imports of an external entity. */
export async function stableTodoCreationKey(seed: string): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
    return Array.from(new Uint8Array(digest).subarray(0, 16), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
  }
  // WebView fallbacks without SubtleCrypto: four mixed 32-bit FNV-1a lanes.
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (c << 3), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (c + 0x9e), 0x27d4eb2d) >>> 0;
  }
  return [h1, h2, h3, h4].map((n) => n.toString(16).padStart(8, '0')).join('');
}
