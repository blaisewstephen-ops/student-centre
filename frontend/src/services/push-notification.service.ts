import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { api } from './api';

const PUSH_TOKEN_KEY = 'expoPushToken';

Notifications.setNotificationHandler({
  handleNotification: async notification => {
    const isCall = notification.request.content.data?.type === 'incoming_call';
    return {
      shouldShowBanner: !isCall,
      shouldShowList: true,
      shouldPlaySound: !isCall,
      shouldSetBadge: true,
    };
  },
});

export async function registerPushNotifications(): Promise<boolean> {
  try {
    if (!Device.isDevice) {
      console.log('[Push] Push registration requires a physical device.');
      return false;
    }

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('messages', {
        name: 'Messages',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#129A51',
        sound: 'default',
      });

      await Notifications.setNotificationChannelAsync('events', {
        name: 'Events',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#129A51',
        sound: 'default',
      });

      await Notifications.setNotificationChannelAsync('incoming_calls', {
        name: 'Incoming calls',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 300, 200, 300],
        lightColor: '#129A51',
        sound: 'default',
      });

      await Notifications.setNotificationChannelAsync('incoming_calls_v2', {
        name: 'Incoming calls',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 300, 200, 300],
        lightColor: '#129A51',
        sound: 'incoming-call.wav',
      });

      await Notifications.setNotificationChannelAsync('discussions', {
        name: 'Discussions',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#129A51',
        sound: 'default',
      });

      await Notifications.setNotificationChannelAsync('downloads', {
        name: 'Downloads',
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0, 200],
        lightColor: '#129A51',
      });
    }

    await Notifications.setNotificationCategoryAsync('incoming_call', [
      {
        identifier: 'decline_call',
        buttonTitle: 'Decline',
        options: { opensAppToForeground: true, isDestructive: true },
      },
      {
        identifier: 'accept_call',
        buttonTitle: 'Accept',
        options: { opensAppToForeground: true },
      },
    ]);

    let permission = await Notifications.getPermissionsAsync();

    if (!permission.granted) {
      permission = await Notifications.requestPermissionsAsync();
    }

    if (!permission.granted) {
      console.log('[Push] Notification permission was not granted.');
      return false;
    }

    const projectId =
      Constants.easConfig?.projectId ||
      Constants.expoConfig?.extra?.eas?.projectId;

    if (!projectId) {
      console.warn('[Push] Expo project ID is missing.');
      return false;
    }

    const result = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = result.data;

    await api.post('/users/push-token', { token });
    await AsyncStorage.setItem(PUSH_TOKEN_KEY, token);

    console.log('[Push] Device registered for notifications.');
    return true;
  } catch (error: any) {
    console.warn('[Push] Device registration failed:', {
      name: error?.name,
      message: error?.message,
      code: error?.code,
      httpStatus: error?.response?.status,
      serverMessage: error?.response?.data?.message,
    });
    return false;
  }
}

export async function unregisterPushNotifications(): Promise<void> {
  const token = await AsyncStorage.getItem(PUSH_TOKEN_KEY);
  if (!token) return;

  await api.delete('/users/push-token', { data: { token } });
  await AsyncStorage.removeItem(PUSH_TOKEN_KEY);
}
