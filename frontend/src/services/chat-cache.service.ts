import AsyncStorage from '@react-native-async-storage/async-storage';
import { Conversation, Message } from '../types/models';

const CACHE_PREFIX = '@students_centre/chat_cache_v1';

function accountKey(userId: string): string {
  const id = userId?.trim();
  if (!id) throw new Error('A signed-in user is required for chat caching.');
  return `${CACHE_PREFIX}:${encodeURIComponent(id)}`;
}

function conversationsKey(userId: string): string {
  return `${accountKey(userId)}:conversations`;
}


const messageCacheQueues = new Map<string, Promise<void>>();

async function withMessageCacheLock<T>(
  key: string,
  operation: () => Promise<T>
): Promise<T> {
  const previous = messageCacheQueues.get(key) ?? Promise.resolve();

  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });

  const queued = previous.then(() => gate);
  messageCacheQueues.set(key, queued);

  await previous;

  try {
    return await operation();
  } finally {
    release();
    if (messageCacheQueues.get(key) === queued) {
      messageCacheQueues.delete(key);
    }
  }
}

async function writeCachedMessages(
  key: string,
  messages: Message[]
): Promise<void> {
  const unique = new Map<string, Message>();

  for (const message of messages) {
    const id = String(message?._id || message?.id || '');
    if (id) unique.set(id, message);
  }

  const snapshot = Array.from(unique.values()).sort((a, b) => {
    const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
    const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
    if (aTime !== bTime) return aTime - bTime;
    return String(a._id || a.id).localeCompare(String(b._id || b.id));
  });

  await AsyncStorage.setItem(key, JSON.stringify(snapshot));
}

function messagesKey(userId: string, conversationId: string): string {
  const id = conversationId?.trim();
  if (!id) throw new Error('A conversation ID is required for message caching.');
  return `${accountKey(userId)}:conversation:${encodeURIComponent(id)}:messages`;
}

export async function getCachedConversations(
  userId: string
): Promise<Conversation[] | null> {
  try {
    const raw = await AsyncStorage.getItem(conversationsKey(userId));
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as Conversation[] : null;
  } catch (error) {
    console.warn('[ChatCache] Could not read cached conversations:', error);
    return null;
  }
}

export async function saveCachedConversations(
  userId: string,
  conversations: Conversation[]
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      conversationsKey(userId),
      JSON.stringify(conversations)
    );
  } catch (error) {
    console.warn('[ChatCache] Could not save conversations:', error);
  }
}

export async function getCachedMessages(
  userId: string,
  conversationId: string
): Promise<Message[] | null> {
  try {
    const raw = await AsyncStorage.getItem(messagesKey(userId, conversationId));
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as Message[] : null;
  } catch (error) {
    console.warn('[ChatCache] Could not read cached messages:', error);
    return null;
  }
}

export async function saveCachedMessages(
  userId: string,
  conversationId: string,
  incoming: Message[]
): Promise<void> {
  const key = messagesKey(userId, conversationId);

  try {
    await withMessageCacheLock(key, async () => {
      const raw = await AsyncStorage.getItem(key);
      let existing: Message[] = [];

      if (raw) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed)) existing = parsed as Message[];
        } catch {
          existing = [];
        }
      }

      const merged = new Map<string, Message>();

      for (const message of [...existing, ...incoming]) {
        const id = String(message?._id || message?.id || '');
        if (!id) continue;

        const previous = merged.get(id);
        if (!previous) {
          merged.set(id, message);
          continue;
        }

        // A delete-for-everyone tombstone must never be resurrected
        // by a stale UI snapshot.
        if (previous.isDeleted || message.isDeleted) {
          merged.set(id, previous.isDeleted ? previous : message);
          continue;
        }

        const previousUpdatedAt = Date.parse(previous.updatedAt || '');
        const incomingUpdatedAt = Date.parse(message.updatedAt || '');

        // Keep a newer cached version when the incoming UI snapshot is stale.
        if (
          Number.isFinite(previousUpdatedAt) &&
          (
            !Number.isFinite(incomingUpdatedAt) ||
            previousUpdatedAt > incomingUpdatedAt
          )
        ) {
          continue;
        }

        merged.set(id, message);
      }

      await writeCachedMessages(key, Array.from(merged.values()));
    });
  } catch (error) {
    console.warn('[ChatCache] Could not save messages:', error);
  }
}

export async function replaceCachedMessages(
  userId: string,
  conversationId: string,
  messages: Message[]
): Promise<void> {
  const key = messagesKey(userId, conversationId);

  try {
    await withMessageCacheLock(key, () =>
      writeCachedMessages(key, messages)
    );
  } catch (error) {
    console.warn('[ChatCache] Could not replace cached messages:', error);
  }
}

export async function reconcileCachedMessages(
  userId: string,
  conversationId: string,
  serverMessages: Message[],
  syncStartedAt = 0
): Promise<Message[]> {
  const key = messagesKey(userId, conversationId);

  return withMessageCacheLock(key, async () => {
    // Read and merge while holding the same lock used by socket and UI writes.
    const cached = await getCachedMessages(userId, conversationId);
    const merged = new Map<string, Message>();

    for (const message of serverMessages) {
      const id = String(message?._id || message?.id || '');
      if (id) merged.set(id, message);
    }

    for (const cachedMessage of cached ?? []) {
      const id = String(cachedMessage?._id || cachedMessage?.id || '');
      if (!id) continue;

      const serverMessage = merged.get(id);

      // Replace a locally queued message when its server copy arrives.
      if (
        cachedMessage.pendingDelivery &&
        cachedMessage.clientMessageId &&
        serverMessages.some(message =>
          message.clientMessageId === cachedMessage.clientMessageId
        )
      ) continue;

      // Pending offline sends must survive history refreshes.
      if (cachedMessage.pendingDelivery) {
        merged.set(id, cachedMessage);
        continue;
      }

      if (
        cachedMessage.isDeleted ||
        (cachedMessage.locallyDeletedFor || []).includes(userId)
      ) {
        merged.set(id, cachedMessage);
        continue;
      }

      if (!serverMessage) {
        const cachedCreatedAt = Date.parse(cachedMessage.createdAt || '');

        // This message may have arrived after the server history request began.
        if (
          syncStartedAt > 0 &&
          Number.isFinite(cachedCreatedAt) &&
          cachedCreatedAt >= syncStartedAt
        ) {
          merged.set(id, cachedMessage);
          continue;
        }

        merged.set(id, {
          ...cachedMessage,
          isDeleted: true,
          content: '',
          attachment: null,
          attachmentUrl: null,
          mediaUrl: null,
        });
        continue;
      }

      const cachedUpdatedAt = Date.parse(cachedMessage.updatedAt || '');
      const serverUpdatedAt = Date.parse(serverMessage.updatedAt || '');

      if (
        Number.isFinite(cachedUpdatedAt) &&
        Number.isFinite(serverUpdatedAt) &&
        cachedUpdatedAt > serverUpdatedAt
      ) {
        merged.set(id, cachedMessage);
      }
    }

    const result = Array.from(merged.values()).sort((a, b) => {
      const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
      const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
      if (aTime !== bTime) return aTime - bTime;
      return String(a._id || a.id).localeCompare(String(b._id || b.id));
    });

    try {
      await writeCachedMessages(key, result);
    } catch (error) {
      console.warn('[ChatCache] Could not persist reconciled history:', error);
    }

    return result;
  });
}

export async function syncCachedMessage(
  userId: string,
  conversationId: string,
  update:
    | { type: 'upsert'; message: Message }
    | { type: 'deleted'; messageId: string }
    | { type: 'deletedForMe'; messageId: string; userId: string }
): Promise<void> {
  const key = messagesKey(userId, conversationId);

  try {
    await withMessageCacheLock(key, async () => {
      // Never create a partial offline history from one socket event.
      const cached = await getCachedMessages(userId, conversationId);
      if (cached === null) return;

      let next: Message[];

      if (update.type === 'upsert') {
        const id = String(update.message?._id || update.message?.id || '');
        if (!id) return;

        const index = cached.findIndex(message =>
          String(message?._id || message?.id || '') === id
        );

        next = index >= 0
          ? cached.map((message, i) => i === index ? update.message : message)
          : [...cached, update.message];
      } else {
        const id = String(update.messageId || '');
        if (!id) return;

        next = cached.map(message => {
          if (String(message?._id || message?.id || '') !== id) return message;

          if (update.type === 'deletedForMe') {
            return {
              ...message,
              locallyDeletedFor: Array.from(new Set([
                ...(message.deletedFor || []),
                update.userId,
              ])),
              content: '',
              attachment: null,
              attachmentUrl: null,
              mediaUrl: null,
            };
          }

          return {
            ...message,
            isDeleted: true,
            content: '',
            attachment: null,
            attachmentUrl: null,
            mediaUrl: null,
          };
        });
      }

      await writeCachedMessages(key, next);
    });
  } catch (error) {
    console.warn('[ChatCache] Could not sync cached message:', error);
  }
}

export async function removeCachedMessage(
  userId: string,
  conversationId: string,
  messageId: string
): Promise<void> {
  const key = messagesKey(userId, conversationId);

  try {
    await withMessageCacheLock(key, async () => {
      const cached = await getCachedMessages(userId, conversationId);
      if (cached === null) return;

      const remaining = cached.filter(message =>
        String(message?._id || message?.id || '') !== messageId
      );

      await writeCachedMessages(key, remaining);
    });
  } catch (error) {
    console.warn('[ChatCache] Could not remove message:', error);
  }
}
