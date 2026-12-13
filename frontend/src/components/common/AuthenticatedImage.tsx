import React, { useEffect, useState } from 'react';
import {
  Image,
  type ImageProps,
  type ImageStyle,
  type StyleProp,
} from 'react-native';
import { getAuthTokenForMedia, getMediaUrl } from '../../services/api';
import {
  cacheChatMedia,
  getCachedChatMediaUri,
} from '../../services/chat-media-cache.service';

type Props = {
  uri?: string | null;
  style?: StyleProp<ImageStyle>;
  resizeMode?: ImageProps['resizeMode'];
  onError?: ImageProps['onError'];
  accessibilityLabel?: string;
  cacheUserId?: string | null;
};

export default function AuthenticatedImage({
  uri,
  style,
  resizeMode = 'cover',
  onError,
  accessibilityLabel,
  cacheUserId,
}: Props) {
  const [token, setToken] = useState<string | null>(null);
  const [tokenReady, setTokenReady] = useState(false);
  const [cachedMedia, setCachedMedia] = useState<{
    remoteUri: string;
    localUri: string;
  } | null>(null);

  const resolvedUri = getMediaUrl(uri);
  const requiresAuth = Boolean(
    resolvedUri && resolvedUri.includes('/api/users/media/')
  );

  useEffect(() => {
    let active = true;

    if (!requiresAuth) {
      setToken(null);
      setTokenReady(true);
      return () => {
        active = false;
      };
    }

    setTokenReady(false);
    getAuthTokenForMedia()
      .then(value => {
        if (active) {
          setToken(value);
          setTokenReady(true);
        }
      })
      .catch(() => {
        if (active) {
          setToken(null);
          setTokenReady(true);
        }
      });

    return () => {
      active = false;
    };
  }, [requiresAuth, resolvedUri]);

  useEffect(() => {
    let active = true;

    setCachedMedia(null);

    const accountId = typeof cacheUserId === 'string' ? cacheUserId : '';
    const mediaUri = typeof resolvedUri === 'string' ? resolvedUri : '';

    if (!accountId || !mediaUri) {
      return () => {
        active = false;
      };
    }

    async function loadCachedMedia() {
      const existingUri = await getCachedChatMediaUri(
        accountId,
        mediaUri
      );

      if (!active) return;

      if (existingUri) {
        setCachedMedia({
          remoteUri: mediaUri,
          localUri: existingUri,
        });
        return;
      }

      const downloadedUri = await cacheChatMedia(
        accountId,
        mediaUri
      );

      if (active && downloadedUri) {
        setCachedMedia({
          remoteUri: mediaUri,
          localUri: downloadedUri,
        });
      }
    }

    void loadCachedMedia().catch(error => {
      console.warn('[AuthenticatedImage] Offline cache failed:', error);
    });

    return () => {
      active = false;
    };
  }, [cacheUserId, resolvedUri]);

  const hasCachedMedia = cachedMedia?.remoteUri === resolvedUri;

  if (
    !resolvedUri ||
    !tokenReady ||
    (requiresAuth && !token && !hasCachedMedia)
  ) {
    return null;
  }

  const imageUri = hasCachedMedia
    ? cachedMedia.localUri
    : resolvedUri;

  return (
    <Image
      source={{
        uri: imageUri,
        ...(imageUri === resolvedUri && requiresAuth && token
          ? { headers: { Authorization: `Bearer ${token}` } }
          : {}),
      }}
      style={style}
      resizeMode={resizeMode}
      onError={onError}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
