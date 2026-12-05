import { useEffect, useState } from 'react';

import { hasPendingPhoenixWithdrawal, subscribePhoenixWithdrawal } from '@/integrations/perps/phoenix/phoenixWithdrawal';

export function usePendingPhoenixRelease(account: string | null): boolean {
  const [state, setState] = useState<{ account: string; pending: boolean } | null>(null);

  useEffect(() => {
    if (account === null) return;

    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      void hasPendingPhoenixWithdrawal(account)
        // Keep the recovery entry available if the saved record could not be read.
        .catch(() => true)
        .then((pending) => {
          if (request === revision) setState({ account, pending });
        });
    };

    const unsubscribe = subscribePhoenixWithdrawal(account, refresh);
    refresh();
    return () => {
      revision++;
      unsubscribe();
    };
  }, [account]);

  return state !== null && state.account === account && state.pending;
}
