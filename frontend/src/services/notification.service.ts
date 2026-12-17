import { api } from './api';

export interface AppNotification {
  _id: string;
  type: string;
  content: string;
  isRead: boolean;
  actionTaken?: boolean;
  electionId?: string;
  eventId?: string;
  eventTitle?: string;
  eventThumbnailUrl?: string;
  eventAction?: 'invitation' | 'updated' | 'reminder' | 'ended';
  eventStartAt?: string;
  eventEndAt?: string;
  academicCampaignType?: 'semester_completion' | 'semester_commencement';
  academicYear?: string;
  semesterNumber?: number;
  yearOfStudy?: string;
  isFinalSemester?: boolean;
  academicPeriodKey?: string;
  callId?: string;
  postId?: string;
  discussionId?: string;
  discussionKind?: 'comment' | 'challenge';
  parentDiscussionId?: string;
  createdAt: string;
  relatedConversation?: string | { _id: string };
  sender?: {
    _id: string;
    username?: string;
    displayName?: string;
    avatarUrl?: string;
  } | null;
}

export async function fetchMyNotifications(): Promise<{
  notifications: AppNotification[];
  unreadCount: number;
}> {
  const { data } = await api.get('/notifications');
  return {
    notifications: Array.isArray(data.notifications) ? data.notifications : [],
    unreadCount: Number(data.unreadCount || 0),
  };
}

export interface AcademicCampaign {
  type: 'semester_completion' | 'semester_commencement';
  academicYear: string;
  semesterNumber: number;
  yearOfStudy: string;
  isFinalSemester?: boolean;
  academicPeriodKey: string;
  content: string;
  isRead: boolean;
  createdAt: string;
}

export async function fetchAcademicCampaign(
  notificationId: string
): Promise<AcademicCampaign> {
  if (!/^[a-f0-9]{24}$/i.test(notificationId)) {
    throw new Error('Invalid academic campaign notification ID.');
  }
  const { data } = await api.get(
    `/notifications/campaign/${notificationId}`
  );
  return data.campaign as AcademicCampaign;
}

export async function markNotificationRead(id: string): Promise<void> {
  await api.patch(`/notifications/${id}/read`);
}

export async function markAllNotificationsRead(): Promise<void> {
  await api.patch('/notifications/read-all');
}

export async function deleteNotification(id: string): Promise<void> {
  await api.delete(`/notifications/${id}`);
}

export async function respondToElectionInvitation(
  notificationId: string,
  decision: 'register' | 'not_interested'
): Promise<void> {
  await api.post(`/notifications/${notificationId}/election-response`, {
    decision,
  });
}

export async function muteUser(userId: string): Promise<void> {
  await api.post(`/users/mute/${userId}`);
}

export async function unmuteUser(userId: string): Promise<void> {
  await api.delete(`/users/mute/${userId}`);
}

export async function acceptPeerRequest(userId: string): Promise<void> {
  await api.post(`/users/peers/requests/${userId}/accept`);
}

export async function rejectPeerRequest(userId: string): Promise<void> {
  await api.post(`/users/peers/requests/${userId}/reject`);
}
