//The ChatModal.tsx file

import React, { useState, useEffect, useRef } from 'react';
import {
  AppState,
  Image,
  View,
  Vibration,
  Text,
  FlatList,
  ScrollView,
  Alert,
  Platform,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  Clipboard,
} from 'react-native';
import { Animated as ReplyAnimated } from 'react-native';
import { FontAwesome5, Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import NetInfo from '@react-native-community/netinfo';
import { Audio } from 'expo-av';
import { playTypingChime } from '../../utils/typingSound';

import { api, getMediaUrl, getAuthTokenForMedia } from '../../services/api';

import { useRoute, useNavigation, RouteProp, useIsFocused } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useKeyboardHandler } from 'react-native-keyboard-controller';
import { colors } from '../../theme/colors';
import { RootStackParamList } from '../../navigation/types';
import { Message, User } from '../../types/models';
import { fetchMessages, fetchAllMessages, markConversationRead, normalizeMessage } from '../../services/message.service';
import {
  getCachedMessages,
  saveCachedMessages,
  reconcileCachedMessages,
  getCachedConversations,
  syncCachedMessage,
} from '../../services/chat-cache.service';
import { queueMessageDelete, flushPendingMessageDeletes } from '../../services/message-delete-queue.service';
import { queueMessageEdit, getPendingMessageEdits, flushPendingMessageEdits } from '../../services/message-edit-queue.service';
import { getPinnedMessage, savePinnedMessage } from '../../services/message-pin.service';
import {
  queueMessageSend,
  getPendingMessageSends,
  flushPendingMessageSends,
} from '../../services/message-send-queue.service';
import {
  cacheChatMedia,
  getCachedChatMediaUri,
} from '../../services/chat-media-cache.service';
import {
  queueMessageAttachment,
  getPendingMessageAttachments,
  flushPendingMessageAttachments,
} from '../../services/message-attachment-queue.service';
import { fetchConversationById } from '../../services/conversation.service';
import { muteUser, unmuteUser } from '../../services/notification.service';
import { createCallInvitation } from '../../services/call.service';
import { useAuth } from '../../context/AuthContext';
import AuthenticatedImage from '../../components/common/AuthenticatedImage';
import DocumentViewer from '../../components/common/DocumentViewer';
import VoiceMessageBubble from '../../components/messages/VoiceMessageBubble';
import { useSocket } from '../../context/SocketContext';

type ChatModalRouteProp = RouteProp<RootStackParamList, 'ChatModal'>;
type NavProp = NativeStackNavigationProp<RootStackParamList, 'ChatModal'>;

type FocusUnit = {
  unit: string;
  unitName: string;
  unitCode?: string;
};

type FocusEvent = FocusUnit & {
  action: 'start' | 'stop';
  createdAt: string;
  createdBy?: string;
};

const TYPING_STOP_DELAY_MS = 2000;

function useGradualKeyboardHeight() {
  const height = useSharedValue(0);

  useKeyboardHandler(
    {
      onMove: (e) => {
        'worklet';
        height.value = e.height;
      },
      onEnd: (e) => {
        'worklet';
        height.value = e.height;
      },
    },
    []
  );

  return height;
}

export default function ChatModal() {
  const route = useRoute<ChatModalRouteProp>();
  const navigation = useNavigation<NavProp>();
  const isFocused = useIsFocused();
  const { conversationName } = route.params;
  const initialParamId = route.params.conversationId;
  const initialParticipantId = route.params.participantId;

  const [activeConversationId, setActiveConversationId] = useState<string>(initialParamId || '');
  const [otherParticipantId, setOtherParticipantId] = useState<string | null>(null);
  const [otherParticipant, setOtherParticipant] = useState<User | null>(null);
  const [isGroupConversation, setIsGroupConversation] = useState(false);
  const [isOtherUserMuted, setIsOtherUserMuted] = useState(false);
  const [isMuteStatusLoading, setIsMuteStatusLoading] = useState(false);
  const [isMuteUpdating, setIsMuteUpdating] = useState(false);
  const [isChatMenuVisible, setIsChatMenuVisible] = useState(false);
  const [isFocusModalVisible, setIsFocusModalVisible] = useState(false);
  const [isFocusLoading, setIsFocusLoading] = useState(false);
  const [sharedFocusUnits, setSharedFocusUnits] = useState<FocusUnit[]>([]);
  const [focusEvents, setFocusEvents] = useState<FocusEvent[]>([]);
  const [focusState, setFocusState] = useState<FocusUnit | null>(null);
  const [focusToastMessage, setFocusToastMessage] = useState('');
  const [focusToastVisible, setFocusToastVisible] = useState(false);
  const focusToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isStartingCall, setIsStartingCall] = useState(false);
  const [callStartError, setCallStartError] = useState('');

  // Image Preview Modal States
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [isPreviewVisible, setIsPreviewVisible] = useState(false);

  const openImagePreview = (url: string) => {
    setPreviewImageUrl(url);
    setIsPreviewVisible(true);
  };

  const closeImagePreview = () => {
    setIsPreviewVisible(false);
    setPreviewImageUrl(null);
  };

  const startOneToOneCall = async (callType: 'audio' | 'video') => {
    if (
      isStartingCall ||
      isGroupConversation ||
      !otherParticipantId ||
      !/^[a-f\d]{24}$/i.test(otherParticipantId)
    ) {
      return;
    }

    setIsStartingCall(true);
    setCallStartError('');
    try {
      const invitation = await createCallInvitation(otherParticipantId, callType);
      navigation.navigate('Call', { callId: invitation._id });
    } catch (error: any) {
      setCallStartError(
        error?.response?.data?.message ||
        error?.message ||
        'Could not start the call. Please try again.'
      );
    } finally {
      setIsStartingCall(false);
    }
  };

  const { user } = useAuth();
  const { socket, isConnected } = useSocket();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useGradualKeyboardHeight();

  const [messages, setMessages] = useState<Message[]>([]);
  const [cachedAttachmentUris, setCachedAttachmentUris] =
    useState<Record<string, string>>({});
  const processedAttachmentCacheKeysRef = useRef<Set<string>>(new Set());
  const inFlightAttachmentCacheKeysRef = useRef<Set<string>>(new Set());
  const hydratedChatCacheKeyRef = useRef<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [chatLoadError, setChatLoadError] = useState(false);
  const [chatRetryCount, setChatRetryCount] = useState(0);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [otherUserTyping, setOtherUserTyping] = useState(false);
  const otherUserTypingRef = useRef(false);
  const [isConversationJoined, setIsConversationJoined] = useState(false);
  const [activeChatUserIds, setActiveChatUserIds] = useState<string[]>([]);
  const [appState, setAppState] = useState(AppState.currentState);

  // Custom Options Modal States
  const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [flashMessageId, setFlashMessageId] = useState<string | null>(null);
  const replyInputRef = useRef<TextInput>(null);
  const replyFlash = useRef(new ReplyAnimated.Value(0)).current;
  const [isActionModalVisible, setIsActionModalVisible] = useState(false);
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);

  function hasBeenReadByOther(message: Message): boolean {
    return (message.readBy || []).some((reader: any) => {
      const readerId = typeof reader === 'string'
        ? reader
        : String(reader?._id ?? reader?.id ?? reader ?? '');
      return !!readerId && readerId !== user?.id;
    });
  }

  function isEditableTextMessage(message: Message): boolean {
    return message.sender?.id === user?.id
      && !message.isDeleted
      && !!message.content?.trim()
      && !message.attachmentUrl
      && !message.mediaUrl
      && !message.attachmentType
      && !message.attachmentName
      && !hasBeenReadByOther(message);
  }

  // Pinned Message States
  const [pinnedMessage, setPinnedMessage] = useState<Message | null>(null);
  const [isPinModalVisible, setIsPinModalVisible] = useState(false);

  // File & Recording States
  const [isUploading, setIsUploading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [meterLevel, setMeterLevel] = useState<number>(-160);
  const [toastMessage, setToastMessage] = useState('');
  const [toastVisible, setToastVisible] = useState(false);
  const attachmentToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Shared in-app document viewer state
  const [documentVisible, setDocumentVisible] = useState(false);
  const [documentSource, setDocumentSource] = useState<{
    uri: string;
    name?: string | null;
    mimeType?: string | null;
    extension?: string | null;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (attachmentToastTimer.current) {
        clearTimeout(attachmentToastTimer.current);
        attachmentToastTimer.current = null;
      }
      if (focusToastTimer.current) {
        clearTimeout(focusToastTimer.current);
        focusToastTimer.current = null;
      }
    };
  }, []);

  const showAttachmentToast = (message: string) => {
    if (attachmentToastTimer.current) {
      clearTimeout(attachmentToastTimer.current);
    }
    setToastMessage(message);
    setToastVisible(true);
    attachmentToastTimer.current = setTimeout(() => {
      setToastVisible(false);
      attachmentToastTimer.current = null;
    }, 3000);
  };

  const showFocusToast = (message: string) => {
    if (focusToastTimer.current) clearTimeout(focusToastTimer.current);
    setFocusToastMessage(message);
    setFocusToastVisible(true);
    focusToastTimer.current = setTimeout(() => {
      setFocusToastVisible(false);
      focusToastTimer.current = null;
    }, 3000);
  };

  const loadFocusState = async (conversationId: string) => {
    const response = await api.get(`/focus/${conversationId}`);
    setFocusState(response.data?.focusState || null);
    setFocusEvents(Array.isArray(response.data?.focusEvents) ? response.data.focusEvents : []);
    setSharedFocusUnits(Array.isArray(response.data?.sharedUnits) ? response.data.sharedUnits : []);
    return response.data;
  };

  const handleOpenFocus = async () => {
    if (!activeConversationId || isGroupConversation || isFocusLoading) return;

    setIsChatMenuVisible(false);
    setIsFocusLoading(true);
    try {
      const data = await loadFocusState(activeConversationId);
      const units: FocusUnit[] = Array.isArray(data?.sharedUnits) ? data.sharedUnits : [];

      if (units.length === 0) {
        const firstName = (otherParticipant?.displayName || otherParticipant?.username || 'this student')
          .trim()
          .split(/\\s+/)[0];
        showFocusToast(`Unfortunately you don't share any units with ${firstName} to focus on`);
        return;
      }

      setIsFocusModalVisible(true);
    } catch (error: any) {
      Alert.alert(
        'Focus unavailable',
        error?.response?.data?.message || 'Could not load your shared course units. Please try again.'
      );
    } finally {
      setIsFocusLoading(false);
    }
  };

  const handleStartFocus = async (unit: FocusUnit) => {
    if (!activeConversationId || isFocusLoading) return;

    setIsFocusLoading(true);
    try {
      const response = await api.post('/focus/start', {
        conversationId: activeConversationId,
        unit: unit.unit,
      });

      setFocusState(response.data?.focusState || unit);
      if (response.data?.focusEvent) {
        setFocusEvents(previous => [...previous, response.data.focusEvent]);
      }
      setIsFocusModalVisible(false);
      showFocusToast(`You're currently focused on ${unit.unitCode || unit.unitName}`);
    } catch (error: any) {
      Alert.alert(
        'Could not start Focus',
        error?.response?.data?.message || 'Please try selecting that unit again.'
      );
    } finally {
      setIsFocusLoading(false);
    }
  };

  const handleStopFocus = async () => {
    if (!activeConversationId || isFocusLoading || !focusState) return;

    setIsFocusLoading(true);
    setIsChatMenuVisible(false);
    try {
      const response = await api.post(`/focus/${activeConversationId}/stop`);
      setFocusState(null);
      setFocusEvents(Array.isArray(response.data?.focusEvents) ? response.data.focusEvents : focusEvents);
      showFocusToast('Back to normal chat');
    } catch (error: any) {
      Alert.alert(
        'Could not stop Focus',
        error?.response?.data?.message || 'Please try again.'
      );
    } finally {
      setIsFocusLoading(false);
    }
  };

  const openDocumentAttachment = (
    sourceUri: string,
    metadata: {
      name?: string | null;
      mimeType?: string | null;
      extension?: string | null;
    } = {}
  ) => {
    setDocumentSource({ uri: sourceUri, ...metadata });
    setDocumentVisible(true);
  };

  useEffect(() => {
    const subscription = AppState.addEventListener('change', setAppState);
    return () => subscription.remove();
  }, []);

  const flatListRef = useRef<FlatList>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);

  const animatedContainerStyle = useAnimatedStyle(() => ({
    paddingBottom: Math.max(keyboardHeight.value - insets.bottom, 0),
  }));

  useEffect(() => {
    navigation.setOptions({
      title: conversationName,
      ...(otherParticipant && !isGroupConversation ? {
        headerTitle: () => (
          <TouchableOpacity
            onPress={() => navigation.navigate('UserProfile', { userId: otherParticipant.id })}
            style={{ flexDirection: 'row', alignItems: 'center', maxWidth: 190, marginLeft: -8 }}
            accessibilityRole="button"
            accessibilityLabel={`View ${otherParticipant.displayName || otherParticipant.username}'s profile`}
          >
            {otherParticipant.avatarUrl ? (
              <AuthenticatedImage
                uri={otherParticipant.avatarUrl}
                cacheUserId={user?.id}
                style={{ width: 32, height: 32, borderRadius: 16, marginRight: 8 }}
                resizeMode="cover"
                accessibilityLabel={`${otherParticipant.displayName || otherParticipant.username}'s profile photo`}
              />
            ) : (
              <View
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  marginRight: 8,
                  backgroundColor: colors.surface,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>
                  {(otherParticipant.displayName || otherParticipant.username || 'S')
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map(part => part.charAt(0).toUpperCase())
                    .join('')}
                </Text>
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: colors.textPrimary, fontWeight: '600', fontSize: 15 }}>
                {otherParticipant.displayName || otherParticipant.username}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.primary,
                  fontSize: 11,
                  fontWeight: '700',
                  marginTop: 1,
                }}
              >
                {otherUserTyping
                  ? 'Typing...'
                  : otherParticipant.status === 'online'
                    ? 'Studying'
                    : otherParticipant.lastSeen
                      ? `Active ${(() => {
                          const elapsed = Math.max(0, Date.now() - new Date(otherParticipant.lastSeen).getTime());
                          const minutes = Math.floor(elapsed / 60000);
                          if (minutes < 1) return 'just now';
                          if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
                          const hours = Math.floor(minutes / 60);
                          if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
                          const days = Math.floor(hours / 24);
                          return `${days} day${days === 1 ? '' : 's'} ago`;
                        })()}`
                      : 'Active a while ago'}
              </Text>
            </View>
          </TouchableOpacity>
        ),
      } : {}),
      headerRight: () => (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {!isGroupConversation &&
            !!otherParticipantId &&
            /^[a-f\d]{24}$/i.test(otherParticipantId) && (
              <>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Start audio call"
                  onPress={() => void startOneToOneCall('audio')}
                  disabled={isStartingCall}
                  style={{ paddingHorizontal: 7, paddingVertical: 6 }}
                >
                  {isStartingCall ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Ionicons name="call-outline" size={21} color={colors.textPrimary} />
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Start video call"
                  onPress={() => void startOneToOneCall('video')}
                  disabled={isStartingCall}
                  style={{ paddingHorizontal: 7, paddingVertical: 6 }}
                >
                  <Ionicons name="videocam-outline" size={22} color={colors.textPrimary} />
                </TouchableOpacity>
              </>
            )}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Chat options"
            onPress={() => setIsChatMenuVisible(true)}
            style={{ paddingHorizontal: 10, paddingVertical: 6 }}
          >
            <Ionicons name="ellipsis-vertical" size={22} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>
      ),
    });
  }, [conversationName, navigation, isGroupConversation, otherParticipantId, otherParticipant, otherUserTyping, isStartingCall]);

  useEffect(() => {
    let cancelled = false;

    async function loadChatParticipantAndMuteStatus() {
      if (!activeConversationId || !user?.id) return;

      // Clear the previous conversation's Focus data while this one loads.
      setFocusState(null);
      setFocusEvents([]);
      setSharedFocusUnits([]);

      setIsMuteStatusLoading(true);
      try {
        // Restore participant and group details from this account's cache first.
        try {
          const cachedConversations = await getCachedConversations(user.id);
          if (cancelled) return;

          const cachedConversation = cachedConversations?.find(
            item => item.id === activeConversationId
          );

          if (cachedConversation) {
            setIsGroupConversation(Boolean(cachedConversation.isGroup));

            const cachedOtherParticipant = cachedConversation.participants.find(
              participant => participant.id !== user.id
            );

            setOtherParticipantId(cachedOtherParticipant?.id ?? null);
            setOtherParticipant(cachedOtherParticipant ?? null);
          }
        } catch (cacheError) {
          console.warn('[Chat] Could not restore cached participant details:', cacheError);
        }

        if (cancelled) return;

        // Refresh cached details from the server when a connection is available.
        const conversation = await fetchConversationById(activeConversationId);
        if (cancelled) return;

        setIsGroupConversation(Boolean(conversation.isGroup));

        const otherParticipant = conversation.participants.find(
          participant => participant.id !== user.id
        );

        setOtherParticipantId(otherParticipant?.id ?? null);
        setOtherParticipant(otherParticipant ?? null);

        // Restore Focus state and timeline notices whenever this chat opens.
        if (!conversation.isGroup) {
          try {
            const focusResponse = await api.get(`/focus/${activeConversationId}`);

            if (!cancelled) {
              setFocusState(focusResponse.data?.focusState || null);
              setFocusEvents(
                Array.isArray(focusResponse.data?.focusEvents)
                  ? focusResponse.data.focusEvents
                  : []
              );
              setSharedFocusUnits(
                Array.isArray(focusResponse.data?.sharedUnits)
                  ? focusResponse.data.sharedUnits
                  : []
              );
            }
          } catch (focusError) {
            console.warn('[Chat] Could not restore Focus history:', focusError);
          }
        }

        if (otherParticipant?.id && !conversation.isGroup) {
          const response = await api.get(`/users/mute/${otherParticipant.id}`);
          if (!cancelled) {
            setIsOtherUserMuted(Boolean(response.data?.isMuted));
          }
        } else {
          setIsOtherUserMuted(false);
        }
      } catch (error) {
        console.warn('[Chat] Could not load mute status:', error);
      } finally {
        if (!cancelled) setIsMuteStatusLoading(false);
      }
    }

    void loadChatParticipantAndMuteStatus();
    return () => {
      cancelled = true;
    };
  }, [activeConversationId, user?.id]);


  // Resolve the conversation, hydrate cached history, then refresh from the server.
  useEffect(() => {
    let cancelled = false;

    async function resolveConversation() {
      if (!user?.id) {
        setMessages([]);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setChatLoadError(false);

      let resolvedId = initialParamId || '';
      let hasCachedMessages = false;

      try {
        if (initialParticipantId) {
          const response = await api.post('/conversations', {
            participantId: initialParticipantId,
          });

          const serverId =
            response?.data?.conversation?._id ||
            response?.data?.conversation?.id ||
            response?.data?._id ||
            response?.data?.id ||
            response?.data?.conversationId;

          if (!serverId) {
            throw new Error('Server did not return a valid conversation ID');
          }

          resolvedId = String(serverId);
        } else {
          if (!initialParamId) {
            setIsLoading(false);
            return;
          }

          const isMongoId = /^[0-9a-fA-F]{24}$/.test(initialParamId);

          if (!isMongoId) {
            let response;
            const payloadKey = initialParamId.startsWith('@')
              ? 'username'
              : 'participantId';

            try {
              response = await api.post('/conversations', {
                [payloadKey]: initialParamId,
              });
            } catch (firstError) {
              try {
                response = await api.post('/conversations', {
                  participantId: initialParamId,
                });
              } catch (secondError) {
                response = await api.post('/conversations', {
                  recipientId: initialParamId,
                });
              }
            }

            const serverId =
              response?.data?.conversation?._id ||
              response?.data?._id ||
              response?.data?.id ||
              response?.data?.conversationId;

            if (!serverId) {
              throw new Error('Server did not return a valid conversation ID');
            }

            resolvedId = String(serverId);
          }
        }

        if (cancelled) return;

        setActiveConversationId(resolvedId);

        const [cachedMessages, pendingEdits] = await Promise.all([
          getCachedMessages(user.id, resolvedId),
          getPendingMessageEdits(user.id, resolvedId),
        ]);
        if (cancelled) return;

        const applyPendingEdits = (items: Message[]): Message[] =>
          items.map(message => {
            const messageId = String(message._id || message.id || '');
            const pending = pendingEdits.find(item => item.messageId === messageId);
            return pending
              ? { ...message, content: pending.content, isEdited: true, pendingEdit: true }
              : message;
          });

        setMessages(applyPendingEdits(cachedMessages ?? []));
        hydratedChatCacheKeyRef.current = `${user.id}:${resolvedId}`;

        if (cachedMessages !== null) {
          hasCachedMessages = true;
          setIsLoading(false);
        }

        try {
          const syncStartedAt = Date.now();
          const freshMessages = await fetchAllMessages(resolvedId);
          if (cancelled) return;

          freshMessages.forEach(message => {
            const senderId = String(message.sender?.id ?? '');
            const messageId = String(message._id || message.id || '');
            if (socket && messageId && senderId && senderId !== user.id) {
              socket.emit('message:delivered', {
                conversationId: resolvedId,
                messageId,
              });
            }
          });

          const reconciledMessages = await reconcileCachedMessages(
            user.id,
            resolvedId,
            freshMessages,
            syncStartedAt
          );

          if (cancelled) return;
          setMessages(applyPendingEdits(reconciledMessages));

          if (cancelled) return;

          setChatLoadError(false);
          setIsLoading(false);

          try {
            await markConversationRead(resolvedId);
          } catch (readError) {
            console.warn('[Chat] Could not mark conversation as read:', readError);
          }
        } catch (refreshError) {
          if (cancelled) return;

          console.warn('[Chat] Could not refresh message history:', refreshError);
          setChatLoadError(!hasCachedMessages);
          setIsLoading(false);
        }
      } catch (error: any) {
        if (cancelled) return;

        console.warn(
          '[Chat] Failed to resolve conversation and load messages:',
          error?.response?.data || error
        );
        setChatLoadError(!hasCachedMessages);
        setIsLoading(false);
      }
    }

    if (initialParticipantId || initialParamId) {
      void resolveConversation();
    } else {
      setIsLoading(false);
    }

    return () => {
      cancelled = true;
    };
  }, [initialParamId, initialParticipantId, chatRetryCount, user?.id]);

  const hydratedPinKeyRef = useRef<string | null>(null);

  // Restore the pin for this account and conversation before allowing writes.
  useEffect(() => {
    const accountId = user?.id;
    const conversationId = activeConversationId;
    if (!accountId || !conversationId) return;

    const key = `${accountId}:${conversationId}`;
    let cancelled = false;
    hydratedPinKeyRef.current = null;

    void getPinnedMessage(accountId, conversationId).then(saved => {
      if (cancelled) return;
      if (`${user?.id}:${activeConversationId}` !== key) return;
      setPinnedMessage(saved);
      hydratedPinKeyRef.current = key;
    }).catch(error => {
      console.warn('[Chat] Could not restore pinned message:', error);
      if (!cancelled) hydratedPinKeyRef.current = key;
    });

    return () => { cancelled = true; };
  }, [user?.id, activeConversationId]);

  useEffect(() => {
    if (!user?.id || !activeConversationId) return;
    const key = `${user.id}:${activeConversationId}`;
    if (hydratedPinKeyRef.current !== key) return;

    void savePinnedMessage(user.id, activeConversationId, pinnedMessage)
      .catch(error => console.warn('[Chat] Could not save pinned message:', error));
  }, [pinnedMessage, user?.id, activeConversationId]);

  // Persist changes only after this account/conversation has been hydrated.
  useEffect(() => {
    if (!user?.id || !activeConversationId) return;

    const expectedKey = `${user.id}:${activeConversationId}`;
    if (hydratedChatCacheKeyRef.current !== expectedKey) return;

    void saveCachedMessages(user.id, activeConversationId, messages);
  }, [messages, user?.id, activeConversationId]);

  // Cache media belonging to the currently opened conversation. Existing
  // local files are restored first, allowing offline viewing without a request.
  useEffect(() => {
    let cancelled = false;

    async function cacheConversationAttachments() {
      const accountId = user?.id;
      if (!accountId || !activeConversationId) return;

      for (const message of messages) {
        if (cancelled) return;
        if (message.isDeleted) continue;

        const rawMediaUrl = message.attachmentUrl || message.mediaUrl;
        if (!rawMediaUrl || /^(file|content):\/\//i.test(rawMediaUrl)) continue;
        const remoteUri = getMediaUrl(rawMediaUrl);
        if (!remoteUri) continue;

        const cacheKey = `${accountId}:${remoteUri}`;
        if (
          processedAttachmentCacheKeysRef.current.has(cacheKey) ||
          inFlightAttachmentCacheKeysRef.current.has(cacheKey)
        ) {
          continue;
        }

        inFlightAttachmentCacheKeysRef.current.add(cacheKey);

        try {
          const existingUri = await getCachedChatMediaUri(
            accountId,
            rawMediaUrl,
            {
              fileName: message.attachmentName,
              mimeType: message.attachmentMimeType,
            }
          );

          if (cancelled) return;

          if (existingUri) {
            processedAttachmentCacheKeysRef.current.add(cacheKey);
            setCachedAttachmentUris(previous => ({
              ...previous,
              [`${accountId}:${remoteUri}`]: existingUri,
            }));
            continue;
          }

          const downloadedUri = await cacheChatMedia(
            accountId,
            rawMediaUrl,
            {
              fileName: message.attachmentName,
              mimeType: message.attachmentMimeType,
            }
          );

          if (cancelled) return;

          if (downloadedUri) {
            processedAttachmentCacheKeysRef.current.add(cacheKey);
            setCachedAttachmentUris(previous => ({
              ...previous,
              [`${accountId}:${remoteUri}`]: downloadedUri,
            }));
          }
        } catch (error) {
          console.warn('[Chat] Could not cache attachment:', error);
        } finally {
          inFlightAttachmentCacheKeysRef.current.delete(cacheKey);
        }
      }
    }

    void cacheConversationAttachments();

    return () => {
      cancelled = true;
    };
  }, [messages, user?.id, activeConversationId]);

  useEffect(() => {
    otherUserTypingRef.current = false;
    setOtherUserTyping(false);
    setIsConversationJoined(false);
    setActiveChatUserIds([]);
    if (!socket || !activeConversationId || activeConversationId.length !== 24) return;

    socket.emit(
      'conversation:join',
      activeConversationId,
      (ack: { success?: boolean; error?: string }) => {
        setIsConversationJoined(Boolean(ack?.success));
      }
    );

    return () => {
      socket.emit('chat:active', { conversationId: activeConversationId, active: false });
      socket.emit('conversation:leave', activeConversationId);
      setIsConversationJoined(false);
      setActiveChatUserIds([]);
    };
  }, [socket, activeConversationId]);

  // Announce active viewing only when this screen is focused and the app is foregrounded.
  useEffect(() => {
    if (!socket || !activeConversationId || !isConversationJoined) return;

    socket.emit('chat:active', {
      conversationId: activeConversationId,
      active: isFocused && appState === 'active',
    });
  }, [socket, activeConversationId, isConversationJoined, isFocused, appState]);

  useEffect(() => {
    if (!socket || !activeConversationId) return;

    function handleNewMessage(payload: { message: any }) {
      if (payload.message.conversation !== activeConversationId) return;
      const normalized = normalizeMessage(payload.message);

      setMessages((prev) => {
        const withoutPending = normalized.clientMessageId
          ? prev.filter(m => m.clientMessageId !== normalized.clientMessageId)
          : prev;
        if (normalized._id && withoutPending.some(m => m._id === normalized._id)) {
          return withoutPending;
        }
        return [...withoutPending, normalized];
      });

      if (normalized.sender?.id && normalized.sender.id !== user?.id && normalized._id) {
        socket?.emit('message:delivered', {
          conversationId: activeConversationId,
          messageId: normalized._id,
        });
      }
      markConversationRead(activeConversationId).catch(() => {});
    }

    function handleChatPresenceUpdate(payload: {
      conversationId: string;
      activeUserIds: string[];
    }) {
      if (payload.conversationId !== activeConversationId) return;
      setActiveChatUserIds(Array.isArray(payload.activeUserIds) ? payload.activeUserIds : []);
    }

    function handleTypingUpdate(payload: {
      userId: string;
      conversationId: string;
      isTyping: boolean;
    }) {
      if (payload.conversationId !== activeConversationId) return;
      if (payload.userId === user?.id) return;

      const wasTyping = otherUserTypingRef.current;
      otherUserTypingRef.current = payload.isTyping;
      setOtherUserTyping(payload.isTyping);

      const bothViewingChat =
        !!user?.id &&
        !!otherParticipantId &&
        activeChatUserIds.includes(user.id) &&
        activeChatUserIds.includes(otherParticipantId);

      if (!wasTyping && payload.isTyping && bothViewingChat && !isOtherUserMuted) {
        void playTypingChime(true);
      }
    }

    function handleReadUpdate(payload: { conversationId: string; readerId: string }) {
      if (payload.conversationId !== activeConversationId || payload.readerId === user?.id) return;

      const addReader = (message: Message): Message => {
        if (message.sender?.id !== user?.id) return message;
        const current = Array.isArray(message.readBy) ? message.readBy : [];
        const alreadyIncluded = current.some((reader: any) => {
          const id = typeof reader === 'string'
            ? reader
            : String(reader?._id ?? reader?.id ?? reader ?? '');
          return id === payload.readerId;
        });
        return alreadyIncluded ? message : { ...message, readBy: [...current, payload.readerId] };
      };

      setMessages(prev => prev.map(addReader));
      setSelectedMessage(prev => prev ? addReader(prev) : prev);
    }

    function handleDeliveredUpdate(payload: {
      conversationId: string;
      messageId: string;
      recipientId: string;
    }) {
      if (
        payload.conversationId !== activeConversationId ||
        payload.recipientId === user?.id
      ) return;

      const addRecipient = (message: Message): Message => {
        if (String(message._id || message.id || '') !== payload.messageId) return message;
        const current = Array.isArray(message.deliveredTo) ? message.deliveredTo : [];
        const alreadyIncluded = current.some((entry: any) => {
          const id = typeof entry === 'string'
            ? entry
            : String(entry?._id ?? entry?.id ?? '');
          return id === payload.recipientId;
        });
        return alreadyIncluded
          ? message
          : { ...message, deliveredTo: [...current, payload.recipientId] };
      };

      setMessages(previous => previous.map(addRecipient));
      setSelectedMessage(previous => previous ? addRecipient(previous) : previous);
    }

    function handleMessageUpdated(payload: { conversationId: string; message: any }) {
      if (payload.conversationId !== activeConversationId) return;
      const normalized = normalizeMessage(payload.message);
      setMessages(prev => prev.map(message =>
        message._id === normalized._id ? normalized : message
      ));
      setPinnedMessage(prev =>
        prev?._id === normalized._id ? normalized : prev
      );
      setSelectedMessage(prev =>
        prev?._id === normalized._id ? normalized : prev
      );
    }

    function handleMessagesDeleted(payload: {
      conversationId: string;
      messageIds?: string[];
      mode?: 'me' | 'everyone';
    }) {
      if (
        payload?.conversationId !== activeConversationId ||
        payload.mode !== 'everyone' ||
        !Array.isArray(payload.messageIds)
      ) return;

      const deletedIds = new Set(payload.messageIds.map(String));

      const markDeleted = (message: Message): Message => {
        const id = String(message?._id || message?.id || '');
        return deletedIds.has(id)
          ? {
              ...message,
              isDeleted: true,
              content: '',
              attachment: null,
              attachmentUrl: null,
              mediaUrl: null,
            }
          : message;
      };

      setMessages(previous => previous.map(markDeleted));

      setPinnedMessage(previous => {
        if (!previous) return previous;
        const id = String(previous._id || previous.id || '');
        return deletedIds.has(id) ? null : previous;
      });

      setSelectedMessage(previous => previous ? markDeleted(previous) : previous);
    }

    socket.on('message:new', handleNewMessage);
    socket.on('chat:presence:update', handleChatPresenceUpdate);
    socket.on('typing:update', handleTypingUpdate);
    socket.on('message:read:update', handleReadUpdate);
    socket.on('message:delivered:update', handleDeliveredUpdate);
    socket.on('message:updated', handleMessageUpdated);
    socket.on('message:deleted', handleMessagesDeleted);

    return () => {
      socket.off('message:new', handleNewMessage);
      socket.off('chat:presence:update', handleChatPresenceUpdate);
      socket.off('typing:update', handleTypingUpdate);
      socket.off('message:read:update', handleReadUpdate);
      socket.off('message:delivered:update', handleDeliveredUpdate);
      socket.off('message:updated', handleMessageUpdated);
      socket.off('message:deleted', handleMessagesDeleted);
    };
  }, [socket, activeConversationId, user?.id, otherParticipantId, activeChatUserIds, isOtherUserMuted]);

  useEffect(() => {
    const userId = user?.id;
    if (!userId || !activeConversationId) return;
    let cancelled = false;

    void getPendingMessageSends(userId).then(async () => {
      if (cancelled) return;

      // Re-read after the initial async lookup: a send may have been
      // acknowledged and removed from the durable queue in the meantime.
      const pending = await getPendingMessageSends(userId);
      if (cancelled) return;

      const restored = pending
        .filter(item => item.conversationId === activeConversationId)
        .map(item => ({
          id: `local:${item.clientMessageId}`,
          _id: `local:${item.clientMessageId}`,
          clientMessageId: item.clientMessageId,
          pendingDelivery: true,
          conversation: item.conversationId,
          sender: user,
          content: item.content,
          createdAt: new Date(item.queuedAt).toISOString(),
          updatedAt: new Date(item.queuedAt).toISOString(),
        } as Message));
      if (restored.length) {
        setMessages(prev => {
          const known = new Set(prev.map(m => m.clientMessageId).filter(Boolean));
          return [...prev, ...restored.filter(m => !known.has(m.clientMessageId))];
        });
      }
    }).catch(error => console.warn('[Chat] Pending sends could not be restored:', error));

    return () => { cancelled = true; };
  }, [user?.id, activeConversationId]);

  // Restore locally queued attachments and retry them whenever internet returns.
  useEffect(() => {
    const userId = user?.id;
    if (!userId || !activeConversationId) return;
    let cancelled = false;

    void getPendingMessageAttachments(userId).then(pending => {
      if (cancelled) return;

      const restored = pending
        .filter(item => item.conversationId === activeConversationId)
        .map(item => ({
          id: `local:${item.clientMessageId}`,
          _id: `local:${item.clientMessageId}`,
          clientMessageId: item.clientMessageId,
          pendingDelivery: true,
          conversation: item.conversationId,
          sender: user,
          content: '',
          attachmentUrl: item.localUri,
          attachmentType: item.attachmentType,
          attachmentName: item.fileName,
          attachmentMimeType: item.mimeType,
          createdAt: new Date(item.queuedAt).toISOString(),
          updatedAt: new Date(item.queuedAt).toISOString(),
        } as Message));

      if (restored.length) {
        setMessages(prev => {
          const known = new Set(prev.map(m => m.clientMessageId).filter(Boolean));
          return [...prev, ...restored.filter(m => !known.has(m.clientMessageId))];
        });
      }
    }).catch(error => {
      console.warn('[Chat] Pending attachments could not be restored:', error);
    });

    return () => { cancelled = true; };
  }, [user?.id, activeConversationId]);

  useEffect(() => {
    const userId = user?.id;
    if (!userId) return;

    const flush = () => {
      void flushPendingMessageAttachments(userId, serverMessage => {
        const normalized = normalizeMessage(serverMessage);
        setMessages(prev => {
          const withoutPending = prev.filter(message =>
            !normalized.clientMessageId ||
            message.clientMessageId !== normalized.clientMessageId
          );
          return withoutPending.some(message => message._id === normalized._id)
            ? withoutPending
            : [...withoutPending, normalized];
        });
      }, setIsUploading);
    };

    const unsubscribe = NetInfo.addEventListener(state => {
      if (state.isConnected && state.isInternetReachable !== false) flush();
    });

    void NetInfo.fetch().then(state => {
      if (state.isConnected && state.isInternetReachable !== false) flush();
    });

    return unsubscribe;
  }, [user?.id]);

  useEffect(() => {
    if (!socket || !socket.connected || !user?.id) return;
    void flushPendingMessageSends(user.id, socket, (serverMessage) => {
      const normalized = normalizeMessage(serverMessage);
      setMessages(prev => {
        const withoutPending = prev.filter(m =>
          !normalized.clientMessageId || m.clientMessageId !== normalized.clientMessageId
        );
        return withoutPending.some(m => m._id === normalized._id)
          ? withoutPending
          : [...withoutPending, normalized];
      });
    });

    void flushPendingMessageEdits(
      user.id,
      socket,
      serverMessage => {
        const normalized = normalizeMessage(serverMessage);
        setMessages(prev => prev.map(message =>
          message._id === normalized._id
            ? { ...normalized, pendingEdit: false }
            : message
        ));
        setPinnedMessage(prev =>
          prev?._id === normalized._id
            ? { ...normalized, pendingEdit: false }
            : prev
        );
      },
      (item, reason) => {
        setMessages(prev => prev.map(message =>
          message._id === item.messageId && message.content === item.content
            ? { ...message, content: item.previousContent, pendingEdit: false }
            : message
        ));
        setPinnedMessage(prev =>
          prev?._id === item.messageId && prev.content === item.content
            ? { ...prev, content: item.previousContent, pendingEdit: false }
            : prev
        );
        Alert.alert('Edit Not Applied', reason);
      }
    );
  }, [socket, isConnected, user?.id]);

  function handleInputChange(text: string) {
    setInputText(text);
    if (editingMessage || !socket || !activeConversationId) return;

    if (!isTypingRef.current) {
      isTypingRef.current = true;
      socket.emit('typing:start', { conversationId: activeConversationId });
    }

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);

    typingTimeoutRef.current = setTimeout(() => {
      isTypingRef.current = false;
      socket.emit('typing:stop', { conversationId: activeConversationId });
    }, TYPING_STOP_DELAY_MS);
  }

  async function handleSend() {
    const trimmed = inputText.trim();
    if (!trimmed || isSending) return;

    if (editingMessage) {
      const currentUserId = user?.id;
      if (!currentUserId) {
        Alert.alert('Edit Failed', 'Please sign in before editing messages.');
        return;
      }
      const messageId = String(editingMessage._id || editingMessage.id);
      const previousContent = editingMessage.content;
      if (!messageId || messageId.startsWith('local:')) {
        Alert.alert('Edit Failed', 'This message is not available for editing.');
        return;
      }

      setIsSending(true);
      try {
        await queueMessageEdit(
          currentUserId,
          activeConversationId || editingMessage.conversation,
          messageId,
          trimmed,
          previousContent
        );

        setMessages(prev => prev.map(message =>
          message._id === editingMessage._id
            ? { ...message, content: trimmed, isEdited: true, pendingEdit: true }
            : message
        ));
        setPinnedMessage(prev =>
          prev && prev._id === editingMessage._id
            ? { ...prev, content: trimmed, isEdited: true, pendingEdit: true }
            : prev
        );
        setEditingMessage(null);
        setInputText('');

        if (socket?.connected && user?.id) {
          void flushPendingMessageEdits(
            user.id,
            socket,
            serverMessage => {
              const normalized = normalizeMessage(serverMessage);
              setMessages(prev => prev.map(message =>
                message._id === normalized._id
                  ? { ...normalized, pendingEdit: false }
                  : message
              ));
              setPinnedMessage(prev =>
                prev?._id === normalized._id
                  ? { ...normalized, pendingEdit: false }
                  : prev
              );
            },
            (item, reason) => {
              setMessages(prev => prev.map(message =>
                message._id === item.messageId
                  && message.content === item.content
                  ? { ...message, content: item.previousContent, pendingEdit: false }
                  : message
              ));
              setPinnedMessage(prev =>
                prev?._id === item.messageId && prev.content === item.content
                  ? { ...prev, content: item.previousContent, pendingEdit: false }
                  : prev
              );
              Alert.alert('Edit Not Applied', reason);
            }
          );
        }
      } catch (error) {
        console.warn('[Chat] Could not queue message edit:', error);
        Alert.alert('Edit Not Saved', 'The edit could not be saved. Please try again.');
      } finally {
        setIsSending(false);
      }
      return;
    }

    if (!activeConversationId || !user?.id) return;

    setIsSending(true);

    if (isTypingRef.current && socket) {
      isTypingRef.current = false;
      socket.emit('typing:stop', { conversationId: activeConversationId });
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    }

    const clientMessageId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    const queuedAt = Date.now();

    try {
      const replyTarget = replyingTo;
      const replyToId = replyTarget
        ? String(replyTarget._id || replyTarget.id || '')
        : '';
      const validReplyId = replyToId && !replyToId.startsWith('local:') ? replyToId : null;
      await queueMessageSend(user.id, activeConversationId, clientMessageId, trimmed, validReplyId);
      const pendingMessage: Message = {
        id: `local:${clientMessageId}`,
        _id: `local:${clientMessageId}`,
        clientMessageId,
        pendingDelivery: true,
        conversation: activeConversationId,
        sender: user,
        content: trimmed,
        replyTo: validReplyId && replyTarget
          ? {
              id: validReplyId,
              content: replyTarget.content || '',
              sender: {
                id: replyTarget.sender?.id,
                username: replyTarget.sender?.username,
                displayName: replyTarget.sender?.displayName,
              },
            }
          : null,
        createdAt: new Date(queuedAt).toISOString(),
        updatedAt: new Date(queuedAt).toISOString(),
      };
      setMessages(prev => [...prev, pendingMessage]);
      setReplyingTo(null);
      setInputText('');

      if (socket?.connected) {
        await flushPendingMessageSends(user.id, socket, serverMessage => {
          const normalized = normalizeMessage(serverMessage);
          setMessages(prev => {
            const withoutPending = prev.filter(m => m.clientMessageId !== clientMessageId);
            return withoutPending.some(m => m._id === normalized._id)
              ? withoutPending
              : [...withoutPending, normalized];
          });
        });
      }
    } catch (error) {
      console.warn('[Chat] Could not queue message:', error);
      Alert.alert('Message Not Queued', 'The message could not be saved. Please try again.');
    } finally {
      setIsSending(false);
    }
  }

  // --- Image Picker ---
  async function handlePickImage() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
      });

      if (!result.canceled && result.assets.length > 0) {
        const image = result.assets[0];
        await uploadMediaFile({
          uri: image.uri,
          name: image.fileName || `image_${Date.now()}.jpg`,
          type: image.mimeType || 'image/jpeg',
        });
      }
    } catch (error) {
      console.error('[ImagePicker] Error picking image:', error);
      Alert.alert('Error', 'Failed to pick image.');
    }
  }

  // --- Document Picker & File Upload ---
  async function handlePickDocument() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const file = result.assets[0];
        const fileName = file.name || 'document';
        const extension = fileName.includes('.')
          ? fileName.split('.').pop()!.toLowerCase()
          : '';

        const mime = (file.mimeType || '').toLowerCase();
        const mimeExtension: Record<string, string> = {
          'application/pdf': 'pdf',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
          'text/plain': 'txt',
        };

        const allowedExtensions = ['pdf', 'docx', 'txt'];
        const resolvedExtension = extension || mimeExtension[mime] || '';

        if (!allowedExtensions.includes(resolvedExtension)) {
          showAttachmentToast('Please upload a PDF, DOCX, or TXT file.');
          return;
        }

        await uploadMediaFile({
          uri: file.uri,
          name: fileName,
          type: mime || 'application/octet-stream',
        });
      }
    } catch (error) {
      console.error('[DocumentPicker] Error picking file:', error);
      Alert.alert('Error', 'Failed to pick file.');
    }
  }

  // --- Voice Note Recording ---
  async function startRecording() {
    try {
      const permission = await Audio.requestPermissionsAsync();
      if (permission.status !== 'granted') {
        Alert.alert('Permission Denied', 'Microphone permission is required to record voice notes.');
        return;
      }

      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });

      const { recording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY,
        (status) => {
          if (status.metering !== undefined) {
            setMeterLevel(status.metering);
          }
        },
        100
      );

      setRecording(recording);
      setIsRecording(true);
    } catch (err) {
      console.error('Failed to start recording', err);
      Alert.alert('Error', 'Could not access microphone.');
    }
  }

  async function stopAndUploadRecording() {
    if (!recording) return;

    try {
      await recording.stopAndUnloadAsync();
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false });

      const uri = recording.getURI();
      setRecording(null);
      setIsRecording(false);

      if (uri) {
        await uploadMediaFile({
          uri,
          name: `voicenote_${Date.now()}.m4a`,
          type: 'audio/m4a',
        });
      }
    } catch (error) {
      console.error('Failed to stop/upload recording', error);
      Alert.alert('Error', 'Failed to save voice note.');
    }
  }

  // --- Generic Media Upload ---
  const uploadMediaFile = async (file: { uri: string; name?: string; type?: string }) => {
    if (!activeConversationId || !user?.id) {
      Alert.alert('Chat Not Ready', 'Please wait for the conversation to finish loading.');
      return;
    }

    try {
      if (!FileSystem.documentDirectory) {
        throw new Error('App storage is not available.');
      }

      const originalName =
        file.name || file.uri.split('/').pop() || `attachment_${Date.now()}`;
      const fileName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const fileExtension = fileName.includes('.')
        ? fileName.split('.').pop()!.toLowerCase()
        : '';

      let fileType = (file.type || '').toLowerCase();
      if (!fileType || fileType === 'image' || fileType === 'application/octet-stream') {
        const mimeByExtension: Record<string, string> = {
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          png: 'image/png',
          gif: 'image/gif',
          webp: 'image/webp',
          pdf: 'application/pdf',
          txt: 'text/plain',
          docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          doc: 'application/msword',
          m4a: 'audio/mp4',
          mp3: 'audio/mpeg',
          wav: 'audio/wav',
          mp4: 'video/mp4',
        };
        fileType = mimeByExtension[fileExtension] || fileType || 'application/octet-stream';
      }

      const attachmentType = fileType.startsWith('audio/')
        ? 'audio'
        : fileType.startsWith('image/')
          ? 'image'
          : 'file';

      const directory =
        `${FileSystem.documentDirectory}ChatAttachments/accounts/${encodeURIComponent(user.id)}/`;
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });

      const clientMessageId =
        `attachment_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const localUri = `${directory}${clientMessageId}_${fileName}`;

      await FileSystem.copyAsync({ from: file.uri, to: localUri });

      const localInfo = await FileSystem.getInfoAsync(localUri);
      if (!localInfo.exists) {
        throw new Error('The selected attachment could not be saved locally.');
      }

      const queuedAt = Date.now();
      await queueMessageAttachment(user.id, {
        clientMessageId,
        conversationId: activeConversationId,
        localUri,
        fileName,
        mimeType: fileType,
        attachmentType,
        queuedAt,
      });

      const now = new Date(queuedAt).toISOString();
      const pendingMessage = {
        id: `local:${clientMessageId}`,
        _id: `local:${clientMessageId}`,
        clientMessageId,
        pendingDelivery: true,
        conversation: activeConversationId,
        sender: user,
        content: '',
        attachmentUrl: localUri,
        attachmentType,
        attachmentName: fileName,
        attachmentMimeType: fileType,
        attachmentExtension: fileExtension || undefined,
        createdAt: now,
        updatedAt: now,
      } as Message;

      setMessages(prev =>
        prev.some(message => message.clientMessageId === clientMessageId)
          ? prev
          : [...prev, pendingMessage]
      );

      // An offline state is expected: the durable queue will retry on reconnect.
      const network = await NetInfo.fetch();
      if (network.isConnected && network.isInternetReachable !== false) {
        void flushPendingMessageAttachments(user.id, serverMessage => {
          const normalized = normalizeMessage(serverMessage);
          setMessages(prev => {
            const withoutPending = prev.filter(message =>
              !normalized.clientMessageId ||
              message.clientMessageId !== normalized.clientMessageId
            );
            return withoutPending.some(message => message._id === normalized._id)
              ? withoutPending
              : [...withoutPending, normalized];
          });
        }, setIsUploading);
      }
    } catch (error) {
      console.error('[Chat] Could not save attachment to the pending queue:', error);
      Alert.alert(
        'Attachment Not Saved',
        'The attachment could not be saved on this device. Please try again.'
      );
    }
  };

  // --- Custom Context Menu Actions ---
  const handleEditMessage = () => {
    if (!selectedMessage || !isEditableTextMessage(selectedMessage)) return;
    setEditingMessage(selectedMessage);
    setInputText(selectedMessage.content);
    setIsActionModalVisible(false);
    setSelectedMessage(null);
  };

  const cancelMessageEdit = () => {
    setEditingMessage(null);
    setInputText('');
  };

  const handleCopyMessage = () => {
    if (selectedMessage?.content) {
      Clipboard.setString(selectedMessage.content);
    }
    setIsActionModalVisible(false);
    setSelectedMessage(null);
  };

  const handlePinMessage = () => {
    if (selectedMessage) {
      setPinnedMessage(selectedMessage);
    }
    setIsActionModalVisible(false);
    setSelectedMessage(null);
  };

  const queueAndHideMessage = async (mode: 'me' | 'everyone') => {
    if (!selectedMessage || !user?.id || !activeConversationId) return;
    const deletedId = String(selectedMessage._id || selectedMessage.id || '');
    if (!deletedId) return;
    if (
      mode === 'everyone' &&
      String(selectedMessage.sender?.id || '') !== String(user.id)
    ) return;

    try {
      await queueMessageDelete(user.id, activeConversationId, deletedId, mode);

      if (mode === 'me') {
        setMessages(previous => previous.filter(message =>
          String(message._id || message.id || '') !== deletedId
        ));
        await syncCachedMessage(user.id, activeConversationId, {
          type: 'deletedForMe',
          messageId: deletedId,
          userId: user.id,
        });
      } else {
        setMessages(previous => previous.map(message =>
          String(message._id || message.id || '') === deletedId
            ? {
                ...message, isDeleted: true, content: '',
                attachment: null, attachmentUrl: null, mediaUrl: null,
              }
            : message
        ));
        await syncCachedMessage(user.id, activeConversationId, {
          type: 'deleted',
          messageId: deletedId,
        });
      }

      if (String(pinnedMessage?._id || pinnedMessage?.id || '') === deletedId) {
        setPinnedMessage(null);
      }
      setIsActionModalVisible(false);
      setSelectedMessage(null);

      if (socket && isConnected) {
        void flushPendingMessageDeletes(user.id, socket);
      }
    } catch (error) {
      console.error(`Could not queue delete-${mode}:`, error);
    }
  };

  const handleDeleteForMe = async () => queueAndHideMessage('me');
  const handleDeleteMessage = async () => queueAndHideMessage('everyone');

  const handleScrollToMessage = (messageId: string) => {
    const index = timelineItems.findIndex(
      item => item.kind === 'message' &&
        (item.message._id === messageId || item.message.id === messageId)
    );
    if (index !== -1 && flatListRef.current) {
      flatListRef.current.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
    }
    setIsPinModalVisible(false);
  };

  const timelineItems = [
    ...messages
      .filter(message => !(message.locallyDeletedFor || []).includes(String(user?.id || '')))
      .map((message, index) => ({
      kind: 'message' as const,
      key: `message-${message._id || message.id || index}`,
      timestamp: message.createdAt ? Date.parse(message.createdAt) : 0,
      message,
    })),
    ...focusEvents.map((event, index) => ({
      kind: 'focus' as const,
      key: `focus-${event.action}-${event.createdAt}-${index}`,
      timestamp: event.createdAt ? Date.parse(event.createdAt) : 0,
      event,
    })),
  ].sort((a, b) => {
    const difference = a.timestamp - b.timestamp;
    if (difference !== 0) return difference;

    // A start notice precedes messages at the same timestamp;
    // a stop notice follows them.
    if (a.kind === 'focus' && b.kind === 'message') {
      return a.event.action === 'start' ? -1 : 1;
    }
    if (a.kind === 'message' && b.kind === 'focus') {
      return b.event.action === 'start' ? 1 : -1;
    }
    return 0;
  });

  function replyIdOf(reply: any): string {
    return String(reply?.id ?? reply?._id ?? '');
  }

  const handleReplyMessage = () => {
    const target = selectedMessage;
    setIsActionModalVisible(false);
    setSelectedMessage(null);
    if (!target || target.isDeleted) return;
    if (editingMessage) cancelMessageEdit();
    setReplyingTo(target);
    setTimeout(() => replyInputRef.current?.focus(), 350);
  };

  const flashMessage = (messageId: string) => {
    setFlashMessageId(messageId);
    replyFlash.stopAnimation();
    replyFlash.setValue(0.4);
    ReplyAnimated.timing(replyFlash, {
      toValue: 0,
      duration: 1000,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setFlashMessageId(current => (current === messageId ? null : current));
      }
    });
  };

  const jumpToRepliedMessage = (messageId: string) => {
    const index = timelineItems.findIndex(
      item =>
        item.kind === 'message' &&
        (String(item.message._id) === messageId || String(item.message.id) === messageId)
    );
    if (index === -1 || !flatListRef.current) {
      Alert.alert('Message not available', 'The original message is not loaded in this chat.');
      return;
    }
    try {
      flatListRef.current.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
    } catch {
      // onScrollToIndexFailed retries below.
    }
    setTimeout(() => flashMessage(messageId), 450);
  };

  function renderReplyQuote(item: Message, isOwn: boolean) {
    const reply: any = item.replyTo;
    if (!reply || typeof reply !== 'object' || item.isDeleted) return null;
    const targetId = replyIdOf(reply);
    const quotedSenderId = String(reply.sender?.id ?? reply.sender?._id ?? '');
    const name =
      quotedSenderId && quotedSenderId === String(user?.id)
        ? 'You'
        : reply.sender?.displayName || reply.sender?.username || 'Message';
    const preview = String(reply.content || '').trim() || 'Attachment';

    return (
      <TouchableOpacity
        activeOpacity={0.7}
        style={[styles.replyQuote, isOwn ? styles.replyQuoteOwn : styles.replyQuoteOther]}
        onPress={() => { if (targetId) jumpToRepliedMessage(targetId); }}
        onLongPress={() => {
          Vibration.vibrate(40);
          setSelectedMessage(item);
          setIsActionModalVisible(true);
        }}
      >
        <Text
          style={[styles.replyQuoteName, isOwn ? styles.ownMessageText : { color: colors.primary }]}
          numberOfLines={1}
        >
          {name}
        </Text>
        <Text
          style={[styles.replyQuoteText, isOwn ? styles.ownMessageText : styles.otherMessageText]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {preview}
        </Text>
      </TouchableOpacity>
    );
  }

  function renderItem({ item }: { item: Message }) {
    const isOwnMessage = item.sender?.id === user?.id;
    const rawUrl = item.attachmentUrl || item.mediaUrl;
    const isLocalAttachment = typeof rawUrl === 'string' && /^(file|content):\/\//i.test(rawUrl);
    const remoteAttachmentUrl = isLocalAttachment ? rawUrl : getMediaUrl(rawUrl);
    const attachmentCacheKey = user?.id && remoteAttachmentUrl
      ? `${user.id}:${remoteAttachmentUrl}`
      : '';
    const fullAttachmentUrl = remoteAttachmentUrl
      ? cachedAttachmentUris[attachmentCacheKey] || remoteAttachmentUrl
      : null;
    const isImage = item.attachmentType === 'image' || (rawUrl && /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(rawUrl));
    const isAudioMessage = item.attachmentType === 'audio' && !!fullAttachmentUrl;

    return (
      <View
        style={[
          styles.messageBubbleContainer,
          isOwnMessage ? styles.ownMessageContainer : styles.otherMessageContainer,
        ]}
      >
        {flashMessageId && flashMessageId === String(item._id || item.id) ? (
          <ReplyAnimated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              { backgroundColor: colors.primary, opacity: replyFlash },
            ]}
          />
        ) : null}
        <View
          style={[
            styles.messageContentContainer,
            isAudioMessage && styles.audioMessageContentContainer,
          ]}
        >
        <TouchableOpacity
          activeOpacity={0.8}
          style={[
            styles.messageBubble,
            isOwnMessage ? styles.ownBubble : styles.otherBubble,
            fullAttachmentUrl && isImage && styles.imageBubbleOverride,
            isAudioMessage && styles.voiceMessageBubbleOverride,
          ]}
          onLongPress={() => {
            Vibration.vibrate(40);
            setSelectedMessage(item);
            setIsActionModalVisible(true);
          }}
        >
          {renderReplyQuote(item, isOwnMessage)}

          {fullAttachmentUrl && isImage && (
            <TouchableOpacity
              activeOpacity={0.9}
              onPress={() => openImagePreview(fullAttachmentUrl)}
            >
              <Image
                source={{ uri: fullAttachmentUrl }}
                style={styles.attachmentImage}
                resizeMode="cover"
              />
            </TouchableOpacity>
          )}

          {isAudioMessage ? (
            <VoiceMessageBubble audioSrc={fullAttachmentUrl} isOutgoing={isOwnMessage} />
          ) : fullAttachmentUrl && !isImage ? (
            <TouchableOpacity
              style={styles.attachmentFileContainer}
              onPress={() => {
                void openDocumentAttachment(fullAttachmentUrl, {
                  name: item.attachmentName,
                  mimeType: item.attachmentMimeType,
                  extension: item.attachmentExtension,
                });
              }}
            >
              <View style={styles.attachmentFileIcon}>
                <Ionicons
                  name="document-text-outline"
                  size={20}
                  color={colors.primary}
                />
              </View>
              <Text
                style={[
                  styles.attachmentFileName,
                  isOwnMessage ? styles.ownMessageText : styles.otherMessageText,
                ]}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {item.attachmentName ||
                  decodeURIComponent(String(rawUrl).split('/').pop()?.split('?')[0] || 'Document')}
              </Text>
            </TouchableOpacity>
          ) : null}

          {item.isDeleted ? (
            <Text style={styles.deletedText}>This message was deleted</Text>
          ) : (
            !!item.content && (
              <Text
                style={[
                  styles.messageText,
                  isOwnMessage ? styles.ownMessageText : styles.otherMessageText,
                ]}
              >
                {item.content}
              </Text>
            )
          )}
        </TouchableOpacity>

        {!!item.createdAt && Number.isFinite(Date.parse(item.createdAt)) && (
          <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', justifyContent: 'flex-end' }}>
          {item.pendingDelivery ? (
            <Ionicons name="refresh-circle-outline" size={12} color="#999" style={{ marginRight: 3 }} />
          ) : null}
          <Text style={styles.messageTimestamp}>
            {item.isEdited ? 'Edited · ' : ''}
            {new Date(item.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </Text>
          {isOwnMessage && !item.pendingDelivery ? (
            <FontAwesome5
              name="book-open"
              solid
              size={12}
              color={
                hasBeenReadByOther(item)
                  ? colors.primary
                  : (Array.isArray(item.deliveredTo) && item.deliveredTo.some((entry: any) => {
                      const id = typeof entry === 'string'
                        ? entry
                        : String(entry?._id ?? entry?.id ?? '');
                      return !!id && id !== user?.id;
                    }))
                    ? '#E0B422'
                    : '#999999'
              }
              style={{ marginLeft: 4 }}
            />
          ) : null}
          </View>
        )}
        </View>
      </View>
    );
  }

    const handleToggleChatMute = async () => {
    if (!otherParticipantId || isMuteUpdating) return;

    setIsMuteUpdating(true);
    try {
      if (isOtherUserMuted) {
        await unmuteUser(otherParticipantId);
        setIsOtherUserMuted(false);
        Alert.alert('Notifications', 'Message notifications from this person are unmuted.');
      } else {
        await muteUser(otherParticipantId);
        setIsOtherUserMuted(true);
        Alert.alert('Notifications', 'Message notifications from this person are muted.');
      }
      setIsChatMenuVisible(false);
    } catch (error: any) {
      Alert.alert(
        'Could not update mute setting',
        error?.response?.data?.message || 'Please try again.'
      );
    } finally {
      setIsMuteUpdating(false);
    }
  };

  if (isLoading) {
    return (
      <View style={[styles.centerContainer, { padding: 24 }]}>
        <View style={{ width: '75%', height: 18, borderRadius: 9, backgroundColor: '#D9DDE3', marginBottom: 22 }} />
        <View style={{ width: '70%', height: 48, borderRadius: 15, backgroundColor: '#E5E7EB', alignSelf: 'flex-start', marginBottom: 14 }} />
        <View style={{ width: '70%', height: 48, borderRadius: 15, backgroundColor: '#E5E7EB', alignSelf: 'flex-end', marginBottom: 22 }} />
        <ActivityIndicator size="small" color={colors.primary} />
      </View>
    );
  }

  if (chatLoadError) {
    return (
      <View style={[styles.centerContainer, { padding: 28 }]}>
        <Text style={{ color: colors.textPrimary, textAlign: 'center', fontSize: 15, lineHeight: 23 }}>
          Oops! Couldn't open this chat. Please check your internet connection
        </Text>
        <TouchableOpacity
          onPress={() => setChatRetryCount(value => value + 1)}
          style={{ marginTop: 20, backgroundColor: colors.primary, paddingHorizontal: 30, paddingVertical: 12, borderRadius: 10 }}
        >
          <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const normalizedLevel = Math.max(0, (meterLevel + 160) / 160);
  const waveHeight1 = Math.max(12, normalizedLevel * 30);
  const waveHeight2 = Math.max(18, normalizedLevel * 45);
  const waveHeight3 = Math.max(10, normalizedLevel * 25);

  return (
    <Animated.View style={[styles.container, animatedContainerStyle]}>
      {!isConnected && (
        <View style={styles.connectionBanner}>
          <Text style={styles.connectionBannerText}>Reconnecting...</Text>
        </View>
      )}

      {/* Pinned Message Top Bar */}
      {pinnedMessage && (
        <TouchableOpacity
          style={styles.pinnedBarContainer}
          activeOpacity={0.9}
          onPress={() => setIsPinModalVisible(true)}
        >
          <View style={styles.pinnedAccentBar} />
          <Ionicons name="pin" size={14} color={colors.primary} style={styles.pinIcon} />
          <View style={styles.pinnedContentContainer}>
            <Text style={styles.pinnedTitle}>Pinned Message</Text>
            <Text style={styles.pinnedTextSnippet} numberOfLines={1}>
              {pinnedMessage.content?.trim()
                ? pinnedMessage.content.trim().split(/\r?\n/, 1)[0]
                : (pinnedMessage.attachmentType ? `[${pinnedMessage.attachmentType}]` : 'Attachment')}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setPinnedMessage(null)} style={styles.unpinIconButton}>
            <Ionicons name="close" size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        </TouchableOpacity>
      )}

      <FlatList
        ref={flatListRef}
        data={timelineItems}
        keyExtractor={item => item.key}
        renderItem={({ item }) => item.kind === 'focus' ? (
          <View style={styles.focusSystemNotice}>
            <Text style={styles.focusSystemNoticeText}>
              {item.event.action === 'stop'
                ? 'Back to normal chat'
                : `Focused on ${item.event.unitCode || item.event.unitName}`}
            </Text>
          </View>
        ) : renderItem({ item: item.message })}
        style={styles.messagesFlatList}
        contentContainerStyle={styles.messagesList}
        onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
        onLayout={() => flatListRef.current?.scrollToEnd({ animated: false })}
      />

      {otherUserTyping && (
        <View style={styles.typingIndicator}>
          <Text style={styles.typingText}>{conversationName} is typing...</Text>
        </View>
      )}

      {/* Floating Voice Recording Widget */}
      {isRecording && (
        <View style={styles.recordingOverlay}>
          <View style={styles.recordingCard}>
            <Ionicons name="mic" size={24} color={colors.danger} />
            <View style={styles.waveformContainer}>
              <View style={[styles.waveBar, { height: waveHeight1 }]} />
              <View style={[styles.waveBar, { height: waveHeight2 }]} />
              <View style={[styles.waveBar, { height: waveHeight3 }]} />
            </View>

            <TouchableOpacity style={styles.doneButton} onPress={stopAndUploadRecording}>
              <Ionicons name="checkmark" size={18} color={colors.white} />
              <Text style={styles.doneButtonText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {toastVisible && (
        <View
          style={styles.attachmentToast}
          pointerEvents="none"
          accessibilityRole="alert"
        >
          <Text style={styles.attachmentToastText}>{toastMessage}</Text>
        </View>
      )}

      {editingMessage && (
        <View style={styles.editingBanner}>
          <View style={styles.editingBannerTextContainer}>
            <Text style={styles.editingBannerTitle}>Editing message</Text>
            <Text style={styles.editingBannerPreview} numberOfLines={1}>
              {editingMessage.content}
            </Text>
          </View>
          <TouchableOpacity
            onPress={cancelMessageEdit}
            accessibilityRole="button"
            accessibilityLabel="Cancel editing"
          >
            <Ionicons name="close-circle" size={22} color={colors.primary} />
          </TouchableOpacity>
        </View>
      )}

      {replyingTo && !editingMessage && (
        <View style={styles.editingBanner}>
          <View style={styles.editingBannerTextContainer}>
            <Text style={styles.editingBannerTitle}>
              Replying to{' '}
              {replyingTo.sender?.id === user?.id
                ? 'You'
                : replyingTo.sender?.displayName || replyingTo.sender?.username || 'message'}
            </Text>
            <Text style={styles.editingBannerPreview} numberOfLines={1}>
              {replyingTo.content?.trim() || 'Attachment'}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setReplyingTo(null)}
            accessibilityRole="button"
            accessibilityLabel="Cancel reply"
          >
            <Ionicons name="close-circle" size={22} color={colors.primary} />
          </TouchableOpacity>
        </View>
      )}

      {/* Input Bar */}
      <View style={[styles.inputBar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <View style={styles.inputContainer}>
          <TouchableOpacity
            style={[styles.inlineIconButton, { paddingHorizontal: 0, marginRight: 0 }]}
            onPress={handlePickImage}
            disabled={isUploading || !!editingMessage}
            accessibilityRole="button"
            accessibilityLabel="Pick image"
          >
            <Ionicons name="image" size={29} color={colors.primary} style={{ transform: [{ scaleX: 0.75 }] }} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.inlineIconButton}
            onPress={handlePickDocument}
            disabled={isUploading || !!editingMessage}
          >
            {isUploading ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Ionicons name="attach-outline" size={29} color={colors.textSecondary} />
            )}
          </TouchableOpacity>

          <TextInput
            ref={replyInputRef}
            style={styles.input}
            placeholder="Message..."
            placeholderTextColor={colors.textSecondary}
            value={inputText}
            onChangeText={handleInputChange}
            multiline
            editable={!isRecording}
          />

          <TouchableOpacity
            style={styles.inlineIconButton}
            onPress={startRecording}
            disabled={isRecording || !!editingMessage}
          >
            <Ionicons name="mic-outline" size={27} color={colors.primary} />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[styles.sendButton, (!inputText.trim() || isSending) && styles.sendButtonDisabled]}
          onPress={handleSend}
          disabled={!inputText.trim() || isSending}
        >
          <Ionicons
            name={editingMessage ? 'checkmark' : 'send'}
            size={18}
            color={colors.white}
            style={styles.sendIcon}
          />
        </TouchableOpacity>
      </View>

      {/* Custom Options Modal */}
      <Modal
        visible={isActionModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setIsActionModalVisible(false)}
      >
        <View style={styles.customModalOverlay}>
          <TouchableOpacity
            style={styles.modalDismissArea}
            activeOpacity={1}
            onPress={() => setIsActionModalVisible(false)}
          >
            <View style={styles.customPopupCard}>
              <Text style={styles.popupHeaderTitle}>Message Options</Text>

              {selectedMessage &&
                !selectedMessage.isDeleted &&
                !String(selectedMessage._id || selectedMessage.id || '').startsWith('local:') && (
                <TouchableOpacity style={styles.popupActionRow} onPress={handleReplyMessage}>
                  <Ionicons name="arrow-undo-outline" size={20} color={colors.primary} />
                  <Text style={styles.popupActionText}>Reply</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity style={styles.popupActionRow} onPress={handleCopyMessage}>
                <Ionicons name="copy-outline" size={20} color={colors.primary} />
                <Text style={styles.popupActionText}>Copy</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.popupActionRow} onPress={handlePinMessage}>
                <Ionicons name="pin-outline" size={20} color={colors.primary} />
                <Text style={styles.popupActionText}>Pin</Text>
              </TouchableOpacity>

              {selectedMessage && isEditableTextMessage(selectedMessage) && (
                <TouchableOpacity style={styles.popupActionRow} onPress={handleEditMessage}>
                  <Ionicons name="create-outline" size={20} color={colors.primary} />
                  <Text style={styles.popupActionText}>Edit</Text>
                </TouchableOpacity>
              )}

              {selectedMessage && (
                <TouchableOpacity style={styles.popupActionRow} onPress={handleDeleteForMe}>
                  <Ionicons name="trash-outline" size={20} color={colors.danger} />
                  <Text style={[styles.popupActionText, { color: colors.danger }]}>Delete for me</Text>
                </TouchableOpacity>
              )}

              {selectedMessage?.sender?.id === user?.id && (
                <TouchableOpacity style={styles.popupActionRow} onPress={handleDeleteMessage}>
                  <Ionicons name="trash-outline" size={20} color={colors.danger} />
                  <Text style={[styles.popupActionText, { color: colors.danger }]}>Delete for everyone</Text>
                </TouchableOpacity>
              )}
            </View>
          </TouchableOpacity>
        </View>
      </Modal>

      {/* Pinned Message Modal Menu */}
      <Modal
        visible={isPinModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setIsPinModalVisible(false)}
      >
        <View style={styles.customModalOverlay}>
          <TouchableOpacity
            style={styles.modalDismissArea}
            activeOpacity={1}
            onPress={() => setIsPinModalVisible(false)}
          >
            <View style={styles.customPopupCard}>
              <Text style={styles.popupHeaderTitle}>Pinned Message Options</Text>

              <TouchableOpacity
                style={styles.popupActionRow}
                onPress={() => {
                  if (pinnedMessage) handleScrollToMessage(pinnedMessage.id);
                }}
              >
                <Ionicons name="eye-outline" size={20} color={colors.primary} />
                <Text style={styles.popupActionText}>Show message</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.popupActionRow}
                onPress={() => {
                  setPinnedMessage(null);
                  setIsPinModalVisible(false);
                }}
              >
                <Ionicons name="pin" size={20} color={colors.danger} />
                <Text style={[styles.popupActionText, { color: colors.danger }]}>Unpin</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </View>
      </Modal>

      <DocumentViewer
        visible={documentVisible}
        sourceUri={documentSource?.uri || ''}
        fileName={documentSource?.name}
        extension={documentSource?.extension}
        mimeType={documentSource?.mimeType}
        onClose={() => setDocumentVisible(false)}
      />

      {/* Full-Screen Image Preview Modal */}
      <Modal
        visible={isPreviewVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={closeImagePreview}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={styles.modalCloseArea}
            activeOpacity={1}
            onPress={closeImagePreview}
          >
            <TouchableOpacity style={styles.closeButton} onPress={closeImagePreview}>
              <Ionicons name="close" size={28} color="#FFF" />
            </TouchableOpacity>

            {previewImageUrl && (
              <Image
                source={{ uri: previewImageUrl }}
                style={styles.fullScreenImage}
                resizeMode="contain"
              />
            )}
          </TouchableOpacity>
        </View>
      </Modal>

      <Modal
        visible={!!callStartError}
        transparent
        animationType="fade"
        onRequestClose={() => setCallStartError('')}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customPopupCard}>
            <Text style={styles.popupHeaderTitle}>Call could not start</Text>
            <Text style={styles.popupActionText}>{callStartError}</Text>
            <TouchableOpacity
              style={[styles.popupActionRow, { justifyContent: 'flex-end' }]}
              onPress={() => setCallStartError('')}
            >
              <Text style={[styles.popupActionText, { color: colors.primary }]}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={isChatMenuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsChatMenuVisible(false)}
      >
        <View style={styles.customModalOverlay}>
          <TouchableOpacity
            style={styles.modalDismissArea}
            activeOpacity={1}
            onPress={() => setIsChatMenuVisible(false)}
          >
            <View style={styles.customPopupCard}>
              <Text style={styles.popupHeaderTitle}>Chat options</Text>

              {!isGroupConversation && (
                <>
                  <TouchableOpacity
                    style={styles.popupActionRow}
                    onPress={() => void handleOpenFocus()}
                    disabled={isFocusLoading || !otherParticipantId}
                  >
                    {isFocusLoading ? (
                      <ActivityIndicator color={colors.primary} />
                    ) : (
                      <Ionicons name="book-outline" size={21} color={colors.primary} />
                    )}
                    <Text style={styles.popupActionText}>Focus</Text>
                  </TouchableOpacity>

                  {focusState && (
                    <TouchableOpacity
                      style={styles.popupActionRow}
                      onPress={() => void handleStopFocus()}
                      disabled={isFocusLoading}
                    >
                      <Ionicons name="chatbubble-ellipses-outline" size={21} color={colors.textPrimary} />
                      <Text style={styles.popupActionText}>Back to normal chat</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {isGroupConversation ? (
                <Text style={styles.popupActionText}>
                  Chat options for groups will be available later.
                </Text>
              ) : isMuteStatusLoading || !otherParticipantId ? (
                <View style={styles.popupActionRow}>
                  <ActivityIndicator color={colors.primary} />
                  <Text style={styles.popupActionText}>Loading mute status...</Text>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.popupActionRow}
                  onPress={handleToggleChatMute}
                  disabled={isMuteUpdating}
                >
                  {isMuteUpdating ? (
                    <ActivityIndicator color={colors.primary} />
                  ) : (
                    <Ionicons
                      name={isOtherUserMuted ? 'notifications-outline' : 'notifications-off-outline'}
                      size={21}
                      color={colors.textPrimary}
                    />
                  )}
                  <Text style={styles.popupActionText}>
                    {isOtherUserMuted ? 'Unmute' : 'Mute'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </TouchableOpacity>
        </View>
      </Modal>

      <Modal
        visible={isFocusModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setIsFocusModalVisible(false)}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customPopupCard}>
            <Text style={styles.popupHeaderTitle}>Choose a course unit</Text>
            <Text style={styles.focusModalDescription}>
              Select a unit you both study to focus this conversation on.
            </Text>

            <ScrollView style={styles.focusUnitList} keyboardShouldPersistTaps="handled">
              {sharedFocusUnits.map(unit => (
                <TouchableOpacity
                  key={unit.unit}
                  style={styles.popupActionRow}
                  onPress={() => void handleStartFocus(unit)}
                  disabled={isFocusLoading}
                >
                  <View style={styles.focusUnitTextContainer}>
                    <Text style={styles.popupActionText}>
                      {unit.unitName || unit.unit}
                    </Text>
                    {!!unit.unitCode && (
                      <Text style={styles.focusUnitCode}>{unit.unitCode}</Text>
                    )}
                  </View>
                  <Ionicons name="chevron-forward" size={19} color={colors.textSecondary} />
                </TouchableOpacity>
              ))}
            </ScrollView>

            {isFocusLoading && (
              <ActivityIndicator color={colors.primary} style={{ marginTop: 10 }} />
            )}

            <TouchableOpacity
              style={[styles.popupActionRow, { justifyContent: 'center', borderBottomWidth: 0 }]}
              onPress={() => setIsFocusModalVisible(false)}
              disabled={isFocusLoading}
            >
              <Text style={[styles.popupActionText, { color: colors.primary, marginLeft: 0 }]}>
                Cancel
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {focusToastVisible && (
        <View pointerEvents="none" style={styles.focusToastContainer} accessibilityRole="alert">
          <Text style={styles.focusToastText}>{focusToastMessage}</Text>
        </View>
      )}

</Animated.View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background },
  connectionBanner: { backgroundColor: colors.danger, paddingVertical: 6, alignItems: 'center' },
  connectionBannerText: { color: colors.white, fontSize: 12, fontWeight: '600' },

  pinnedBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  pinnedAccentBar: {
    width: 3,
    height: 28,
    backgroundColor: colors.primary,
    borderRadius: 2,
    marginRight: 8,
  },
  pinIcon: { marginRight: 6 },
  pinnedContentContainer: { flex: 1 },
  pinnedTitle: { fontSize: 11, fontWeight: '700', color: colors.primary },
  pinnedTextSnippet: { fontSize: 13, color: colors.textPrimary },
  unpinIconButton: { padding: 4 },

  messagesFlatList: { flex: 1 },
  messagesList: { padding: 12, flexGrow: 1, justifyContent: 'flex-end' },
  focusSystemNotice: {
    alignSelf: 'center',
    marginVertical: 9,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  focusSystemNoticeText: {
    color: colors.textSecondary,
    fontSize: 12,
    textAlign: 'center',
    fontWeight: '500',
  },
  focusToastContainer: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 95,
    alignItems: 'center',
    zIndex: 20,
  },
  focusToastText: {
    color: colors.primary,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  focusModalDescription: {
    color: colors.textSecondary,
    fontSize: 13,
    marginBottom: 8,
  },
  focusUnitList: {
    maxHeight: 320,
  },
  focusUnitTextContainer: {
    flex: 1,
  },
  focusUnitCode: {
    color: colors.textSecondary,
    fontSize: 12,
    marginLeft: 12,
    marginTop: 3,
  },
  messageBubbleContainer: {
    marginVertical: 4,
    flexDirection: 'row',
  },
  ownMessageContainer: { justifyContent: 'flex-end' },
  otherMessageContainer: { justifyContent: 'flex-start' },
  messageContentContainer: {
    maxWidth: '78%',
    flexShrink: 1,
  },
  audioMessageContentContainer: {
    width: '78%',
    maxWidth: '78%',
    flexShrink: 0,
  },
  messageBubble: {
    maxWidth: '100%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    overflow: 'hidden',
  },
  imageBubbleOverride: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    backgroundColor: 'transparent',
  },
  voiceMessageBubbleOverride: {
    width: '100%',
    maxWidth: '100%',
    paddingHorizontal: 0,
    paddingVertical: 0,
    backgroundColor: 'transparent',
    overflow: 'visible',
  },
  ownBubble: { backgroundColor: colors.primary, borderBottomRightRadius: 4 },
  otherBubble: { backgroundColor: colors.surfaceLight, borderBottomLeftRadius: 4 },
  messageText: { fontSize: 15, lineHeight: 20 },
  messageTimestamp: {
    alignSelf: 'flex-end',
    marginTop: 3,
    marginRight: 0,
    color: colors.textSecondary,
    fontSize: 10,
  },
  ownMessageText: { color: colors.white },
  otherMessageText: { color: colors.textPrimary },
  deletedText: { fontStyle: 'italic', color: colors.textSecondary },

  attachmentImage: {
    width: 240,
    height: 200,
    borderRadius: 12,
    backgroundColor: '#E1E4E8',
  },
  attachmentFileContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
    minWidth: 0,
    maxWidth: '100%',
  },
  attachmentFileIcon: {
    flexShrink: 0,
    padding: 4,
    marginRight: 2,
    borderRadius: 6,
    backgroundColor: colors.white,
  },
  attachmentFileName: {
    minWidth: 0,
    maxWidth: 240,
    flexShrink: 1,
    marginLeft: 6,
    fontSize: 14,
    fontWeight: '700',
  },
  attachmentToast: {
    position: 'absolute',
    zIndex: 30,
    bottom: 82,
    alignSelf: 'center',
    maxWidth: '90%',
    backgroundColor: colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
    elevation: 5,
  },
  attachmentToastText: {
    color: colors.white,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },

  typingIndicator: { paddingHorizontal: 16, paddingVertical: 4 },
  typingText: { color: colors.textSecondary, fontSize: 12, fontStyle: 'italic' },

  recordingOverlay: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    alignItems: 'center',
  },
  recordingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 25,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  waveformContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: 60,
    height: 30,
    marginHorizontal: 12,
  },
  waveBar: {
    width: 4,
    backgroundColor: colors.primary,
    borderRadius: 2,
    marginHorizontal: 3,
  },
  doneButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  doneButtonText: {
    color: colors.white,
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 4,
  },

  editingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.surfaceLight,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  editingBannerTextContainer: {
    flex: 1,
    minWidth: 0,
    marginRight: 12,
  },
  editingBannerTitle: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  editingBannerPreview: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 8,
    paddingVertical: 8,
    backgroundColor: colors.background,
  },
  inputContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceLight,
    borderRadius: 24,
    paddingHorizontal: 10,
    paddingVertical: 2,
    marginRight: 8,
    minHeight: 44,
  },
  inlineIconButton: {
    padding: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  input: {
    flex: 1,
    paddingHorizontal: 8,
    paddingVertical: 8,
    fontSize: 15,
    color: colors.textPrimary,
    maxHeight: 100,
  },
  sendButton: {
    backgroundColor: colors.primary,
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonDisabled: { opacity: 0.5 },
  sendIcon: { marginLeft: 2 },

  customModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalDismissArea: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  customPopupCard: {
    width: '80%',
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 20,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 5,
  },
  popupHeaderTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 12,
  },
  replyQuote: {
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginBottom: 6,
    minWidth: 120,
  },
  replyQuoteOwn: {
    backgroundColor: 'rgba(0,0,0,0.12)',
    borderColor: 'rgba(255,255,255,0.5)',
  },
  replyQuoteOther: {
    backgroundColor: 'rgba(0,0,0,0.05)',
    borderColor: colors.primary,
  },
  replyQuoteName: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  replyQuoteText: {
    fontSize: 13,
    opacity: 0.85,
  },
  popupActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  popupActionText: {
    fontSize: 15,
    fontWeight: '500',
    color: colors.textPrimary,
    marginLeft: 12,
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.95)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalCloseArea: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeButton: {
    position: 'absolute',
    top: 50,
    right: 20,
    zIndex: 10,
    padding: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 20,
  },
  fullScreenImage: {
    width: '100%',
    height: '85%',
  },
});
