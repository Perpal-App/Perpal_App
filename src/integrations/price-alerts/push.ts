import { requireOptionalNativeModule } from 'expo';
import Constants from 'expo-constants';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';

import { writePriceAlert } from './client';
import { alertObject, isAlertId, PRICE_ALERT_CHANNEL, PRICE_ALERT_PUSH_TYPE } from './protocol';

const DEVICE_KEY = 'price-alert-device.v1';
const native = Platform.OS !== 'web' && requireOptionalNativeModule('ExpoNotificationsEmitter') !== null
  ? require('expo-notifications') as typeof import('expo-notifications') : null;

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
  if (native === null) throw new Error('This build does not support phone alerts.');
  if (Platform.OS === 'android') {
    await native.setNotificationChannelAsync(PRICE_ALERT_CHANNEL, {
      name: 'Price alerts', importance: native.AndroidImportance.DEFAULT,
    });
  }
  const existing = await native.getPermissionsAsync();
  const permission = mode === 'enable' && !existing.granted && existing.canAskAgain
    ? await native.requestPermissionsAsync() : existing;
  if (signal?.aborted) return false;
  if (!permission.granted) {
    if (mode === 'refresh') await syncAlertPush(signer, 'disable', signal);
    return false;
  }
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== 'string') throw new Error('Phone alerts are unavailable.');
  const { data: token } = await native.getExpoPushTokenAsync({ projectId });
  if (signal?.aborted) return false;
  await writePriceAlert(signer, { action: 'device', deviceId: await deviceId(), token }, signal);
  return true;
}

export function listenForPriceAlertPush(onOpen: (id: string) => void, onArrival: () => void, onTokenChange: () => void) {
  if (native === null) return () => undefined;
  const consume = (response: import('expo-notifications').NotificationResponse | null) => {
    const data = alertObject(response?.notification.request.content.data);
    if (data?.type === PRICE_ALERT_PUSH_TYPE && isAlertId(data.alertId)) onOpen(data.alertId);
  };
  let active = true;
  void native.getLastNotificationResponseAsync().then((response) => { if (active) consume(response); }).catch(() => undefined);
  const tap = native.addNotificationResponseReceivedListener(consume);
  const arrival = native.addNotificationReceivedListener((notification) => {
    if (notification.request.content.data?.type === PRICE_ALERT_PUSH_TYPE) onArrival();
  });
  const token = native.addPushTokenListener(onTokenChange);
  return () => { active = false; tap.remove(); arrival.remove(); token.remove(); };
}

export function clearPriceAlertPushResponse() {
  void native?.clearLastNotificationResponseAsync().catch(() => undefined);
}
