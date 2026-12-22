import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Build outputs, dependency trees and scratch directories never contain maintained source. */
const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'dist-electron', 'out', 'build', 'target', '.cache',
  'coverage', '.vite', '.next', '.nuxt', '.output', '.turbo', 'release', 'vendor', 'tmp',
]);

export function isIgnoredSourceDir(name: string): boolean {
  return name.startsWith('.') || IGNORED_DIRS.has(name) || /^dist[-_].+/.test(name);
}

function walkFallback(rootDir: string, exts: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isDirectory()) {
        if (!isIgnoredSourceDir(ent.name)) stack.push(path.join(dir, ent.name));
      } else if (ent.isFile() && exts.has(path.extname(ent.name).toLowerCase())) {
        out.push(path.join(dir, ent.name));
      }
    }
  }
  return out;
}

export interface SourceFileOptions {
  /** Unexpected Git errors: `throw` (default, impact analysis) or `walk` (scan tools fall back to a directory walk). */
  gitFailure?: 'throw' | 'walk';
}

/**
 * Enumerates maintained source files deterministically. Inside a Git repository this respects
 * `.gitignore` and skips hidden scratch/worktree directories, so ignored build output (public
 * bundles, temp worktrees, tool caches) is never parsed or scanned. Tracked files in ordinary
 * directories stay included even when the directory is named `build` or `target`.
 * Paths are absolute and sorted.
 */
export function listSourceFiles(rootDir: string, exts: ReadonlySet<string>, options: SourceFileOptions = {}): string[] {
  const absRoot = path.resolve(rootDir);
  const git = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'], {
    cwd: absRoot, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' },
    maxBuffer: 64 * 1024 * 1024, timeout: 10_000,
  });
  if (git.status === 0) {
    return [...new Set(git.stdout.split('\0'))]
      .filter((file) => {
        if (!file) return false;
        if (!exts.has(path.extname(file).toLowerCase())) return false;
        return !file.split(/[\\/]/).slice(0, -1).some(segment => segment.startsWith('.'));
      })
      .map(file => path.join(absRoot, file))
      .filter(file => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile())
      .sort();
  }
  const gitMissing = git.error && 'code' in git.error && git.error.code === 'ENOENT';
  const notRepo = Boolean(git.stderr?.includes('not a git repository'));
  if (gitMissing || notRepo || options.gitFailure === 'walk') return walkFallback(absRoot, exts).sort();
  throw new Error('Git 无法列出项目文件，影响分析未完成。', { cause: git.error });
}
