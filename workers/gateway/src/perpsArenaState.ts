import { DurableObject } from 'cloudflare:workers';

import { ArenaBook, type ArenaCall } from './arenaBook';
import type { WorkerEnv } from './env';

export class PerpsArenaState extends DurableObject<WorkerEnv> {
  private readonly book: ArenaBook;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    this.book = new ArenaBook(ctx.storage.sql);
  }

  async lobby(call: ArenaCall) {
    const now = Date.now();
    const result = this.ctx.storage.transactionSync(() => this.book.execute(call, now));
    if (call.request.action !== 'status') {
      const alarm = await this.ctx.storage.getAlarm();
      if (alarm === null || alarm > now + 30_000) await this.ctx.storage.setAlarm(now + 30_000);
    }
    return result;
  }

  override async alarm() {
    const next = this.ctx.storage.transactionSync(() => this.book.prune(Date.now()));
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }
}
