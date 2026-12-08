import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';

import { writePriceAlert } from './client';
import { alertObject, isAlertId, PRICE_ALERT_CHANNEL, PRICE_ALERT_PUSH_TYPE } from './protocol';

const DEVICE_KEY = 'price-alert-device.v1';
/**
 * Why phone alerts could not be turned on, for the screen to say in a few words and offer the right next
 * step: `build` this install has no notifications module (an app update fixes it), `service` the phone's
 * push service gave no token (on Android, the build's push service is not set up), `network` the token
 * could not be registered. Never shown as the raw error text.
 */
export type PushSetupProblem = 'build' | 'service' | 'network';
export class PushSetupError extends Error {
  constructor(readonly problem: PushSetupProblem, cause?: unknown) {
    super(`Phone alerts: ${problem}`);
    this.name = 'PushSetupError';
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}
const native = Platform.OS !== 'web' && requireOptionalNativeModule('ExpoNotificationsEmitter') !== null
  ? require('expo-notifications') as typeof import('expo-notifications') : null;

function priceAlertId(payload: unknown): string | null {
  const data = alertObject(payload);
  return data?.type === PRICE_ALERT_PUSH_TYPE && isAlertId(data.alertId) ? data.alertId : null;
}

native?.setNotificationHandler({
  handleNotification: async (notification) => {
    const show = priceAlertId(notification.request.content.data) !== null;
    return {
      shouldShowBanner: show,
      shouldShowList: show,
      shouldPlaySound: show,
      shouldSetBadge: false,
    };
  },
});

async function deviceId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(DEVICE_KEY);
  if (isAlertId(existing)) return existing;
  const id = randomUUID();
  await SecureStore.setItemAsync(DEVICE_KEY, id);
  return id;
}

export async function syncAlertPush(signer: GatewayRequestSigner, mode: 'enable' | 'refresh' | 'disable', signal?: AbortSignal) {
  if (mode === 'disable') {
    const id = await SecureStore.getItemAsync(DEVICE_KEY);
    if (isAlertId(id)) await writePriceAlert(signer, { action: 'device', deviceId: id, token: null }, signal);
    return false;
  }
  if (native === null) throw new PushSetupError('build');
  const channel = Platform.OS === 'android'
    ? await native.setNotificationChannelAsync(PRICE_ALERT_CHANNEL, {
        name: 'Price alerts', importance: native.AndroidImportance.HIGH,
      })
    : null;
  const existing = await native.getPermissionsAsync();
  const permission = mode === 'enable' && !existing.granted && existing.canAskAgain
    ? await native.requestPermissionsAsync() : existing;
  if (signal?.aborted) return false;
  if (!permission.granted || channel?.importance === native.AndroidImportance.NONE) {
    if (mode === 'refresh') await syncAlertPush(signer, 'disable', signal);
    return false;
  }
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== 'string') throw new PushSetupError('build');
  let token: string;
  try {
    ({ data: token } = await native.getExpoPushTokenAsync({ projectId }));
  } catch (cause) {
    throw new PushSetupError('service', cause);
  }
  if (signal?.aborted) return false;
  try {
    await writePriceAlert(signer, { action: 'device', deviceId: await deviceId(), token }, signal);
  } catch (cause) {
    if (signal?.aborted) return false;
    throw new PushSetupError('network', cause);
  }
  return true;
}

export function listenForPriceAlertPush(onOpen: (id: string) => void, onArrival: () => void, onTokenChange: () => void) {
  if (native === null) return () => undefined;
  const consume = (response: import('expo-notifications').NotificationResponse | null) => {
    const id = priceAlertId(response?.notification.request.content.data);
    if (id !== null) onOpen(id);
  };
  let active = true;
  void native.getLastNotificationResponseAsync().then((response) => { if (active) consume(response); }).catch(() => undefined);
  const tap = native.addNotificationResponseReceivedListener(consume);
  const arrival = native.addNotificationReceivedListener((notification) => {
    if (priceAlertId(notification.request.content.data) !== null) onArrival();
  });
  const token = native.addPushTokenListener(onTokenChange);
  return () => { active = false; tap.remove(); arrival.remove(); token.remove(); };
}

/** Whether the phone allows Perpal's notifications right now, without asking. */
export async function pushPermissionGranted(): Promise<boolean> {
  if (native === null) return false;
  try {
    if (!(await native.getPermissionsAsync()).granted) return false;
    if (Platform.OS !== 'android') return true;
    const channel = await native.getNotificationChannelAsync(PRICE_ALERT_CHANNEL);
    return channel?.importance !== native.AndroidImportance.NONE;
  } catch {
    return false;
  }
}
export function clearPriceAlertPushResponse() {
  void native?.clearLastNotificationResponseAsync().catch(() => undefined);
}
