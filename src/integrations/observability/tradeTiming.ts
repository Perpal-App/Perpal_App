import { recordClientTelemetry } from '@/integrations/observability/clientTelemetry';

export type TradeTimingContext = {
  readonly action: 'open' | 'reduce' | 'close';
  readonly intentStartedAtMs: number;
  readonly provider: 'phoenix';
  readonly traceId?: string;
};

export function logTradeTiming(
  context: TradeTimingContext,
  phase: 'intent_to_submission' | 'submission_to_acknowledgement' | 'acknowledgement_to_confirmation' |
    'prepare_order' | 'prepare_transaction' | 'wallet_sign' | 'sign_and_checkpoint' | 'signed_to_broadcast' | 'intent_to_chain_confirmation' |
    'intent_to_first_fill_observed' | 'intent_to_fill_confirmed',
  startedAtMs: number,
  outcome: 'ok' | 'error' | 'unknown',
): void {
  const durationMs = Math.max(0, Math.round(performance.now() - startedAtMs));
  const record = () => {
    console.info('[Perpal trade timing]', JSON.stringify({
      action: context.action,
      durationMs,
      outcome,
      phase,
      provider: context.provider,
      traceId: context.traceId,
    }));
    recordClientTelemetry({
      durationMs,
      operation: `trade.${context.provider}.${context.action}.${phase}`,
      outcome,
      ...(context.traceId === undefined ? {} : { traceId: context.traceId }),
    });
  };
  // Capture time on the order path, then let native storage and telemetry run between interactions.
  if (typeof requestIdleCallback === 'function') requestIdleCallback(record);
  else record();
}
