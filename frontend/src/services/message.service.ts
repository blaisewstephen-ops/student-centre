import { api } from './api';
import { Message } from '../types/models';
import { normalizeUser } from '../utils/normalize';

function normalizeMessage(raw: any): Message {
  const id = String(raw._id ?? raw.id ?? '');
  return {
    ...raw,
    id,
    _id: id,
    sender: normalizeUser(raw.sender),
    replyTo: raw.replyTo && typeof raw.replyTo === 'object'
      ? {
          id: raw.replyTo._id ?? raw.replyTo.id,
          content: raw.replyTo.content,
          sender: raw.replyTo.sender
            ? normalizeUser(raw.replyTo.sender)
            : ({ id: '', username: '', displayName: '' } as any),
        }
      : null,
  };
}

export async function fetchMessages(
  conversationId: string,
  before?: string,
  limit = 100
): Promise<Message[]> {
  const { data } = await api.get<{ messages: any[] }>(
    `/messages/${conversationId}`,
    { params: { limit, ...(before ? { before } : {}) } }
  );
  return data.messages.map(normalizeMessage);
}

export async function fetchAllMessages(
  conversationId: string
): Promise<Message[]> {
  const pageSize = 100;
  const pages: Message[][] = [];
  let before: string | undefined;

  while (true) {
    const page = await fetchMessages(conversationId, before, pageSize);
    if (page.length === 0) break;

    pages.push(page);

    if (page.length < pageSize) break;

    const oldestMessage = page[0];
    const cursor = String(oldestMessage?._id || oldestMessage?.id || '');

    if (!cursor || cursor === before) {
      throw new Error('Message history pagination did not advance.');
    }

    before = cursor;
  }

  return pages.reverse().flat();
}

export async function markConversationRead(conversationId: string): Promise<void> {
  await api.patch(`/messages/${conversationId}/read`);
}

export { normalizeMessage };
