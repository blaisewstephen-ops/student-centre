import * as FileSystem from 'expo-file-system/legacy';
import {
  getAuthTokenForMedia,
  getMediaUrl,
  SERVER_BASE_URL,
} from './api';

type ChatMediaOptions = {
  fileName?: string | null;
  mimeType?: string | null;
};

const inFlightDownloads = new Map<string, Promise<string | null>>();

function requireUserId(userId: string): string {
  const id = userId?.trim();
  if (!id) {
    throw new Error('A signed-in user is required to cache chat media.');
  }
  return id;
}

function accountDirectory(userId: string): string {
  return `${FileSystem.documentDirectory}ChatMedia/accounts/${encodeURIComponent(
    requireUserId(userId)
  )}/`;
}

// Two independent 32-bit hashes reduce the chance of filename collisions.
function hashUrl(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x45d9f3b;

  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x27d4eb2d);
  }

  return `${(first >>> 0).toString(16)}${(second >>> 0).toString(16)}`;
}

function safeExtension(value: string): string | null {
  const cleaned = value.trim().toLowerCase().replace(/^\./, '');
  return /^[a-z0-9]{1,8}$/.test(cleaned) ? cleaned : null;
}

function getFileExtension(
  url: string,
  options: ChatMediaOptions
): string {
  const name = options.fileName?.trim() || '';

  const nameMatch = name.match(/\.([a-z0-9]{1,8})$/i);
  const urlMatch = (() => {
    try {
      return new URL(url).pathname.match(/\.([a-z0-9]{1,8})$/i);
    } catch {
      return null;
    }
  })();

  const fromName = nameMatch ? safeExtension(nameMatch[1]) : null;
  const fromUrl = urlMatch ? safeExtension(urlMatch[1]) : null;

  if (fromName) return fromName;

  const mime = (options.mimeType || '').toLowerCase().split(';')[0].trim();
  const mimeExtensions: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/avif': 'avif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/m4a': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/wave': 'wav',
    'audio/x-wav': 'wav',
    'audio/3gpp': '3gp',
    'audio/amr': 'amr',
    'audio/flac': 'flac',
    'audio/x-flac': 'flac',
    'application/pdf': 'pdf',
  };

  if (mimeExtensions[mime]) return mimeExtensions[mime];
  if (fromUrl) return fromUrl;

  return 'bin';
}

function isValidLocalFile(uri: string): Promise<boolean> {
  return FileSystem.getInfoAsync(uri)
    .then(info => Boolean(info.exists && (!info.size || info.size > 0)))
    .catch(() => false);
}

export async function getCachedChatMediaUri(
  userId: string,
  mediaPath: string | null | undefined,
  options: ChatMediaOptions = {}
): Promise<string | null> {
  if (!FileSystem.documentDirectory) return null;

  const resolvedUrl = getMediaUrl(mediaPath);
  if (!resolvedUrl) return null;

  const extension = getFileExtension(resolvedUrl, options);
  const destination =
    `${accountDirectory(userId)}${hashUrl(resolvedUrl)}.${extension}`;

  return (await isValidLocalFile(destination)) ? destination : null;
}

export async function cacheChatMedia(
  userId: string,
  mediaPath: string | null | undefined,
  options: ChatMediaOptions = {}
): Promise<string | null> {
  if (!FileSystem.documentDirectory) return null;

  let resolvedUrl: string | null;

  try {
    resolvedUrl = getMediaUrl(mediaPath);
    if (!resolvedUrl) return null;

    const parsedUrl = new URL(resolvedUrl);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return null;
    }

    const extension = getFileExtension(resolvedUrl, options);
    const directory = accountDirectory(userId);
    const destination = `${directory}${hashUrl(resolvedUrl)}.${extension}`;

    if (await isValidLocalFile(destination)) return destination;

    const existingDownload = inFlightDownloads.get(destination);
    if (existingDownload) return await existingDownload;

    const downloadTask = (async (): Promise<string | null> => {
      try {
        await FileSystem.makeDirectoryAsync(directory, {
          intermediates: true,
        });

        // Never send the app's bearer token to a third-party media host.
        const backendOrigin = new URL(SERVER_BASE_URL).origin;
        const requiresBackendAuth = parsedUrl.origin === backendOrigin;

        let token = requiresBackendAuth
          ? await getAuthTokenForMedia()
          : null;

        let result = await FileSystem.downloadAsync(
          resolvedUrl,
          destination,
          {
            headers: token
              ? { Authorization: `Bearer ${token}` }
              : {},
          }
        );

        if (result.status === 401 && requiresBackendAuth) {
          token = await getAuthTokenForMedia(true);

          if (token) {
            await FileSystem.deleteAsync(destination, {
              idempotent: true,
            });

            result = await FileSystem.downloadAsync(
              resolvedUrl,
              destination,
              {
                headers: { Authorization: `Bearer ${token}` },
              }
            );
          }
        }

        if (result.status < 200 || result.status >= 300) {
          await FileSystem.deleteAsync(destination, {
            idempotent: true,
          });
          return null;
        }

        const info = await FileSystem.getInfoAsync(result.uri);

        if (!info.exists || !info.size || info.size <= 0) {
          await FileSystem.deleteAsync(destination, {
            idempotent: true,
          });
          return null;
        }

        return result.uri;
      } catch (error) {
        await FileSystem.deleteAsync(destination, {
          idempotent: true,
        }).catch(() => {});
        console.warn('[ChatMediaCache] Media download failed:', error);
        return null;
      }
    })();

    inFlightDownloads.set(destination, downloadTask);

    try {
      return await downloadTask;
    } finally {
      inFlightDownloads.delete(destination);
    }
  } catch (error) {
    console.warn('[ChatMediaCache] Could not cache media:', error);
    return null;
  }
}
