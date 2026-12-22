import { NativeModules, Platform } from 'react-native';

const native: any = NativeModules.IncomingCall;

export const incomingCallNativeAvailable = Platform.OS === 'android' && !!native;

export type NativeIncomingCall = {
  callId: string;
  callerName: string;
  callType: 'audio' | 'video';
  avatarUrl?: string;
  token?: string;
  declineUrl?: string;
  declineMethod?: string;
  updateOnly?: boolean;
};

export function nativeShow(params: NativeIncomingCall) {
  if (incomingCallNativeAvailable) native.show(params);
}

export function nativeCancel(callId: string) {
  if (incomingCallNativeAvailable) native.cancel(callId);
}
