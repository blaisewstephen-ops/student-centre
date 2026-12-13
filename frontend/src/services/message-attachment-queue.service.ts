import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from './api';

export interface PendingMessageAttachment {
  clientMessageId: string;
  conversationId: string;
  localUri: string;
  fileName: string;
  mimeType: string;
  attachmentType: 'image' | 'file' | 'audio';
  queuedAt: number;
  uploadedPath?: string;
}

const queueKey = (userId: string) =>
  `@students_centre/pending_message_attachments_v1:${encodeURIComponent(userId)}`;

const activeFlushes = new Set<string>();

async function readQueue(userId: string): Promise<PendingMessageAttachment[]> {
  const raw = await AsyncStorage.getItem(queueKey(userId));
  if (!raw) return [];

  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    console.warn('[MessageAttachmentQueue] Invalid queue data.');
    return [];
  }
}

async function writeQueue(
  userId: string,
  queue: PendingMessageAttachment[]
): Promise<void> {
  await AsyncStorage.setItem(queueKey(userId), JSON.stringify(queue));
}

export async function getPendingMessageAttachments(
  userId: string
): Promise<PendingMessageAttachment[]> {
  if (!userId) return [];
  return readQueue(userId);
}

export async function queueMessageAttachment(
  userId: string,
  item: PendingMessageAttachment
): Promise<void> {
  if (
    !userId ||
    !item.clientMessageId ||
    !item.conversationId ||
    !item.localUri ||
    !item.fileName ||
    !item.mimeType
  ) {
    throw new Error('Missing attachment queue details.');
  }

  const queue = await readQueue(userId);
  if (queue.some(entry => entry.clientMessageId === item.clientMessageId)) {
    return;
  }

  queue.push(item);
  await writeQueue(userId, queue);
}

export async function removePendingMessageAttachment(
  userId: string,
  clientMessageId: string
): Promise<void> {
  if (!userId || !clientMessageId) return;

  const queue = await readQueue(userId);
  await writeQueue(
    userId,
    queue.filter(entry => entry.clientMessageId !== clientMessageId)
  );
}

async function saveUploadedPath(
  userId: string,
  clientMessageId: string,
  uploadedPath: string
): Promise<void> {
  const queue = await readQueue(userId);
  await writeQueue(
    userId,
    queue.map(item =>
      item.clientMessageId === clientMessageId
        ? { ...item, uploadedPath }
        : item
    )
  );
}

export async function flushPendingMessageAttachments(
  userId: string,
  onSent?: (serverMessage: any) => void,
  onProcessingChange?: (processing: boolean) => void
): Promise<void> {
  if (!userId || activeFlushes.has(userId)) return;

  activeFlushes.add(userId);
  onProcessingChange?.(true);

  try {
    while (true) {
      const queue = await readQueue(userId);
      const item = queue[0];
      if (!item) break;

      let uploadedPath = item.uploadedPath;

      if (!uploadedPath) {
        const formData = new FormData();
        // @ts-ignore React Native FormData file object
        formData.append('file', {
          uri: item.localUri,
          name: item.fileName,
          type: item.mimeType,
        });
        formData.append('conversationId', item.conversationId);

        const uploadResponse = await api.post('/messages/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 30000,
        });

        uploadedPath =
          uploadResponse.data?.url ||
          uploadResponse.data?.mediaUrl ||
          uploadResponse.data?.filePath ||
          uploadResponse.data?.path ||
          uploadResponse.data?.filename;

        if (!uploadedPath) {
          throw new Error('The server did not return an attachment path.');
        }

        await saveUploadedPath(userId, item.clientMessageId, uploadedPath);
      }

      const messageResponse = await api.post('/messages', {
        conversationId: item.conversationId,
        clientMessageId: item.clientMessageId,
        content: '',
        attachmentUrl: uploadedPath,
        attachmentType: item.attachmentType,
        attachmentName: item.fileName,
        attachmentMimeType: item.mimeType,
        attachmentExtension: item.fileName.includes('.')
          ? item.fileName.split('.').pop()?.toLowerCase()
          : undefined,
      }, { timeout: 30000 });

      const serverMessage = messageResponse.data?.message;
      if (!serverMessage) {
        throw new Error('The server did not confirm the sent attachment.');
      }

      await removePendingMessageAttachment(userId, item.clientMessageId);
      onSent?.(serverMessage);
    }
  } catch (error) {
    console.warn('[MessageAttachmentQueue] Send paused; item remains queued:', error);
  } finally {
    activeFlushes.delete(userId);
    onProcessingChange?.(false);
  }
}
