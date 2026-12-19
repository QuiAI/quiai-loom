import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const refusalMessages = {
  GIT_SNAPSHOT_UNTRACKED_ONLY: '只有未跟踪文件，未创建安全快照。请先单独备份这些文件。',
  GIT_SNAPSHOT_NOT_WORKTREE: '当前目录不是可用的 Git 工作树，未创建安全快照。',
  GIT_SNAPSHOT_UNBORN: '当前分支尚无首次提交，未创建安全快照。',
  GIT_SNAPSHOT_UNMERGED: 'Git 索引仍有未解决的合并冲突，未创建安全快照。请先处理冲突。',
  GIT_SNAPSHOT_INDEX_LOCKED: 'Git 索引被锁定，未创建安全快照。请检查其他 Git 操作，稍后重试。',
};

/** Expected repository states, with fixed messages safe to show across the plugin boundary. */
export class GitSnapshotRefusal extends Error {
  constructor(readonly code: keyof typeof refusalMessages) {
    super(refusalMessages[code]);
    this.name = 'GitSnapshotRefusal';
  }
}

async function handleStashFailure(error: unknown, root: string, signal?: AbortSignal): Promise<never> {
  // Only classify Git's own diagnostic on a non-zero exit. Aborts, spawn errors,
  // timeouts, corruption and unexpected failures must retain their original cause.
  const failure = error as { code?: unknown; stderr?: unknown; stdout?: unknown };
  if (typeof failure?.code === 'number' && typeof failure.stderr === 'string') {
    const { stderr, stdout } = failure;
    if (/^fatal: (?:not a git repository\b|this operation must be run in a work tree\b)/m.test(stderr)) {
      throw new GitSnapshotRefusal('GIT_SNAPSHOT_NOT_WORKTREE');
    }
    if (/^You do not have the initial commit yet\b/m.test(stderr)) {
      throw new GitSnapshotRefusal('GIT_SNAPSHOT_UNBORN');
    }
    if (/^(?:fatal|error): Unable to create '.*[/\\]index\.lock': File exists\b/m.test(stderr)) {
      throw new GitSnapshotRefusal('GIT_SNAPSHOT_INDEX_LOCKED');
    }
    // Apple Git 2.50 omits the lock path. Confirm the actual worktree's
    // index lock before treating a generic write error as contention.
    if (stderr.trim() === 'error: could not write index') {
      const index = await execFileAsync('git', ['-C', root, 'rev-parse', '--git-path', 'index'],
        { signal, windowsHide: true, timeout: 5000 }).catch(() => null);
      if (index?.stdout.trim()) {
        const lock = path.resolve(root, index.stdout.trimEnd()) + '.lock';
        if (await lstat(lock).catch(() => null)) throw new GitSnapshotRefusal('GIT_SNAPSHOT_INDEX_LOCKED');
      }
    }
    if (/: unmerged \([0-9a-f]+\)\r?$/m.test(stderr)
      || (typeof stdout === 'string' && /: needs merge\r?$/m.test(stdout))) {
      throw new GitSnapshotRefusal('GIT_SNAPSHOT_UNMERGED');
    }
  }
  throw error;
}

export interface SnapshotResult {
  refName: string;
  label: string;
  sha: string;
  compactText: string;
  fullSha: string;
  untrackedOmitted: boolean;
}

/**
 * 面向 Agent 的零污染 Git 安全快照工具：
 * 使用 `git stash create` + `git update-ref refs/quiteer-snapshots/...`，
 * 不污染 git log，也不改动 stash 列表。
 */
export async function createGitSafetySnapshot(
  projectRoot: string,
  rawLabel = 'agent-snapshot',
  signal?: AbortSignal,
): Promise<SnapshotResult> {
  const absRoot = path.resolve(projectRoot);
  const safeLabel =
    rawLabel.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32) || 'agent-snapshot';

  const options = { signal, windowsHide: true, timeout: 15_000 };
  const stash = await execFileAsync('git', ['-C', absRoot, 'stash', 'create', safeLabel], {
    ...options, env: { ...process.env, LC_ALL: 'C', LANGUAGE: 'C' },
  }).catch(error => handleStashFailure(error, absRoot, signal));
  let sha = stash.stdout.trim();

  const { stdout: untracked } = await execFileAsync('git', ['-C', absRoot, 'ls-files', '--others', '--exclude-standard', '--directory', '-z', '--', ':/'], options);
  if (!sha && untracked) throw new GitSnapshotRefusal('GIT_SNAPSHOT_UNTRACKED_ONLY');
  if (!sha) {
    const { stdout } = await execFileAsync('git', ['-C', absRoot, 'rev-parse', 'HEAD'], options);
    sha = stdout.trim();
  }

  if (!sha) {
    throw new Error('Target directory is not a valid Git repository');
  }

  const ts = Math.floor(Date.now() / 1000);
  const refName = `refs/quiteer-snapshots/${ts}-${safeLabel}-${randomUUID()}`;
  await execFileAsync('git', ['-C', absRoot, 'update-ref', refName, sha, ''], options);

  const shortSha = sha.slice(0, 7);
  return {
    refName,
    label: safeLabel,
    sha: shortSha,
    fullSha: sha,
    untrackedOmitted: Boolean(untracked),
    compactText: `OK: snapshot '${safeLabel}' (${shortSha}) -> ${refName}` + (untracked ? '；未跟踪文件未包含在此快照中。' : ''),
  };
}
