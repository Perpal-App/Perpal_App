import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { GoalPlan } from '@/domain/goals/goalPlan';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { readGoalCheckPlan, writeGoalCheckPlan } from '@/storage/goalCheckPlan';

type Status = 'waiting' | 'loading' | 'ready' | 'error';
type StoredState = { readonly owner: string; readonly plan: GoalPlan | null; readonly status: Status };
type GoalCheckState = {
  readonly plan: GoalPlan | null;
  readonly status: Status;
  readonly retry: () => void;
  readonly save: (plan: GoalPlan | null) => Promise<void>;
};

const GoalCheckContext = createContext<GoalCheckState | null>(null);

export function GoalCheckProvider({ children }: { readonly children: ReactNode }) {
  const { embeddedWalletAddress: owner } = useWalletProvisioning();
  const [stored, setStored] = useState<StoredState | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (owner === null) {
      setStored(null);
      return undefined;
    }
    let active = true;
    setStored({ owner, plan: null, status: 'loading' });
    void readGoalCheckPlan(owner).then(
      (plan) => {
        if (active) setStored({ owner, plan, status: 'ready' });
      },
      () => {
        if (active) setStored({ owner, plan: null, status: 'error' });
      },
    );
    return () => { active = false; };
  }, [owner, revision]);

  const retry = useCallback(() => setRevision((value) => value + 1), []);
  const save = useCallback(async (plan: GoalPlan | null) => {
    if (owner === null) throw new Error('Your wallet is still loading.');
    await writeGoalCheckPlan(owner, plan);
    setStored((current) => current?.owner === owner ? { owner, plan, status: 'ready' } : current);
  }, [owner]);

  const current = stored?.owner === owner ? stored : null;
  const plan = current?.plan ?? null;
  const status = owner === null ? 'waiting' : current?.status ?? 'loading';
  const value = useMemo(() => ({ plan, status, retry, save }), [plan, status, retry, save]);
  return <GoalCheckContext.Provider value={value}>{children}</GoalCheckContext.Provider>;
}

export function useGoalCheck(): GoalCheckState {
  const state = useContext(GoalCheckContext);
  if (state === null) throw new Error('Goal Check provider is unavailable.');
  return state;
}
