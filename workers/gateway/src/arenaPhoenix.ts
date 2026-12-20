import { ARENA_MARKET, type ArenaMarket } from '../../../src/integrations/perps-arena/game';
import type { Mark } from './arenaRound';

function unsigned(value: unknown): number | null {
  if (typeof value === 'string' && /^\d{1,16}$/.test(value)) value = Number(value);
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function record(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function phoenixMark(frame: unknown, now: number, market: ArenaMarket = ARENA_MARKET): Mark | null {
  if (typeof frame !== 'string' || frame.length > 32_768) return null;
  try {
    // Read the literal token before IEEE-754 rounding can change a fill.
    const batch = record(JSON.parse(frame, (key, value: unknown, ctx?: { source?: string }) =>
      key === 'markPrice' && typeof value === 'number' ? ctx?.source ?? null : value));
    if (batch?.channel !== 'marketStatsV2' || !Array.isArray(batch.stats) || batch.stats.length !== 1) return null;
    const item = record(batch.stats[0]);
    if (!item || item.symbol !== market || typeof item.markPrice !== 'string') return null;
    const slot = unsigned(item.markPriceSlot);
    const head = unsigned(batch.slot);
    const timestamp = unsigned(item.timestamp);
    if (!slot || !head || head < slot || head - slot > 5 || !timestamp) return null;
    const at = timestamp < 10_000_000_000 ? timestamp * 1_000 : timestamp;
    if (at > now + 1_000 || at < now - 3_000 || !/^\d{1,9}(?:\.\d{1,24})?$/.test(item.markPrice)) return null;
    const [whole, fraction = ''] = item.markPrice.split('.');
    const price = BigInt(whole + fraction.padEnd(6, '0').slice(0, 6));
    // Phoenix publishes a new market snapshot even if its underlying mark did not change.
    // Use the publication slot for ordering after checking the underlying mark's age above.
    return price > 0n ? { price: String(price), slot: head, at } : null;
  } catch {
    return null;
  }
}

/** One live subscription for all concurrent rounds in this network's Durable Object. */
export class ArenaPhoenix {
  private socket: WebSocket | null = null;
  private connecting = false;
  private retryAt = 0;
  private failures = 0;
  private lastSlot = 0;
  private lastUpdate = 0;

  constructor(
    private readonly origin: string | undefined,
    private readonly receive: (mark: Mark, now: number) => void,
    private readonly market: ArenaMarket = ARENA_MARKET,
  ) {}

  stop() {
    const socket = this.socket;
    this.socket = null;
    if (socket) socket.close(1000, 'Finished');
  }

  async connect() {
    if (this.socket && Date.now() - this.lastUpdate > 3_500) this.stop();
    if (this.socket || this.connecting || Date.now() < this.retryAt || !this.origin) return;
    this.connecting = true;
    try {
      const url = new URL('/v1/ws', this.origin);
      if (url.protocol !== 'https:' || url.origin !== this.origin) throw new Error('Bad Phoenix origin');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3_000);
      const response = await fetch(url, {
        headers: { Upgrade: 'websocket' }, redirect: 'manual', signal: controller.signal,
      }).finally(() => clearTimeout(timeout));
      const socket = response.webSocket;
      if (!socket || response.status !== 101) throw new Error('Phoenix unavailable');
      this.socket = socket;
      this.lastUpdate = Date.now();
      const lost = () => {
        if (this.socket === socket) this.backoff();
      };
      socket.accept();
      socket.addEventListener('close', lost);
      socket.addEventListener('error', lost);
      socket.addEventListener('message', (event) => {
        if (this.socket !== socket) return;
        const now = Date.now();
        const mark = phoenixMark(event.data, now, this.market);
        if (!mark || mark.slot <= this.lastSlot) return;
        this.lastSlot = mark.slot;
        this.lastUpdate = now;
        this.failures = 0;
        this.receive(mark, now);
      });
      socket.send(JSON.stringify({ type: 'subscribe', subscription: { channel: 'marketStatsV2', symbols: [this.market] } }));
    } catch {
      this.backoff();
    } finally {
      this.connecting = false;
    }
  }

  private backoff() {
    this.stop();
    this.retryAt = Date.now() + Math.min(2_000, 250 * 2 ** this.failures) + Math.random() * 150;
    this.failures = Math.min(this.failures + 1, 3);
  }
}
