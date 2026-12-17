import { api } from './api';

export interface CallPersonDto {
  _id?: string;
  id?: string;
  displayName?: string;
  username?: string;
  avatarUrl?: string | null;
}

export interface CallParticipantDto {
  user: string | CallPersonDto;
  status: 'invited' | 'accepted' | 'declined' | 'left';
  joinedAt?: string | null;
}

export interface CallInvitationDto {
  _id: string;
  caller: string | CallPersonDto;
  recipient: string | CallPersonDto;
  participants: CallParticipantDto[];
  callType: 'audio' | 'video';
  status: 'ringing' | 'active' | 'declined' | 'ended' | 'expired';
  expiresAt: string;
  startedAt?: string;
  endedAt?: string;
  createdAt: string;
}

export interface CallAccessTokenDto {
  serverUrl: string;
  token: string;
  callType: 'audio' | 'video';
  expiresIn: number;
}

export async function createCallInvitation(
  recipientId: string,
  callType: 'audio' | 'video'
): Promise<CallInvitationDto> {
  if (!/^[a-f\d]{24}$/i.test(recipientId)) {
    throw new Error('This user does not have a valid account ID for calling.');
  }

  const response = await api.post('/calls', { recipientId, callType });
  return response.data.call as CallInvitationDto;
}

export async function fetchCallInvitation(
  callId: string
): Promise<CallInvitationDto> {
  const response = await api.get(`/calls/${encodeURIComponent(callId)}`);
  return response.data.call as CallInvitationDto;
}

export async function acceptCallInvitation(
  callId: string
): Promise<CallInvitationDto> {
  const response = await api.post(
    `/calls/${encodeURIComponent(callId)}/accept`
  );
  return response.data.call as CallInvitationDto;
}

export async function declineCallInvitation(
  callId: string
): Promise<CallInvitationDto> {
  const response = await api.post(
    `/calls/${encodeURIComponent(callId)}/decline`
  );
  return response.data.call as CallInvitationDto;
}

export async function fetchCallAccessToken(
  callId: string
): Promise<CallAccessTokenDto> {
  const response = await api.post(
    `/calls/${encodeURIComponent(callId)}/token`
  );
  return response.data as CallAccessTokenDto;
}

export async function endCallInvitation(
  callId: string
): Promise<CallInvitationDto> {
  const response = await api.post(
    `/calls/${encodeURIComponent(callId)}/end`
  );
  return response.data.call as CallInvitationDto;
}
