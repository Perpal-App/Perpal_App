import { priceAlertNotificationText } from '@/integrations/price-alerts/notificationText';
import {
  MAX_SAMPLE_AGE_MS, REFERENCE_ASSETS, meetsAlertTarget, nextPriceAlertState, normalizedAlertTarget, parseAlertRequest,
} from '@/integrations/price-alerts/protocol';

describe('price alerts', () => {
  const now = 1_800_000_000_000;
  const sample = { price: '65', observedAtMs: now - 1000, change24h: null };
  const draft = { direction: 'above', target: '65', armed: false, createdAtMs: now - 10_000, lastSampleMs: 0 } as const;

  it('arms on the other side before firing and includes a tick exactly at the target', () => {
    expect(nextPriceAlertState(draft, sample, now)).toBe('wait');
    expect(nextPriceAlertState(draft, { ...sample, price: '64.99' }, now)).toBe('arm');
    expect(nextPriceAlertState({ ...draft, armed: true }, sample, now)).toBe('trigger');
    expect(nextPriceAlertState({ ...draft, direction: 'below', armed: true }, sample, now)).toBe('trigger');
  });

  it('ignores stale, pre-creation, future and repeated samples', () => {
    const armed = { ...draft, armed: true };
    expect(nextPriceAlertState(armed, sample, now + MAX_SAMPLE_AGE_MS)).toBe('ignore');
    expect(nextPriceAlertState({ ...armed, createdAtMs: sample.observedAtMs }, sample, now)).toBe('ignore');
    expect(nextPriceAlertState(armed, { ...sample, observedAtMs: now + 1 }, now)).toBe('ignore');
    expect(nextPriceAlertState({ ...armed, lastSampleMs: sample.observedAtMs }, sample, now)).toBe('ignore');
  });

  it('compares exact decimals and rejects invalid targets and push devices', () => {
    expect(meetsAlertTarget('above', '100000000000.0000000000000001', '100000000000.0000000000000002')).toBe(false);
    expect(normalizedAlertTarget('000.0500')).toBe('0.05');
    expect(normalizedAlertTarget('0')).toBeNull();
    expect(normalizedAlertTarget('1e-6')).toBeNull();
    expect(parseAlertRequest({ action: 'device', deviceId: 'arbitrary', token: 'unknown' })).toBeNull();
  });

  it('displays the recorded crossing and the signed move relative to the target', () => {
    const bitcoin = REFERENCE_ASSETS[0];
    expect(priceAlertNotificationText(bitcoin, '47500', '47630')).toMatchObject({
      line: 'BTC $47,500→$47,630',
      change: '+0.27%',
    });
    expect(priceAlertNotificationText(bitcoin, '47500', '47400').change).toBe('−0.21%');
    expect(priceAlertNotificationText(bitcoin, '47500', '47500').change).toBe('0%');
    expect(priceAlertNotificationText(bitcoin, '47500', '47499.9999').change).toBe('−<0.01%');
  });
});
