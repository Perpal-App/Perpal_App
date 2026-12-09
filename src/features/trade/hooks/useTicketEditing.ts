import { useState } from 'react';

import { applyKeypadKey, type KeypadKey } from '@/features/trade/components/orderTicket/keypadEntry';
import type { OrderTicketDraft, useOrderTicketDraft } from '@/features/trade/hooks/useOrderTicketDraft';

type DraftActions = Pick<ReturnType<typeof useOrderTicketDraft>, 'setEntry' | 'setLeverage'>;

export function useTicketEditing(input: {
  readonly actions: DraftActions;
  readonly disabled: boolean;
  readonly draft: OrderTicketDraft;
  readonly onEdit: () => void;
}) {
  const { actions, disabled, draft, onEdit } = input;
  const [editor, setEditor] = useState<'leverage' | null>(null);
  const [rejectSignal, setRejectSignal] = useState(0);
  if (disabled && editor !== null) setEditor(null);

  const close = () => setEditor(null);

  const pressKey = (key: KeypadKey) => {
    const next = applyKeypadKey(draft.entry, key, disabled ? 6 : 2);
    if (next === draft.entry) {
      setRejectSignal((signal) => signal + 1);
      return;
    }
    onEdit();
    actions.setEntry(next);
  };

  const clearKey = () => {
    if (draft.entry.length === 0) return;
    onEdit();
    actions.setEntry('');
  };

  const changeLeverage = (next: number) => {
    if (next === draft.leverage) return;
    onEdit();
    actions.setLeverage(next);
  };

  return {
    changeLeverage,
    clearKey,
    close,
    editor,
    pressKey,
    rejectSignal,
    toggle: () => setEditor((shown) => shown === null ? 'leverage' : null),
  };
}
