import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Message } from '../types/models';

const key = (userId: string, conversationId: string) =>
  `@students_centre/pinned_message_v1:${encodeURIComponent(userId)}:${encodeURIComponent(conversationId)}`;

export async function getPinnedMessage(
  userId: string,
  conversationId: string
): Promise<Message | null> {
  const raw = await AsyncStorage.getItem(key(userId, conversationId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Message;
  } catch {
    return null;
  }
}

export async function savePinnedMessage(
  userId: string,
  conversationId: string,
  message: Message | null
): Promise<void> {
  const storageKey = key(userId, conversationId);
  if (!message) {
    await AsyncStorage.removeItem(storageKey);
    return;
  }
  await AsyncStorage.setItem(storageKey, JSON.stringify(message));
}
