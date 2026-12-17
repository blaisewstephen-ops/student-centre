import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { getResourceDownloadUrl } from './resource.service';
import { api, API_BASE_URL, getAuthTokenForMedia, getMediaUrl } from './api';

const STORAGE_KEY = '@students_centre/downloads_v2';

export interface DownloadedResource {
  resourceId: string;
  title: string;
  courseUnit: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  type: 'document' | 'image' | 'video' | 'audio';
  localUri: string;
  downloadedAt: string;
}

export interface SaveDownloadInput {
  resourceId: string;
  title: string;
  courseUnit: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  type: 'document' | 'image' | 'video' | 'audio';
}

function safeName(value: string): string {
  return value
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 100) || 'resource';
}

function requireUserId(userId: string): string {
  const id = userId?.trim();
  if (!id) {
    throw new Error('Please sign in to access your downloads.');
  }
  return id;
}

function accountStorageKey(userId: string): string {
  return `${STORAGE_KEY}:${encodeURIComponent(requireUserId(userId))}`;
}

function accountDownloadsDirectory(userId: string): string {
  return `${FileSystem.documentDirectory}Downloads/accounts/${encodeURIComponent(requireUserId(userId))}/`;
}

async function readIndex(userId: string): Promise<DownloadedResource[]> {
  const raw = await AsyncStorage.getItem(accountStorageKey(userId));
  if (!raw) return [];

  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeIndex(
  userId: string,
  items: DownloadedResource[]
): Promise<void> {
  await AsyncStorage.setItem(
    accountStorageKey(userId),
    JSON.stringify(items)
  );
}

export async function getDownloadedResources(
  userId: string
): Promise<DownloadedResource[]> {
  const accountId = requireUserId(userId);
  const items = await readIndex(accountId);
  const existing: DownloadedResource[] = [];

  for (const item of items) {
    const info = await FileSystem.getInfoAsync(item.localUri);
    if (info.exists) existing.push(item);
  }

  if (existing.length !== items.length) {
    await writeIndex(accountId, existing);
  }

  return existing.sort(
    (a, b) =>
      new Date(b.downloadedAt).getTime() -
      new Date(a.downloadedAt).getTime()
  );
}

export async function isResourceDownloaded(
  userId: string,
  resourceId: string
): Promise<boolean> {
  const items = await getDownloadedResources(userId);
  return items.some(item => item.resourceId === resourceId);
}

export async function saveResourceOffline(
  userId: string,
  input: SaveDownloadInput
): Promise<{ resource: DownloadedResource; alreadyDownloaded: boolean }> {
  const accountId = requireUserId(userId);

  if (!FileSystem.documentDirectory) {
    throw new Error('Private app storage is unavailable.');
  }

  if (!input.resourceId || !input.courseUnit) {
    throw new Error('The resource ID or course unit is missing.');
  }

  const current = await readIndex(accountId);
  const previous = current.find(
    item => item.resourceId === input.resourceId
  );

  if (previous) {
    const info = await FileSystem.getInfoAsync(previous.localUri);
    if (info.exists) {
      return { resource: previous, alreadyDownloaded: true };
    }
  }

  const unitFolder = safeName(input.courseUnit);
  const directory =
    `${accountDownloadsDirectory(accountId)}${unitFolder}/`;

  await FileSystem.makeDirectoryAsync(directory, {
    intermediates: true,
  });

  const fileName = safeName(input.fileName || 'resource');
  const destination =
    `${directory}${safeName(input.resourceId)}_${fileName}`;

  const downloadUrl = await getResourceDownloadUrl(input.resourceId);
  const result = await FileSystem.downloadAsync(
    downloadUrl,
    destination
  );

  if (result.status < 200 || result.status >= 300) {
    await FileSystem.deleteAsync(destination, { idempotent: true });
    throw new Error(`Download failed (HTTP ${result.status}).`);
  }

  const info = await FileSystem.getInfoAsync(result.uri);
  if (!info.exists) {
    throw new Error('The downloaded file could not be found.');
  }

  const saved: DownloadedResource = {
    resourceId: input.resourceId,
    title: input.title,
    courseUnit: input.courseUnit,
    fileName: input.fileName || fileName,
    mimeType: input.mimeType,
    fileSize: info.size ?? input.fileSize,
    type: input.type,
    localUri: result.uri,
    downloadedAt: new Date().toISOString(),
  };

  const updated = current.filter(
    item => item.resourceId !== input.resourceId
  );
  updated.unshift(saved);
  await writeIndex(accountId, updated);

  return { resource: saved, alreadyDownloaded: false };
}



/**
 * Saves a Home post document into the same account-scoped Downloads index
 * used by Profile > Downloads. This deliberately does not use the Library
 * resource download endpoint.
 */
export async function savePostDocumentOffline(
  userId: string,
  input: SaveDownloadInput,
  sourceUri: string
): Promise<{ resource: DownloadedResource; alreadyDownloaded: boolean }> {
  const accountId = requireUserId(userId);

  if (!FileSystem.documentDirectory) {
    throw new Error('Private app storage is unavailable.');
  }
  if (!input.resourceId || !input.courseUnit || !sourceUri) {
    throw new Error('The post document or course unit is missing.');
  }

  const current = await readIndex(accountId);
  const previous = current.find(item => item.resourceId === input.resourceId);

  if (previous) {
    const info = await FileSystem.getInfoAsync(previous.localUri);
    if (info.exists) {
      return { resource: previous, alreadyDownloaded: true };
    }
  }

  const directory =
    `${accountDownloadsDirectory(accountId)}${safeName(input.courseUnit)}/`;

  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });

  const fileName = safeName(input.fileName || 'document');
  const destination =
    `${directory}${safeName(input.resourceId)}_${fileName}`;

  const downloadUrl = getMediaUrl(sourceUri);
  if (!downloadUrl || !/^https?:\/\//i.test(downloadUrl)) {
    throw new Error('The document address is invalid.');
  }

  const token = new URL(downloadUrl).origin === new URL(API_BASE_URL).origin
    ? await getAuthTokenForMedia()
    : null;

  const result = await FileSystem.downloadAsync(
    downloadUrl,
    destination,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} }
  );

  if (result.status < 200 || result.status >= 300) {
    await FileSystem.deleteAsync(destination, { idempotent: true });
    throw new Error(`Document download failed (HTTP ${result.status}).`);
  }

  const info = await FileSystem.getInfoAsync(result.uri);
  if (!info.exists) {
    throw new Error('The downloaded document could not be found.');
  }

  const saved: DownloadedResource = {
    ...input,
    localUri: result.uri,
    fileSize: info.size ?? input.fileSize,
    downloadedAt: new Date().toISOString(),
  };

  const updated = current.filter(item => item.resourceId !== input.resourceId);
  updated.unshift(saved);
  await writeIndex(accountId, updated);

  return { resource: saved, alreadyDownloaded: false };
}

export async function removeDownloadedResource(
  userId: string,
  resourceId: string
): Promise<void> {
  const accountId = requireUserId(userId);
  const current = await readIndex(accountId);
  const targets = current.filter(item => item.resourceId === resourceId);
  const accountDirectory = accountDownloadsDirectory(accountId);
  const nativeDirectoryMarker =
    '/Android/data/com.blaisestephen.studentcentre/files/Download/';
  const nativePrefix =
    `${safeName(accountId)}_${safeName(resourceId)}_`;
  const deletedUris = new Set<string>();

  for (const target of targets) {
    if (deletedUris.has(target.localUri)) continue;
    deletedUris.add(target.localUri);

    const decodedUri = decodeURIComponent(target.localUri);
    const nativeFileName = decodedUri.split('/').pop() || '';
    const belongsToNativeDownload =
      target.localUri.startsWith('file://') &&
      decodedUri.includes(nativeDirectoryMarker) &&
      nativeFileName.startsWith(nativePrefix);

    if (belongsToNativeDownload) {
      const removed = await nativeBridge().deleteLegacyFile(
        accountId,
        resourceId,
        target.fileName
      );
      if (!removed) {
        throw new Error('Android could not remove the legacy downloaded file.');
      }
    } else if (target.localUri.startsWith(accountDirectory)) {
      await FileSystem.deleteAsync(target.localUri, {
        idempotent: true,
      });
    } else {
      throw new Error('The file does not belong to this account.');
    }
  }

  await writeIndex(
    accountId,
    current.filter(item => item.resourceId !== resourceId)
  );
}


interface NativeDownloadBridge {
  enqueueDownload(
    url: string,
    title: string,
    resourceId: string,
    userId: string,
    fileName: string,
    mimeType: string
  ): Promise<number>;
  getDownloadStatus(downloadId: number): Promise<{
    status: 'pending' | 'running' | 'paused' | 'successful' | 'failed' | 'unknown';
    statusCode: number;
    bytesDownloaded: number;
    totalBytes: number;
    reason: number;
    localUri?: string | null;
    title?: string | null;
  } | null>;
  removeDownload(downloadId: number): Promise<boolean>;
  deleteLegacyFile(
    userId: string,
    resourceId: string,
    fileName: string
  ): Promise<boolean>;
}

interface PendingNativeDownload {
  downloadId: number;
  input: SaveDownloadInput;
  createdAt: string;
}

export interface NativeDownloadSyncResult {
  completed: DownloadedResource[];
  paused: SaveDownloadInput[];
  failed: SaveDownloadInput[];
}

function nativeBridge(): NativeDownloadBridge {
  const bridge = NativeModules.NativeDownload as NativeDownloadBridge | undefined;
  if (!bridge) {
    throw new Error('The Android download service is unavailable. Install the latest development build.');
  }
  return bridge;
}

function pendingDownloadsKey(userId: string): string {
  return `@students_centre/native_downloads_v1:${encodeURIComponent(requireUserId(userId))}`;
}

async function readPendingDownloads(userId: string): Promise<PendingNativeDownload[]> {
  const raw = await AsyncStorage.getItem(pendingDownloadsKey(userId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writePendingDownloads(
  userId: string,
  items: PendingNativeDownload[]
): Promise<void> {
  await AsyncStorage.setItem(pendingDownloadsKey(userId), JSON.stringify(items));
}

export async function startNativeResourceDownload(
  userId: string,
  input: SaveDownloadInput
): Promise<{
  alreadyDownloaded: boolean;
  alreadyInProgress: boolean;
  downloadId?: number;
}> {
  const accountId = requireUserId(userId);

  if (Platform.OS !== 'android') {
    throw new Error('Native background downloads are only available on Android.');
  }

  const existing = await getDownloadedResources(accountId);
  if (existing.some(item => item.resourceId === input.resourceId)) {
    return { alreadyDownloaded: true, alreadyInProgress: false };
  }

  const pending = await readPendingDownloads(accountId);
  const current = pending.find(item => item.input.resourceId === input.resourceId);
  if (current) {
    return {
      alreadyDownloaded: false,
      alreadyInProgress: true,
      downloadId: current.downloadId,
    };
  }

  const url = await getResourceDownloadUrl(input.resourceId);
  const downloadId = await nativeBridge().enqueueDownload(
    url,
    input.title,
    input.resourceId,
    accountId,
    input.fileName || input.title,
    input.mimeType || 'application/octet-stream'
  );

  pending.push({
    downloadId,
    input,
    createdAt: new Date().toISOString(),
  });

  try {
    await writePendingDownloads(accountId, pending);
  } catch (error) {
    try {
      await nativeBridge().removeDownload(downloadId);
    } catch {
      // Preserve the original storage error.
    }
    throw error;
  }

  return {
    alreadyDownloaded: false,
    alreadyInProgress: false,
    downloadId,
  };
}

export async function syncNativeDownloads(
  userId: string
): Promise<NativeDownloadSyncResult> {
  const accountId = requireUserId(userId);
  const bridge = nativeBridge();
  const pending = await readPendingDownloads(accountId);
  const remaining: PendingNativeDownload[] = [];
  const completed: DownloadedResource[] = [];
  const paused: SaveDownloadInput[] = [];
  const failed: SaveDownloadInput[] = [];
  let savedItems = await readIndex(accountId);

  for (const entry of pending) {
    let status;
    try {
      status = await bridge.getDownloadStatus(entry.downloadId);
    } catch {
      remaining.push(entry);
      continue;
    }

    if (!status) {
      failed.push(entry.input);
      continue;
    }

    if (status.status === 'pending' || status.status === 'running') {
      remaining.push(entry);
      continue;
    }

    if (status.status === 'paused') {
      paused.push(entry.input);
      remaining.push(entry);
      continue;
    }

    if (status.status === 'failed') {
      failed.push(entry.input);
      try {
        await bridge.removeDownload(entry.downloadId);
      } catch {
        // The failed record is no longer needed by the app index.
      }
      continue;
    }

    if (status.status !== 'successful' || !status.localUri) {
      remaining.push(entry);
      continue;
    }

    try {
      const info = await FileSystem.getInfoAsync(status.localUri);
      if (!info.exists) {
        remaining.push(entry);
        continue;
      }

      const saved: DownloadedResource = {
        resourceId: entry.input.resourceId,
        title: entry.input.title,
        courseUnit: entry.input.courseUnit,
        fileName: entry.input.fileName,
        mimeType: entry.input.mimeType,
        fileSize: info.size ?? status.bytesDownloaded ?? entry.input.fileSize,
        type: entry.input.type,
        localUri: status.localUri,
        downloadedAt: new Date().toISOString(),
      };

      savedItems = savedItems.filter(
        item => item.resourceId !== saved.resourceId
      );
      savedItems.unshift(saved);
      completed.push(saved);
    } catch {
      remaining.push(entry);
    }
  }

  await writeIndex(accountId, savedItems);
  await writePendingDownloads(accountId, remaining);

  return { completed, paused, failed };
}


interface FocusDownloadAssignment {
  messageId: string;
  conversationId: string;
  senderId: string;
  attachmentType?: string;
  attachmentName?: string;
  attachmentMimeType?: string;
  attachmentExtension?: string;
  courseUnit: string;
  assignedAt: string;
}

export async function syncFocusDownloads(
  userId: string
): Promise<{ saved: number; alreadySaved: number; failed: number }> {
  const accountId = requireUserId(userId);

  if (!FileSystem.documentDirectory) {
    throw new Error('Private app storage is unavailable.');
  }

  const response = await api.get<{ assignments: FocusDownloadAssignment[] }>(
    '/focus/downloads'
  );

  const assignments = Array.isArray(response.data?.assignments)
    ? response.data.assignments
    : [];

  let current = await readIndex(accountId);
  let saved = 0;
  let alreadySaved = 0;
  let failed = 0;

  for (const assignment of assignments) {
    try {
      if (!assignment.messageId || !assignment.courseUnit) {
        failed++;
        continue;
      }

      const resourceId =
        `focus-${assignment.messageId}-${safeName(assignment.courseUnit)}`;

      const previous = current.find(item => item.resourceId === resourceId);
      if (previous) {
        const previousInfo = await FileSystem.getInfoAsync(previous.localUri);
        if (previousInfo.exists) {
          alreadySaved++;
          continue;
        }
        current = current.filter(item => item.resourceId !== resourceId);
      }

      const originalName = assignment.attachmentName ||
        `attachment${assignment.attachmentExtension ? `.${assignment.attachmentExtension.replace(/^\./, '')}` : ''}`;

      const fileName = safeName(originalName);
      const directory =
        `${accountDownloadsDirectory(accountId)}${safeName(assignment.courseUnit)}/`;

      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });

      const destination = `${directory}${safeName(resourceId)}_${fileName}`;
      const url =
        `${API_BASE_URL}/focus/downloads/${encodeURIComponent(assignment.messageId)}/file`;

      let token = await getAuthTokenForMedia();
      if (!token) {
        failed++;
        continue;
      }

      let result = await FileSystem.downloadAsync(url, destination, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (result.status === 401) {
        token = await getAuthTokenForMedia(true);
        if (token) {
          await FileSystem.deleteAsync(destination, { idempotent: true });
          result = await FileSystem.downloadAsync(url, destination, {
            headers: { Authorization: `Bearer ${token}` },
          });
        }
      }

      if (result.status < 200 || result.status >= 300) {
        await FileSystem.deleteAsync(destination, { idempotent: true });
        failed++;
        continue;
      }

      const info = await FileSystem.getInfoAsync(result.uri);
      if (!info.exists) {
        failed++;
        continue;
      }

      const mimeType = assignment.attachmentMimeType || 'application/octet-stream';
      const lowerMime = mimeType.toLowerCase();
      const lowerName = originalName.toLowerCase();
      const isAudio =
        lowerMime.startsWith('audio/') ||
        /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|amr|3gp)$/i.test(lowerName);
      const type: DownloadedResource['type'] =
        lowerMime.startsWith('image/') ? 'image' :
        lowerMime.startsWith('video/') ? 'video' :
        isAudio ? 'audio' : 'document';

      const item: DownloadedResource = {
        resourceId,
        title: originalName,
        courseUnit: assignment.courseUnit,
        fileName: originalName,
        mimeType,
        fileSize: info.size ?? 0,
        type,
        localUri: result.uri,
        downloadedAt: assignment.assignedAt || new Date().toISOString(),
      };

      current = current.filter(existing => existing.resourceId !== resourceId);
      current.unshift(item);
      await writeIndex(accountId, current);
      saved++;
    } catch (error) {
      console.warn('[Downloads] Focus attachment sync failed:', error);
      failed++;
    }
  }

  return { saved, alreadySaved, failed };
}
