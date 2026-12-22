import { NativeModules, Platform } from 'react-native';

const native: any = NativeModules.CallOverlay;

export const overlayAvailable = Platform.OS === 'android' && !!native;

export async function overlayHasPermission(): Promise<boolean> {
  if (!overlayAvailable) return false;
  try {
    return !!(await native.hasPermission());
  } catch {
    return false;
  }
}

export function overlayRequestPermission() {
  if (overlayAvailable) native.requestPermission();
}

export function overlayShow(params: {
  callId: string;
  name: string;
  mode: 'ringing' | 'active';
  avatarUrl?: string;
  token?: string;
}) {
  if (overlayAvailable) native.show(params);
}

export function overlayHide() {
  if (overlayAvailable) native.hide();
}

export function overlayLevel(level: number) {
  if (overlayAvailable) native.setLevel(level);
}

export async function overlayStartKeepAlive(name: string): Promise<boolean> {
  if (!overlayAvailable) return false;
  try {
    return !!(await native.startKeepAlive(name));
  } catch {
    return false;
  }
}

export function overlayStopKeepAlive() {
  if (overlayAvailable) native.stopKeepAlive();
}
