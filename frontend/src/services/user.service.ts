import { api } from './api';
import { User, UserPreferences } from '../types/models';

// Backend sends _id; normalize to id for consistent frontend usage
import { normalizeUser } from '../utils/normalize';

export interface VisitorAcademicProfile {
  country: string;
  institution: string;
  institutionCategory?: string;
  levelOfStudy: string;
  yearOfStudy: string;
  program: string;
  subjectCombinations?: string[];
}

export interface VisitorProfile {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
  coverImageUrl?: string | null;
  bio?: string | null;
  quote: string;
  preferences: UserPreferences;
  academicProfile: VisitorAcademicProfile | null;
}

export async function fetchVisitorProfile(userId: string): Promise<VisitorProfile> {
  const { data } = await api.get<{
    user: Omit<VisitorProfile, 'academicProfile'>;
    academicProfile: VisitorAcademicProfile | null;
  }>(`/users/${userId}`);

  return {
    ...data.user,
    preferences: {
      favoriteBooks: data.user.preferences?.favoriteBooks || [],
      academicAssociations: data.user.preferences?.academicAssociations || [],
      technologyInterests: data.user.preferences?.technologyInterests || [],
    },
    academicProfile: data.academicProfile || null,
  };
}

export async function fetchUserDirectory(): Promise<User[]> {
  const { data } = await api.get<{ users: any[] }>('/users/directory');
  return data.users.map(normalizeUser);
}


export interface UserPage {
  users: User[];
  nextOffset: number;
  hasMore: boolean;
}

export async function fetchUserDirectoryPage(offset = 0): Promise<UserPage> {
  const { data } = await api.get<{
    users: any[];
    nextOffset: number;
    hasMore: boolean;
  }>('/users/directory', {
    params: { offset, limit: 20 },
  });

  return {
    users: data.users.map(normalizeUser),
    nextOffset: data.nextOffset,
    hasMore: data.hasMore,
  };
}

export async function fetchMyPeersPage(offset = 0): Promise<UserPage> {
  const { data } = await api.get<{
    users: any[];
    nextOffset: number;
    hasMore: boolean;
  }>('/users/peers', {
    params: { offset, limit: 20 },
  });

  return {
    users: data.users.map(normalizeUser),
    nextOffset: data.nextOffset,
    hasMore: data.hasMore,
  };
}

export async function searchUsers(query: string): Promise<User[]> {
  const { data } = await api.get<{ users: any[] }>('/users/search', {
    params: { q: query },
  });
  return data.users.map(normalizeUser);
}

export async function fetchUserProfile(userId: string): Promise<User> {
  const { data } = await api.get<{ user: any }>(`/users/${userId}`);
  return normalizeUser(data.user);
}

export async function updateOwnProfile(updates: {
  displayName?: string;
  bio?: string;
  avatarUrl?: string;
}): Promise<User> {
  const { data } = await api.patch<{ user: any }>('/users/me', updates);
  return normalizeUser(data.user);
}

export async function fetchMyPeers(): Promise<User[]> {
  const { data } = await api.get<{ users: any[] }>('/users/peers');
  return data.users.map(normalizeUser);
}

export async function fetchMyPeerRequests(): Promise<string[]> {
  const { data } = await api.get<{ userIds: string[] }>('/users/peers/requests');
  return data.userIds;
}

export async function requestPeer(userId: string): Promise<void> {
  await api.post(`/users/peers/${userId}`);
}

export async function cancelPeerRequest(userId: string): Promise<void> {
  await api.delete(`/users/peers/${userId}`);
}
