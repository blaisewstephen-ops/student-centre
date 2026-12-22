// src/screens/Messages/MessagesScreen.tsx
import React, { useCallback, useEffect, useState, useRef } from 'react';
import NetInfo from '@react-native-community/netinfo';
import {
  View,
  Text,
  Image,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  TextInput,
  Keyboard,
  TouchableWithoutFeedback,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Swipeable } from 'react-native-gesture-handler';
import { Alert as SwipeAlert } from 'react-native';
import { Ionicons as SwipeIcon } from '@expo/vector-icons';
import { useRef as useSwipeRef } from 'react';
import { deleteConversation as deleteConversationRequest } from '../../services/conversation.service';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { RootStackParamList } from '../../navigation/types';
import { Conversation, Message } from '../../types/models';
import { fetchMyConversations } from '../../services/conversation.service';
import { fetchAllMessages, normalizeMessage } from '../../services/message.service';
import {
  getCachedConversations,
  saveCachedConversations,
  getCachedMessages,
  replaceCachedMessages,
  reconcileCachedMessages,
  syncCachedMessage,
} from '../../services/chat-cache.service';
import {
  cacheChatMedia,
} from '../../services/chat-media-cache.service';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { flushPendingMessageDeletes } from '../../services/message-delete-queue.service';
import AuthenticatedImage from '../../components/common/AuthenticatedImage';

type ConversationAvatarProps = {
  uri: string;
  accessibilityLabel: string;
  cacheUserId?: string;
};

const typingClearTimers: Record<string, ReturnType<typeof setTimeout>> = {};

function ConversationAvatar({
  uri,
  accessibilityLabel,
  cacheUserId,
}: ConversationAvatarProps) {
  const [imageFailed, setImageFailed] = useState(false);

  if (imageFailed) return null;

  return (
    <AuthenticatedImage
      uri={uri}
      cacheUserId={cacheUserId}
      style={styles.avatarImageOverlay}
      resizeMode="cover"
      accessibilityLabel={accessibilityLabel}
      onError={() => setImageFailed(true)}
    />
  );
}

type NavProp = NativeStackNavigationProp<RootStackParamList, 'MainTabs'>;
type TabType = 'individuals' | 'groups' | 'unread';

export default function MessagesScreen() {
  const navigation = useNavigation<NavProp>();
  const { user } = useAuth();
  const { socket, isConnected } = useSocket();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const swipeRefs = useSwipeRef<Record<string, any>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('individuals');
  
  // Search state & animations
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const inputRef = useRef<TextInput>(null);
  const hydratedUserIdRef = useRef<string | null>(null);
  const loadRequestIdRef = useRef(0);
  const backgroundSyncRequestIdRef = useRef(0);
  const isMessagesScreenFocusedRef = useRef(false);
  
  const searchBarWidth = useSharedValue(0);
  const backButtonOpacity = useSharedValue(1);

  const loadConversations = useCallback(async (isRefresh = false, refreshHistories = false) => {
    const userId = user?.id;
    const requestId = ++loadRequestIdRef.current;

    if (!userId) {
      hydratedUserIdRef.current = null;
      setConversations([]);
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }

    if (isRefresh) setIsRefreshing(true);

    try {
      // Restore this account's saved list before waiting for the network.
      if (hydratedUserIdRef.current !== userId) {
        setConversations([]);
        setIsLoading(true);

        const cached = await getCachedConversations(userId);

        if (requestId !== loadRequestIdRef.current) return;
        if (cached !== null) {
          setConversations(cached);
          setIsLoading(false);
        }

        hydratedUserIdRef.current = userId;
      }

      const data = await fetchMyConversations();

      // Ignore stale requests, including responses from a previous account.
      if (requestId !== loadRequestIdRef.current) return;

      setConversations(data);
      void saveCachedConversations(userId, data);

      // Preload missing histories without blocking the list. Download media
      // in the background only over Wi-Fi; message history can still sync on mobile.
      const syncRequestId = ++backgroundSyncRequestIdRef.current;

      void (async () => {
        for (const conversation of data) {
          if (
            !isMessagesScreenFocusedRef.current ||
            syncRequestId !== backgroundSyncRequestIdRef.current
          ) {
            return;
          }

          try {
            let history = await getCachedMessages(userId, conversation.id);

            if (
              !isMessagesScreenFocusedRef.current ||
              syncRequestId !== backgroundSyncRequestIdRef.current
            ) {
              return;
            }

            if (history === null || refreshHistories) {
              const syncStartedAt = Date.now();
              const serverHistory = await fetchAllMessages(conversation.id);

              if (
                !isMessagesScreenFocusedRef.current ||
                syncRequestId !== backgroundSyncRequestIdRef.current
              ) {
                return;
              }

              history = await reconcileCachedMessages(
                userId,
                conversation.id,
                serverHistory,
                syncStartedAt
              );
            }

            if (history === null) continue;

            // Scan cached and newly fetched messages alike. Recheck Wi-Fi
            // before every file so a network change stops further downloads.
            for (const message of history) {
              if (
                !isMessagesScreenFocusedRef.current ||
                syncRequestId !== backgroundSyncRequestIdRef.current
              ) {
                return;
              }

              const rawMediaUrl = message.attachmentUrl || message.mediaUrl;
              if (!rawMediaUrl || message.isDeleted) continue;

              const network = await NetInfo.fetch();

              if (
                !isMessagesScreenFocusedRef.current ||
                syncRequestId !== backgroundSyncRequestIdRef.current
              ) {
                return;
              }

              if (network.type !== 'wifi' || network.isConnected !== true) {
                return;
              }

              await cacheChatMedia(userId, rawMediaUrl, {
                fileName: message.attachmentName,
                mimeType: message.attachmentMimeType,
              });
            }
          } catch (error) {
            console.warn(
              '[Messages] Could not preload conversation history or media:',
              conversation.id,
              error
            );
          }
        }
      })();
    } catch (error) {
      if (requestId === loadRequestIdRef.current) {
        console.warn('[Messages] Failed to load conversations:', error);
      }
    } finally {
      if (requestId === loadRequestIdRef.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [user?.id]);

  useFocusEffect(
    useCallback(() => {
      isMessagesScreenFocusedRef.current = true;
      loadConversations(false, true);

      return () => {
        isMessagesScreenFocusedRef.current = false;
        backgroundSyncRequestIdRef.current += 1;
      };
    }, [loadConversations])
  );

  useEffect(() => {
    if (!socket) return;

    function handleNewMessage() {
      loadConversations();
    }

    socket.on('message:new', handleNewMessage);
    return () => {
      socket.off('message:new', handleNewMessage);
    };
  }, [socket, loadConversations]);

  const [typingConversations, setTypingConversations] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!socket) return;

    const clearTyping = (id: string) => {
      setTypingConversations(prev => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    };

    const handleTyping = (payload: { conversationId?: string; userId?: string; isTyping?: boolean }) => {
      const id = String(payload?.conversationId || '');
      if (!id || String(payload?.userId) === String(user?.id)) return;
      clearTimeout(typingClearTimers[id]);
      if (payload.isTyping) {
        setTypingConversations(prev => ({ ...prev, [id]: true }));
        // Safety net in case the "stopped typing" event is lost.
        typingClearTimers[id] = setTimeout(() => clearTyping(id), 8000);
      } else {
        clearTyping(id);
      }
    };

    socket.on('typing:update', handleTyping);
    return () => {
      socket.off('typing:update', handleTyping);
      Object.values(typingClearTimers).forEach(clearTimeout);
    };
  }, [socket, user?.id]);

  useEffect(() => {
    const userId = typeof user?.id === 'string' ? user.id : '';
    if (!socket || !isConnected || !userId) return;
    void flushPendingMessageDeletes(userId, socket);
  }, [socket, isConnected, user?.id]);

  useEffect(() => {
    const userId = typeof user?.id === 'string' ? user.id : '';
    if (!socket || userId.length === 0) return;

    function handleMessageSync(payload: {
      type: 'upsert' | 'deleted';
      conversationId: string;
      message?: Message;
      messageId?: string;
    }) {
      if (!payload?.conversationId) return;

      if (payload.type === 'upsert' && payload.message) {
        void syncCachedMessage(userId, payload.conversationId, {
          type: 'upsert',
          message: normalizeMessage(payload.message),
        });
      } else if (payload.type === 'deleted' && payload.messageId) {
        void syncCachedMessage(userId, payload.conversationId, {
          type: 'deleted',
          messageId: payload.messageId,
        });
        loadConversations();
      }
    }

    socket.on('message:sync', handleMessageSync);
    return () => {
      socket.off('message:sync', handleMessageSync);
    };
  }, [socket, user?.id, loadConversations]);

  const openSearch = () => {
    setIsSearchOpen(true);
    backButtonOpacity.value = withTiming(0, { duration: 150 });
    searchBarWidth.value = withTiming(1, { duration: 250 }, () => {
      runOnJS(focusInput)();
    });
  };

  const closeSearch = () => {
    Keyboard.dismiss();
    setSearchQuery('');
    setSubmittedQuery('');
    searchBarWidth.value = withTiming(0, { duration: 200 }, () => {
      runOnJS(setIsSearchOpen)(false);
    });
    backButtonOpacity.value = withTiming(1, { duration: 250 });
  };

  const handleSearchSubmit = () => {
    Keyboard.dismiss();
    setSubmittedQuery(searchQuery);
  };

  const focusInput = () => {
    inputRef.current?.focus();
  };

  const animatedSearchStyle = useAnimatedStyle(() => {
    return {
      width: `${searchBarWidth.value * 100}%`,
      opacity: searchBarWidth.value,
      position: 'absolute',
      right: 0,
      zIndex: 10,
    };
  });

  const animatedBackButtonStyle = useAnimatedStyle(() => {
    return {
      opacity: backButtonOpacity.value,
      width: backButtonOpacity.value === 0 ? 0 : 34,
      marginRight: backButtonOpacity.value === 0 ? 0 : 8,
      overflow: 'hidden',
    };
  });

  function getOtherParticipant(conversation: Conversation) {
    if (conversation.isGroup) return null;
    return conversation.participants.find((p) => p.id !== user?.id);
  }

  function getDisplayName(conversation: Conversation): string {
    if (conversation.isGroup) return conversation.groupName || 'Group Chat';
    const other = getOtherParticipant(conversation);
    return other?.displayName || 'Unknown User';
  }

  function getLastMessagePreview(conversation: Conversation): string {
    if (!conversation.lastMessage) return 'No messages yet';
    if (conversation.lastMessage.isDeleted) return 'This message was deleted';

    if (conversation.lastMessage.attachmentType === 'audio') {
      const sender = conversation.lastMessage.sender;
      if (sender?.id === user?.id) return 'You sent a voice note';

      const otherParticipant = getOtherParticipant(conversation);
      const senderName =
        sender?.displayName ||
        otherParticipant?.displayName ||
        getDisplayName(conversation);
      const firstName = senderName.trim().split(/\s+/)[0];

      return `${firstName} sent a voice note`;
    }

    return conversation.lastMessage.content || 'Sent an attachment';
  }

  function getTimestamp(conversation: Conversation): string {
    if (!conversation.lastMessage?.createdAt) return '';
    const date = new Date(conversation.lastMessage.createdAt);
    const now = new Date();
    
    if (date.toDateString() === now.toDateString()) {
      return 'Today';
    }
    
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Yesterday';
    }
    
    return date.toLocaleDateString();
  }

  function getUnreadCount(conversation: Conversation): number {
    return (conversation as any).unreadCount || 0;
  }

  function openChat(conversation: Conversation) {
    navigation.navigate('ChatModal', {
      conversationId: conversation.id,
      conversationName: getDisplayName(conversation),
    });
  }

  // Filter conversations by Tab and Submitted Search Query
  const filteredConversations = conversations.filter((item) => {
    if (activeTab === 'individuals' && item.isGroup) return false;
    if (activeTab === 'groups' && !item.isGroup) return false;
    if (activeTab === 'unread' && getUnreadCount(item) === 0) return false;

    if (submittedQuery.trim() !== '') {
      const name = getDisplayName(item).toLowerCase();
      const preview = getLastMessagePreview(item).toLowerCase();
      const query = submittedQuery.toLowerCase();
      return name.includes(query) || preview.includes(query);
    }

    return true;
  });

  function confirmDeleteConversation(item: Conversation) {
    const id = String((item as any)._id || (item as any).id);
    SwipeAlert.alert(
      'Delete chat?',
      `Delete your conversation with ${getDisplayName(item)}? This only removes it for you.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => swipeRefs.current[id]?.close() },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteConversationRequest(id);
              setConversations((current) =>
                current.filter((c) => String((c as any)._id || (c as any).id) !== id)
              );
            } catch {
              swipeRefs.current[id]?.close();
              SwipeAlert.alert('Could not delete', 'Check your connection and try again.');
            }
          },
        },
      ]
    );
  }

  function renderItem({ item }: { item: Conversation }) {
    const id = String((item as any)._id || (item as any).id);
    return (
      <Swipeable
        ref={(instance) => {
          swipeRefs.current[id] = instance;
        }}
        overshootLeft={false}
        friction={2}
        leftThreshold={40}
        renderLeftActions={() => (
          <TouchableOpacity
            style={{ width: 88, backgroundColor: '#DC2626', justifyContent: 'center', alignItems: 'center' }}
            onPress={() => confirmDeleteConversation(item)}
            accessibilityRole="button"
            accessibilityLabel="Delete conversation"
          >
            <SwipeIcon name="trash-outline" size={24} color="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontWeight: '700', marginTop: 4, fontSize: 12 }}>Delete</Text>
          </TouchableOpacity>
        )}
      >
        <View style={{ backgroundColor: colors.background }}>{renderConversationRow({ item })}</View>
      </Swipeable>
    );
  }

  function renderConversationRow({ item }: { item: Conversation }) {
    const other = getOtherParticipant(item);
    const isOnline = other?.status === 'online';
    const unreadCount = getUnreadCount(item);
    const timestamp = getTimestamp(item);

    return (
      <TouchableOpacity style={styles.row} onPress={() => openChat(item)}>
        <View style={styles.avatarContainer}>
          <View style={styles.avatarPlaceholder}>
            <Text style={styles.avatarInitial}>
              {getDisplayName(item).charAt(0).toUpperCase()}
            </Text>
          </View>
          {other?.avatarUrl ? (
            <ConversationAvatar
              uri={other.avatarUrl}
              cacheUserId={user?.id}
              accessibilityLabel={`${getDisplayName(item)} profile photo`}
            />
          ) : null}
          {isOnline && <View style={styles.onlineDot} />}
        </View>

        <View style={styles.rowContent}>
          <Text style={styles.name} numberOfLines={1}>
            {getDisplayName(item)}
          </Text>
          {typingConversations[String((item as any)._id || (item as any).id)] ? (
            <Text
              style={[styles.preview, { color: colors.primary, fontWeight: '600' }]}
              numberOfLines={1}
            >
              Typing...
            </Text>
          ) : (
            <Text style={styles.preview} numberOfLines={1}>
              {getLastMessagePreview(item)}
            </Text>
          )}
        </View>

        <View style={styles.rightContainer}>
          {unreadCount > 0 ? (
            <View style={styles.badgeContainer}>
              <Text style={styles.badgeText}>{unreadCount}</Text>
            </View>
          ) : (
            <View style={styles.badgePlaceholder} />
          )}
          <Text style={styles.timestamp}>{timestamp}</Text>
        </View>
      </TouchableOpacity>
    );
  }

  if (isLoading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <TouchableWithoutFeedback onPress={closeSearch}>
      <View style={styles.container}>
        {/* Header Section */}
        <View style={styles.headerContainer}>
          <View style={styles.headerLeft}>
            <Animated.View style={animatedBackButtonStyle}>
              <TouchableOpacity
                style={styles.iconButton}
                onPress={() => navigation.goBack()}
              >
                <Ionicons name="chevron-back" size={26} color={colors.textPrimary} />
              </TouchableOpacity>
            </Animated.View>
            <Text style={styles.headerTitle}>Messages</Text>
          </View>

          <View style={styles.headerRightContainer}>
            <Animated.View style={[styles.searchBarContainer, animatedSearchStyle]}>
              <TextInput
                ref={inputRef}
                style={styles.searchInput}
                placeholder="Search messages..."
                placeholderTextColor={colors.textSecondary}
                value={searchQuery}
                onChangeText={(text) => {
                  setSearchQuery(text);
                  if (text.trim() === '') {
                    setSubmittedQuery('');
                  }
                }}
                onSubmitEditing={handleSearchSubmit}
                returnKeyType="search"
              />
              <TouchableOpacity
                onPress={handleSearchSubmit}
                style={styles.searchActionButton}
              >
                <Ionicons name="search" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </Animated.View>

            <TouchableOpacity 
              style={styles.searchIconButton} 
              onPress={openSearch}
              activeOpacity={0.7}
            >
              <Ionicons name="search" size={20} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Tabs Section */}
        <View style={styles.tabsContainer}>
          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'individuals' && styles.activeTabButton]}
            onPress={() => setActiveTab('individuals')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'individuals' && { color: colors.primary, fontWeight: '700' },
              ]}
            >
              Individuals
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'groups' && styles.activeTabButton]}
            onPress={() => setActiveTab('groups')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'groups' && { color: colors.primary, fontWeight: '700' },
              ]}
            >
              Groups
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'unread' && styles.activeTabButton]}
            onPress={() => setActiveTab('unread')}
          >
            <Text
              style={[
                styles.tabText,
                activeTab === 'unread' && { color: colors.primary, fontWeight: '700' },
              ]}
            >
              Unread
            </Text>
          </TouchableOpacity>
        </View>

        {/* Messages List / Content */}
        {filteredConversations.length === 0 ? (
          <View style={styles.centerContainer}>
            <Text style={styles.emptyText}>No conversations found</Text>
            <Text style={styles.emptySubtext}>
              {submittedQuery ? 'Try a different search term' : 'Head to Explore to find people to chat with'}
            </Text>
          </View>
        ) : (
          <FlatList
            data={filteredConversations}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={() => loadConversations(true, true)}
                tintColor={colors.primary}
              />
            }
          />
        )}
      </View>
    </TouchableWithoutFeedback>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  headerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    position: 'relative',
    height: 60,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconButton: {
    padding: 4,
  },
  headerTitle: {
    color: colors.textPrimary,
    fontSize: 24,
    fontWeight: 'bold',
  },
  headerRightContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flex: 1,
    height: 40,
    position: 'relative',
  },
  searchIconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#e5e5e5',
    justifyContent: 'center',
    alignItems: 'center',
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#e5e5e5',
    borderRadius: 20,
    paddingHorizontal: 12,
    height: 40,
    overflow: 'hidden',
  },
  searchInput: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 15,
    paddingVertical: 0,
  },
  searchActionButton: {
    padding: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tabsContainer: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 10,
  },
  tabButton: {
    backgroundColor: '#e5e5e5',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 16,
  },
  activeTabButton: {},
  tabText: {
    color: colors.textSecondary,
    fontSize: 14,
    fontWeight: '500',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
  },
  emptyText: {
    color: colors.textPrimary,
    fontSize: 17,
    fontWeight: '600',
    marginBottom: 6,
  },
  emptySubtext: {
    color: colors.textSecondary,
    fontSize: 14,
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  avatarContainer: {
    marginRight: 12,
  },
  avatarImage: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  avatarImageOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  avatarPlaceholder: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarInitial: {
    color: colors.white,
    fontSize: 20,
    fontWeight: '700',
  },
  onlineDot: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.online,
    borderWidth: 2,
    borderColor: colors.background,
  },
  rowContent: {
    flex: 1,
    marginRight: 8,
  },
  name: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 3,
  },
  preview: {
    color: colors.textSecondary,
    fontSize: 14,
  },
  rightContainer: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    minWidth: 60,
  },
  badgeContainer: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    minWidth: 20,
    alignItems: 'center',
    marginBottom: 4,
  },
  badgePlaceholder: {
    height: 18,
    marginBottom: 4,
  },
  badgeText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: 'bold',
  },
  timestamp: {
    color: colors.textSecondary,
    fontSize: 12,
  },
});
