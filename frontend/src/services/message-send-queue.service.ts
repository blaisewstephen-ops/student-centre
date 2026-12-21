import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Socket } from 'socket.io-client';
import type { Message } from '../types/models';

interface PendingSend {
  clientMessageId: string;
  conversationId: string;
  content: string;
  queuedAt: number;
  replyTo?: string | null;
}

const queueKey = (userId: string) =>
  `@students_centre/pending_message_sends_v1:${encodeURIComponent(userId)}`;
const flushes = new Map<string, Promise<void>>();

async function readQueue(userId: string): Promise<PendingSend[]> {
  const raw = await AsyncStorage.getItem(queueKey(userId));
  const parsed = raw ? JSON.parse(raw) : [];
  return Array.isArray(parsed) ? parsed : [];
}

export async function getPendingMessageSends(userId: string): Promise<PendingSend[]> {
  return readQueue(userId);
}

export async function queueMessageSend(
  userId: string,
  conversationId: string,
  clientMessageId: string,
  content: string,
  replyTo: string | null = null
): Promise<void> {
  if (!userId || !conversationId || !clientMessageId || !content.trim()) {
    throw new Error('Missing message queue details.');
  }
  const queue = await readQueue(userId);
  if (queue.some(item => item.clientMessageId === clientMessageId)) return;
  queue.push({
    clientMessageId,
    conversationId,
    content,
    queuedAt: Date.now(),
    ...(replyTo ? { replyTo } : {}),
  });
  await AsyncStorage.setItem(queueKey(userId), JSON.stringify(queue));
}

export function flushPendingMessageSends(
  userId: string,
  socket: Socket,
  onSent?: (message: Message) => void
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
        const response = await new Promise<{
          success?: boolean;
          error?: string;
          message?: Message;
        }>((resolve, reject) => {
          if (!socket.connected) {
            reject(new Error('Socket disconnected.'));
            return;
          }
          socket.timeout(10000).emit(
            'message:send',
            {
              conversationId: item.conversationId,
              clientMessageId: item.clientMessageId,
              content: item.content,
              ...(item.replyTo ? { replyTo: item.replyTo } : {}),
            },
            (timeoutError: Error | null, ack: {
              success?: boolean;
              error?: string;
              message?: Message;
            }) => {
              if (timeoutError) reject(timeoutError);
              else resolve(ack || {});
            }
          );
        });

        if (!response.success || !response.message) {
          console.warn('[MessageSendQueue] Delivery deferred:', response.error);
          break;
        }

        const latest = await readQueue(userId);
        await AsyncStorage.setItem(
          queueKey(userId),
          JSON.stringify(latest.filter(
            entry => entry.clientMessageId !== item.clientMessageId
          ))
        );
        onSent?.(response.message);
      } catch (error) {
        console.warn('[MessageSendQueue] Delivery deferred:', error);
        break;
      }
    }
  })().finally(() => flushes.delete(userId));

  flushes.set(userId, task);
  return task;
}
