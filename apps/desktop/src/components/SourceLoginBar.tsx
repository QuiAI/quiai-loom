import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCheck, KeyRound, LogOut, RefreshCw } from 'lucide-react';
import { sourcesBridge, type LibrarySourceEntry, type WorkspaceSourceItem } from '@/bridge/sources';
import { Badge, Button, StateBanner } from '@/components/ui/primitives';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

export type UnifiedSource =
  | { key: string; scope: 'workspace'; root: string; item: WorkspaceSourceItem }
  | { key: string; scope: 'global'; entry: LibrarySourceEntry };

type LoginAction = 'status' | 'start' | 'finish' | 'forget';

export function sourceMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/https?:\/\/[^\s]+/gi, '[链接]')
    .replace(/(?:authorization|cookie|password|token|api[_-]?key|secret)["']?\s*[:=].*/gi, '[敏感信息已隐藏]')
    .replace(/Bearer\s+\S+/gi, '[敏感信息已隐藏]')
    .replace(/(?:[A-Za-z]:[\\/]|\\\\|\/[^/\s]+\/)[^\r\n，。]*/g, '[本地位置]').slice(0, 400);
}

export function sourceOrigin(url: string) {
  try { return new URL(url).origin; } catch { return '链接无效'; }
}

function login(source: UnifiedSource, action: LoginAction) {
  if (source.scope === 'workspace') return sourcesBridge.inspectDocument(source.root, source.item.alias, action);
  return sourcesBridge.inspectGlobalDocument(source.entry, action);
}

export function SourceLoginBar({ source, workspaceName, lanhu, disabled, accessError, onFinish, onForget }: {
  source: UnifiedSource;
  workspaceName?: string;
  lanhu: boolean;
  disabled: boolean;
  accessError: boolean;
  onFinish: () => void;
  onForget: () => void;
}) {
  const [status, setStatus] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<LoginAction | null>(null);
  const [confirm, setConfirm] = useState(false);
  const request = useRef(0);
  const site = sourceOrigin(source.scope === 'global' ? source.entry.url : source.item.url);
  const scope = source.scope === 'global' ? '全局资料库' : workspaceName || '当前工作区';

  const run = useCallback(async (action: LoginAction) => {
    const id = ++request.current;
    setBusy(action);
    setError('');
    setFeedback('');
    let failure = '';
    if (action !== 'status') {
      try {
        const result = await login(source, action);
        if (id !== request.current) return;
        if (!result.compactText.trim()) throw new Error('未收到登录操作结果，请检查状态。');
        if (action !== 'start') setFeedback(sourceMessage(result.compactText));
        if (action === 'forget') onForget();
        if (action === 'finish') onFinish();
      } catch (err) {
        if (id !== request.current) return;
        failure = sourceMessage(err);
      }
    }
    // Reconcile with the daemon even if the browser expired or verification failed.
    try {
      const result = await login(source, 'status');
      if (id !== request.current) return;
      if (!result.compactText.trim()) throw new Error('未收到站点登录状态');
      setStatus(sourceMessage(result.compactText));
    } catch (err) {
      if (id !== request.current) return;
      setStatus('');
      failure = [failure, '状态查询失败：' + sourceMessage(err)].filter(Boolean).join(' · ');
    }
    setError(failure);
    setBusy(null);
  }, [source, onFinish, onForget]);

  useEffect(() => {
    void run('status');
    return () => { request.current++; };
  }, [run]);

  // Read failures can invalidate a previously saved session. Check once per failure
  // without interrupting a login or discarding its verification error.
  const checkedFailure = useRef(false);
  useEffect(() => {
    if (!accessError) checkedFailure.current = false;
    else if (!checkedFailure.current && !busy && !error) {
      checkedFailure.current = true;
      void run('status');
    }
  }, [accessError, busy, error, run]);

  const expired = /失效|无访问权限|已过期/.test(status);
  const pending = status.includes('等待完成登录');
  const saved = !expired && status.includes('已保存');
  const locked = busy !== null || disabled;
  return (
    <section aria-label="站点登录" className="shrink-0 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2" role="status">
          <KeyRound className="h-4 w-4 text-[var(--fg-muted)]" />
          <span className="font-medium">{scope} · 站点登录</span>
          <Badge tone={expired ? 'danger' : pending ? 'warning' : saved ? 'ok' : 'neutral'}>
            {busy === 'status' ? '正在检查…' : status || '状态未知'}
          </Badge>
          <span className="break-all text-[var(--fg-muted)]">{site}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant={pending || saved ? 'outline' : 'primary'} disabled={locked}
            onClick={() => void run('start')}>
            {busy === 'start' ? '正在打开…' : saved || expired ? '重新登录' : '打开登录窗口'}
          </Button>
          <Button size="sm" variant={pending ? 'primary' : 'outline'} disabled={locked || (!pending && !!status && !error)}
            onClick={() => void run('finish')}>
            <CheckCheck className="h-3.5 w-3.5" />{busy === 'finish' ? '正在验证…' : '确认已完成登录'}
          </Button>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void run('status')}>
            <RefreshCw className="h-3.5 w-3.5" />检查状态
          </Button>
          <Button size="sm" variant="ghost" disabled={locked || status === '未保存登录'} onClick={() => setConfirm(true)}>
            <LogOut className="h-3.5 w-3.5" />{busy === 'forget' ? '退出中…' : '退出登录'}
          </Button>
        </div>
      </div>
      <p aria-live="polite" className="text-[var(--fg-muted)]">
        {pending ? '在弹出的窗口完成登录，保持窗口打开，再点「确认已完成登录」。窗口关闭或过期后请重新打开。'
          : expired ? '请重新登录并确认当前账号有权查看此链接。'
          : feedback || (saved ? (lanhu ? '已找到本机会话，点击「同步目录」获取最新页面。' : '已找到本机会话。如读取提示登录失效，请重新登录。')
            : '公开链接可以直接读取。需要权限时，请在登录窗口完成验证。')}
      </p>
      {error && <StateBanner kind="error" message={error} />}
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>退出站点登录？</DialogTitle>
            <DialogDescription className="break-all">
              将关闭登录窗口并清除{scope}中 {site} 的本机会话。同站点的其他链接也可能需要重新登录。资料源和授权范围保持不变。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>取消</Button>
            <Button variant="destructive" disabled={locked} onClick={() => { setConfirm(false); void run('forget'); }}>确认退出</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
