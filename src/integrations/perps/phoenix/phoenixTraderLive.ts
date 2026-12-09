import { createTraderStateStore, type PhoenixClient } from '@ellipsis-labs/rise';

import { phoenixClient } from './phoenixClient';

const stores = new WeakMap<PhoenixClient, ReturnType<typeof createTraderStateStore>>();

export function retainPhoenixTrader(origin: string, authority: string): () => void {
  const client = phoenixClient(origin);
  let store = stores.get(client);
  if (store === undefined) {
    store = createTraderStateStore(client);
    stores.set(client, store);
    // The SDK order builders need this cache. Start it with the live trader feed.
    void client.exchange.ready().catch(() => undefined);
  }
  return store.resource({ authority, traderPdaIndex: 0 }).retain();
}

export function phoenixTraderRevision(origin: string, authority: string): string | null {
  const snapshot = stores.get(phoenixClient(origin))?.peek({ authority, traderPdaIndex: 0 })?.store.getState();
  if (snapshot?.status.health !== 'live' || !snapshot.status.isConnected || snapshot.snapshot === null) return null;
  return snapshot.snapshot.subaccounts.map(({ subaccountIndex, sequence, collateral }) =>
    `${subaccountIndex}:${sequence}:${collateral}`).join('|');
}
