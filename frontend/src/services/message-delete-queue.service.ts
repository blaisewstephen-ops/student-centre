import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Socket } from 'socket.io-client';

type DeleteMode = 'me' | 'everyone';
interface PendingDelete {
  id: string;
  conversationId: string;
  messageId: string;
  mode: DeleteMode;
  queuedAt: number;
}

const queueKey = (userId: string) =>
  `@students_centre/pending_message_deletes_v1:${encodeURIComponent(userId)}`;
const flushes = new Map<string, Promise<void>>();

async function readQueue(userId: string): Promise<PendingDelete[]> {
  try {
    const raw = await AsyncStorage.getItem(queueKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.warn('[MessageDeleteQueue] Read failed:', error);
    throw error;
  }
}

export async function queueMessageDelete(
  userId: string, conversationId: string, messageId: string, mode: DeleteMode
): Promise<void> {
  if (!userId || !conversationId || !messageId) {
    throw new Error('Missing deletion identifiers.');
  }
  const queue = await readQueue(userId);
  const id = `${conversationId}:${messageId}:${mode}`;
  if (queue.some(item => item.id === id)) return;
  queue.push({ id, conversationId, messageId, mode, queuedAt: Date.now() });
  await AsyncStorage.setItem(queueKey(userId), JSON.stringify(queue));
}

export function flushPendingMessageDeletes(userId: string, socket: Socket): Promise<void> {
  if (!userId || !socket.connected) return Promise.resolve();
  const existing = flushes.get(userId);
  if (existing) return existing;

  let reconnectRequested = false;
  const handleReconnect = () => {
    reconnectRequested = true;
  };
  socket.on('connect', handleReconnect);

  const task = (async () => {
    while (socket.connected) {
      const queue = await readQueue(userId);
      const item = queue[0];
      if (!item) break;

      try {
        const response = await new Promise<{ success?: true; error?: string }>((resolve, reject) => {
          if (!socket.connected) {
            reject(new Error('Socket disconnected before deletion delivery.'));
            return;
          }

          socket.timeout(10000).emit(
            'message:delete',
            {
              conversationId: item.conversationId,
              messageIds: [item.messageId],
              mode: item.mode,
            },
            (timeoutError: Error | null, result: { success?: true; error?: string }) => {
              if (timeoutError) {
                reject(timeoutError);
                return;
              }
              resolve(result);
            }
          );
        });
        if (!response?.success) {
          console.warn('[MessageDeleteQueue] Rejected:', response?.error);
          break;
        }
        const latest = await readQueue(userId);
        await AsyncStorage.setItem(
          queueKey(userId),
          JSON.stringify(latest.filter(entry => entry.id !== item.id))
        );
      } catch (error) {
        console.warn('[MessageDeleteQueue] Delivery failed; queued for retry:', error);
        break;
      }
    }
  })().finally(() => {
    socket.off('connect', handleReconnect);
    flushes.delete(userId);

    if (reconnectRequested && socket.connected) {
      void flushPendingMessageDeletes(userId, socket);
    }
  });

  flushes.set(userId, task);
  return task;
}
