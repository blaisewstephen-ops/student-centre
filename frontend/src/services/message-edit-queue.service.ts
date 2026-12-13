import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Socket } from 'socket.io-client';
import type { Message } from '../types/models';
import { api } from './api';

interface PendingEdit {
  id: string;
  conversationId: string;
  messageId: string;
  content: string;
  previousContent: string;
  queuedAt: number;
}

const queueKey = (userId: string) =>
  `@students_centre/pending_message_edits_v1:${encodeURIComponent(userId)}`;
const flushes = new Map<string, Promise<void>>();

async function readQueue(userId: string): Promise<PendingEdit[]> {
  const raw = await AsyncStorage.getItem(queueKey(userId));
  const parsed = raw ? JSON.parse(raw) : [];
  return Array.isArray(parsed) ? parsed : [];
}

export async function queueMessageEdit(
  userId: string,
  conversationId: string,
  messageId: string,
  content: string,
  previousContent: string
): Promise<void> {
  if (!userId || !conversationId || !messageId || !content.trim()) {
    throw new Error('Missing message edit details.');
  }

  const queue = await readQueue(userId);
  const id = `${conversationId}:${messageId}`;
  const existing = queue.find(item => item.id === id);

  if (existing) {
    existing.content = content.trim();
  } else {
    queue.push({
      id, conversationId, messageId,
      content: content.trim(), previousContent,
      queuedAt: Date.now(),
    });
  }

  await AsyncStorage.setItem(queueKey(userId), JSON.stringify(queue));
}

export async function getPendingMessageEdits(
  userId: string,
  conversationId: string
): Promise<PendingEdit[]> {
  if (!userId || !conversationId) return [];
  return (await readQueue(userId)).filter(
    item => item.conversationId === conversationId
  );
}

export function flushPendingMessageEdits(
  userId: string,
  socket: Socket,
  onUpdated: (message: Message) => void,
  onRejected: (item: PendingEdit, message: string) => void
): Promise<void> {
  if (!userId || !socket.connected) return Promise.resolve();

  const existing = flushes.get(userId);
  if (existing) return existing;

  const task = (async () => {
    while (socket.connected) {
      const queue = await readQueue(userId);
      const item = queue[0];
      if (!item) break;

      try {
        const response = await api.patch(`/messages/${item.messageId}`, {
          content: item.content,
        });

        const updated = response.data?.message as Message | undefined;
        if (!updated) throw new Error('Edit response was incomplete.');

        const latest = await readQueue(userId);
        await AsyncStorage.setItem(
          queueKey(userId),
          JSON.stringify(latest.filter(entry => entry.id !== item.id))
        );
        onUpdated(updated);
      } catch (error: any) {
        const status = error?.response?.status;
        const definitive = status >= 400 && status < 500
          && status !== 408 && status !== 429;

        if (definitive) {
          const latest = await readQueue(userId);
          await AsyncStorage.setItem(
            queueKey(userId),
            JSON.stringify(latest.filter(entry => entry.id !== item.id))
          );
          onRejected(
            item,
            error?.response?.data?.message || 'This message can no longer be edited.'
          );
          continue;
        }

        console.warn('[MessageEditQueue] Delivery deferred:', error);
        break;
      }
    }
  })().finally(() => flushes.delete(userId));

  flushes.set(userId, task);
  return task;
}
