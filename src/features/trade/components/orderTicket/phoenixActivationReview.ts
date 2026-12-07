import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { askConfirm } from '@/components/ui/ConfirmQuestion';
import type { PhoenixActivationQuote } from '@/integrations/perps/phoenix/phoenixActivation';

export function reviewPhoenixActivation(quote: PhoenixActivationQuote, signal: AbortSignal): Promise<boolean> {
  const cost = formatAmount(amountFromBaseUnits(quote.rentLamports + quote.feeLamports, 9));
  return askConfirm({
    title: 'Activate Phoenix',
    rows: [{ label: 'One-time cost', value: `${cost} SOL` }],
    confirm: quote.canPay ? { label: 'Activate', enabled: true } : { label: 'Not enough SOL', enabled: false },
  }, signal);
}
