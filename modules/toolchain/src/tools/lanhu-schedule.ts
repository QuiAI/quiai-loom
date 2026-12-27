import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LANHU_MIN_MINUTES, type LanhuSchedule } from '@quiai/loom-protocol';
import { z } from 'zod';
import { atomicJson } from '../../runtime/operation-history.mjs';

const minute = 60_000;
const input = z.object({
  enabled: z.boolean(),
  minutes: z.number().int().min(LANHU_MIN_MINUTES).max(Math.floor(8e15 / minute)),
}).strict();
const plan = input.extend({
  nextRunAt: z.number().int().positive().optional(),
  lastAttemptAt: z.number().int().positive().optional(),
  lastSyncAt: z.number().int().positive().optional(),
  failures: z.number().int().nonnegative(),
  message: z.string().optional(),
});
type Plan = z.infer<typeof plan>;
type Run = (key: string, current: () => boolean) => Promise<string | { message: string; nextPullAt: number } | undefined>;

export function scheduleKey(source: { alias: string; url: string }, libraryId?: string) {
  return createHash('sha256').update(JSON.stringify([libraryId ?? source.alias, source.url])).digest('hex');
}

function failureHint(error: unknown) {
  const text = error instanceof Error ? error.message : '';
  if (/登录|授权|会话|401|403|auth/i.test(text)) return '需要登录，请点击「登录此站点」后重试';
  if (/429|限流|冷却/.test(text)) return '蓝湖请求受限，已延后';
  if (/正在进行|队列|正在执行|繁忙/.test(text)) return '已有同步任务，本轮跳过';
  if (/停用|暂停|disabled|未启用/i.test(text)) return '插件已暂停或未启用';
  if (/网络|离线|超时|net::|timeout|ENOTFOUND|ECONN|fetch failed/i.test(text)) return '网络不可用或请求超时';
  return '拉取未完成，请检查网络和访问权限';
}

// A daemon owns one timer for its whole scope. Persist deadlines before I/O so
// restarting a service cannot cause a tight retry loop after an interrupted pull.
export class LanhuScheduler {
  private readonly file: string;
  private readonly plans = new Map<string, Plan>();
  private timer?: NodeJS.Timeout;
  private active = false;
  private generation = 0;
  private running?: string;
  private broken = false;

  constructor(root: string, private readonly run: Run) {
    this.file = path.join(root, 'lanhu-schedules.json');
    if (!fs.existsSync(this.file)) return;
    try {
      const data = z.record(z.string().regex(/^[a-f0-9]{64}$/), plan).parse(JSON.parse(fs.readFileSync(this.file, 'utf8')));
      for (const [key, value] of Object.entries(data)) this.plans.set(key, value);
    } catch { this.broken = true; }
  }

  status(key: string): LanhuSchedule {
    if (this.broken) return { enabled: false, minutes: LANHU_MIN_MINUTES, message: '定时配置读取失败，请检查本地存储。' };
    const saved = this.plans.get(key);
    if (!saved) return { enabled: false, minutes: LANHU_MIN_MINUTES };
    const { failures: _failures, ...state } = saved;
    return { ...state, paused: saved.enabled && !this.active, running: this.running === key };
  }

  configure(key: string, raw: unknown) {
    if (this.broken) throw new Error('定时配置读取失败，请检查本地存储。');
    const result = input.safeParse(raw);
    if (!result.success) throw new Error('定时拉取间隔最低 10 分钟，请输入整数分钟。');
    const { enabled, minutes } = result.data;
    const previous = this.plans.get(key);
    const next = { enabled, minutes, lastSyncAt: previous?.lastSyncAt, lastAttemptAt: previous?.lastAttemptAt,
      failures: 0, nextRunAt: enabled ? Date.now() + minutes * minute : undefined };
    this.write(key, next);
    this.arm();
    return this.status(key);
  }

  setActive(active: boolean) {
    if (this.active === active) return;
    this.active = active;
    this.generation++;
    this.arm();
  }

  private write(key: string, value?: Plan) {
    const before = this.plans.get(key);
    if (value) this.plans.set(key, value);
    else this.plans.delete(key);
    try { atomicJson(this.file, Object.fromEntries(this.plans)); }
    catch (error) {
      if (before) this.plans.set(key, before);
      else this.plans.delete(key);
      throw error;
    }
  }

  private arm() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.active || this.running || this.broken) return;
    let next: [string, Plan] | undefined;
    for (const entry of this.plans) {
      const state = entry[1];
      if (state.enabled && state.nextRunAt && (!next || state.nextRunAt < next[1].nextRunAt!)) next = entry;
    }
    if (!next) return;
    const [key, state] = next;
    const delay = Math.max(0, state.nextRunAt! - Date.now());
    this.timer = setTimeout(() => {
      // Wall time can jump while a laptop is asleep. Re-evaluate persisted
      // deadlines on wake instead of waiting out a stale monotonic timeout.
      if (Date.now() < state.nextRunAt!) return this.arm();
      void this.execute(key, state).catch(() => { this.broken = true; }).finally(() => this.arm());
    }, Math.min(delay, 30_000));
    this.timer.unref();
  }

  private async execute(key: string, saved: Plan) {
    if (!this.active || this.running || this.plans.get(key) !== saved) return;
    const generation = this.generation;
    const started = Date.now();
    const interval = saved.minutes * minute;
    const pending = { ...saved, lastAttemptAt: started, nextRunAt: started + interval };
    const current = () => this.active && generation === this.generation && this.plans.get(key) === pending;
    this.write(key, pending);
    this.running = key;
    try {
      const result = await this.run(key, current);
      if (!current()) return;
      // A removed source or changed address must never inherit a previous grant.
      if (result === undefined) return this.write(key);
      const { message, nextPullAt } = typeof result === 'string' ? { message: result, nextPullAt: 0 } : result;
      const finished = Date.now();
      // Skip missed slots instead of overlapping work or accumulating runtime drift.
      const slots = Math.max(1, Math.floor((finished - started) / interval) + 1);
      this.write(key, { ...pending, failures: 0, lastSyncAt: finished, message,
        nextRunAt: Math.max(started + slots * interval, nextPullAt) });
    } catch (error) {
      if (!current()) return;
      const failures = saved.failures + 1;
      const delay = Math.max(saved.minutes, Math.min(1440, saved.minutes * 2 ** Math.min(failures - 1, 8)));
      this.write(key, { ...pending, failures, nextRunAt: Date.now() + delay * minute,
        message: failureHint(error) + '，' + delay + ' 分钟后重试。' });
    } finally { this.running = undefined; }
  }
}
