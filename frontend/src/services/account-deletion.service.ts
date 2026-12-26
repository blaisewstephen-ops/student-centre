import { api } from './api';

export async function fetchDeletionStatus(): Promise<string | null> {
  const { data } = await api.get<{ deletionScheduledFor: string | null }>('/users/me/deletion');
  return data.deletionScheduledFor ?? null;
}

export async function requestAccountDeletion(): Promise<string | null> {
  const { data } = await api.post<{ deletionScheduledFor: string | null }>('/users/me/deletion');
  return data.deletionScheduledFor ?? null;
}

export async function withdrawAccountDeletion(): Promise<void> {
  await api.delete('/users/me/deletion');
}
