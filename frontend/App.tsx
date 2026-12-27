import React, { useState } from 'react';
import './src/utils/immersive';
import { LogBox } from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import * as ExpoLinking from 'expo-linking';
import type { LinkingOptions } from '@react-navigation/native';

import { AuthProvider } from './src/context/AuthContext';
import { SocketProvider } from './src/context/SocketContext';
import { NotificationProvider } from './src/context/NotificationContext';
import { CallSessionProvider } from './src/context/CallSessionContext';
import RootNavigator from './src/navigation/RootNavigator';
import ConnectionToast from './src/components/common/ConnectionToast';
import UpdateGate from './src/components/common/UpdateGate';
import CallNotificationRouter from './src/navigation/CallNotificationRouter';
import { RootStackParamList } from './src/navigation/types';

// Ignore only the identified transient LiveKit network-loss diagnostics in development.
if (__DEV__) {
  LogBox.ignoreLogs([
    /^websocket error \{"room":.*"roomID":"","participant":.*"error":\{"_defaultPrevented":false/,
    /^Network request failed \{"room":.*"roomID":"","participant":.*"reasonName":"ServerUnreachable"\}/,
    /Received leave request while trying to \(re\)connect/,
    /^cannot send signal request before connected, type: trickle\b/,
  ]);
}

const navigationRef = createNavigationContainerRef<RootStackParamList>();

const linking: LinkingOptions<RootStackParamList> = {
  prefixes: [
    ExpoLinking.createURL('/'),
    'studentscentre://',
    'https://student-centre-api.brilliant-blaise-stephen.workers.dev',
  ],
  config: {
    screens: {
      MainTabs: {
        screens: {
          AppTabs: {
            screens: {
              HomeTab: 'p/:postId',
            },
          },
        },
      },
      VerifyEmail: 'verify-email',
      ResetPassword: 'reset-password',
    },
  },
};

export default function App() {
  const [navigationReady, setNavigationReady] = useState(false);

  return (
    <KeyboardProvider>
      <SafeAreaProvider>
        <AuthProvider>
          <SocketProvider>
            <NotificationProvider>
              <StatusBar style="light" />

              <CallSessionProvider
                onOpenCall={(callId) => {
                  if (navigationRef.isReady()) navigationRef.navigate('Call', { callId });
                }}
              >
              <NavigationContainer ref={navigationRef} linking={linking} onReady={() => setNavigationReady(true)}>
                <RootNavigator />
                <CallNotificationRouter navigationRef={navigationRef} navigationReady={navigationReady} />
              </NavigationContainer>
              </CallSessionProvider>
                <ConnectionToast />
                <UpdateGate />
            </NotificationProvider>
          </SocketProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </KeyboardProvider>
  );
}
