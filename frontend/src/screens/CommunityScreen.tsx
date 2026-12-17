import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Image,
  TouchableWithoutFeedback,
  Keyboard,
  Alert,
} from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { colors } from '../theme/colors';
import AuthenticatedImage from '../components/common/AuthenticatedImage';
import { fetchUserDirectoryPage, fetchMyPeersPage, fetchMyPeerRequests, requestPeer, cancelPeerRequest } from '../services/user.service';
import { createConversation } from '../services/conversation.service';

interface CommunityUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  status: 'online' | 'offline' | 'away';
  program?: string;
}

type CommunityTab = 'explore' | 'peers';

export default function CommunityScreen() {
  const navigation = useNavigation<any>();
  const { user } = useAuth();

  const [activeTab, setActiveTab] = useState<CommunityTab>('explore');
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<CommunityUser[]>([]);
  const [peers, setPeers] = useState<CommunityUser[]>([]);
  const [requestingPeerId, setRequestingPeerId] = useState<string | null>(null);
  const [cancellingPeerId, setCancellingPeerId] = useState<string | null>(null);
  const [pendingRequestIds, setPendingRequestIds] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [directoryLoadError, setDirectoryLoadError] = useState(false);
  const [hasMoreUsers, setHasMoreUsers] = useState(false);
  const [hasMorePeers, setHasMorePeers] = useState(false);
  const [loadingMoreTab, setLoadingMoreTab] = useState<CommunityTab | null>(null);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const usersOffsetRef = useRef(0);
  const peersOffsetRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const requestGenerationRef = useRef(0);


  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 2800);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  useFocusEffect(
    useCallback(() => {
      let isActive = true;
      const focusGeneration = ++requestGenerationRef.current;
      loadingMoreRef.current = false;
      setLoadingMoreTab(null);

      async function loadDirectory() {
        setIsLoading(true);
        setDirectoryLoadError(false);
        setLoadMoreError(false);
        setUsers([]);
        setPeers([]);
        setHasMoreUsers(false);
        setHasMorePeers(false);
        usersOffsetRef.current = 0;
        peersOffsetRef.current = 0;

        try {
          const [usersPage, peersPage, fetchedRequests] = await Promise.all([
            fetchUserDirectoryPage(0),
            fetchMyPeersPage(0),
            fetchMyPeerRequests(),
          ]);

          if (!isActive) return;

          const mapUser = (u: any): CommunityUser => ({
            id: u.id,
            username: u.username,
            displayName: u.displayName || u.username || 'Unknown',
            avatarUrl: u.avatarUrl || null,
            status: u.status || 'offline',
            program: u.program || undefined,
          });

          setUsers(usersPage.users.map(mapUser));
          setPeers(peersPage.users.map(mapUser));
          usersOffsetRef.current = usersPage.nextOffset;
          peersOffsetRef.current = peersPage.nextOffset;
          setHasMoreUsers(usersPage.hasMore);
          setHasMorePeers(peersPage.hasMore);
          setPendingRequestIds(fetchedRequests);
        } catch (error) {
          console.warn('[Community] Directory loading error:', error);
          if (isActive) {
            setDirectoryLoadError(true);
          }
        } finally {
          if (isActive) setIsLoading(false);
        }
      }

      void loadDirectory();

      return () => {
        isActive = false;
        if (requestGenerationRef.current === focusGeneration) {
          requestGenerationRef.current += 1;
          loadingMoreRef.current = false;
        }
      };
    }, [])
  );

  const handleLoadMore = useCallback(async () => {
    const tab = activeTab;
    const hasMore = tab === 'explore' ? hasMoreUsers : hasMorePeers;

    if (loadingMoreRef.current || !hasMore || isLoading) return;

    loadingMoreRef.current = true;
    const requestGeneration = requestGenerationRef.current;
    setLoadingMoreTab(tab);
    setLoadMoreError(false);

    try {
      const offset = tab === 'explore'
        ? usersOffsetRef.current
        : peersOffsetRef.current;

      const page = tab === 'explore'
        ? await fetchUserDirectoryPage(offset)
        : await fetchMyPeersPage(offset);

      const mapUser = (u: any): CommunityUser => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName || u.username || 'Unknown',
        avatarUrl: u.avatarUrl || null,
        status: u.status || 'offline',
        program: u.program || undefined,
      });

      if (requestGeneration !== requestGenerationRef.current) return;

      const incomingUsers = page.users.map(mapUser);

      if (tab === 'explore') {
        setUsers((current) => {
          const existingIds = new Set(current.map((item) => item.id));
          return [...current, ...incomingUsers.filter((item) => !existingIds.has(item.id))];
        });
        usersOffsetRef.current = page.nextOffset;
        setHasMoreUsers(page.hasMore);
      } else {
        setPeers((current) => {
          const existingIds = new Set(current.map((item) => item.id));
          return [...current, ...incomingUsers.filter((item) => !existingIds.has(item.id))];
        });
        peersOffsetRef.current = page.nextOffset;
        setHasMorePeers(page.hasMore);
      }
    } catch (error) {
      console.warn('[Community] Could not load more students:', error);
      setLoadMoreError(true);
    } finally {
      if (requestGeneration === requestGenerationRef.current) {
        loadingMoreRef.current = false;
        setLoadingMoreTab(null);
      }
    }
  }, [activeTab, hasMoreUsers, hasMorePeers, isLoading]);

  const handleRequestPeer = useCallback(async (targetUser: CommunityUser) => {
    if (requestingPeerId || cancellingPeerId) return;

    setRequestingPeerId(targetUser.id);
    try {
      await requestPeer(targetUser.id);
      setPendingRequestIds((current) =>
        current.includes(targetUser.id) ? current : [...current, targetUser.id]
      );
      setToastMessage('Peer requested successfully');
    } catch (error: any) {
      console.warn('[Community] Peer request error:', error);
      Alert.alert(
        'Request failed',
        error?.response?.data?.message || 'Please check your connection and try again.'
      );
    } finally {
      setRequestingPeerId(null);
    }
  }, [requestingPeerId, cancellingPeerId]);

  const handleCancelPeerRequest = useCallback(async (targetUser: CommunityUser) => {
    if (requestingPeerId || cancellingPeerId) return;

    setCancellingPeerId(targetUser.id);
    try {
      await cancelPeerRequest(targetUser.id);
      setPendingRequestIds((current) =>
        current.filter((id) => id !== targetUser.id)
      );
      setToastMessage('Peer request cancelled');
    } catch (error: any) {
      console.warn('[Community] Cancel peer request error:', error);
      Alert.alert(
        'Cancellation failed',
        error?.response?.data?.message || 'Please check your connection and try again.'
      );
    } finally {
      setCancellingPeerId(null);
    }
  }, [requestingPeerId, cancellingPeerId]);

  const handleOpenChat = useCallback(async (targetUser: CommunityUser) => {
    if (!user) {
      Alert.alert('Sign in required', 'Please sign in to message students.');
      return;
    }

    try {
      const conversation = await createConversation(targetUser.id);

      navigation.navigate('ChatModal', {
        conversationId: conversation.id,
        conversationName: targetUser.displayName,
      });
    } catch (error: any) {
      console.warn('[Community] Open chat error:', error);
      Alert.alert(
        'Conversation Error',
        error?.message || 'Could not open a conversation with this student.'
      );
    }
  }, [user, navigation]);

  const normalizedQuery = query.trim().toLowerCase();
  const sourceUsers = activeTab === 'explore' ? users : peers;
  const displayedUsers = sourceUsers.filter((item) => {
    if (item.id === user?.id) return false;
    if (!normalizedQuery) return true;
    return (
      item.displayName.toLowerCase().includes(normalizedQuery) ||
      item.username.toLowerCase().includes(normalizedQuery) ||
      (item.program || '').toLowerCase().includes(normalizedQuery)
    );
  });

  const renderUserCard = useCallback(
    ({ item }: { item: CommunityUser }) => (
      <View style={styles.userCard}>
        <TouchableOpacity
          style={styles.userIdentity}
          onPress={() => navigation.navigate('UserProfile', { userId: item.id })}
          accessibilityRole="button"
          accessibilityLabel={`View ${item.displayName}'s profile`}
        >
        {item.avatarUrl ? (
          <AuthenticatedImage
            uri={item.avatarUrl}
            style={styles.avatarImage}
            resizeMode="cover"
            accessibilityLabel={`${item.displayName}'s profile photo`}
          />
        ) : (
          <View style={[styles.avatarImage, styles.avatarFallback]}>
            <Text style={styles.avatarInitial}>
              {(item.displayName || item.username || '?')
                .charAt(0)
                .toUpperCase()}
            </Text>
          </View>
        )}

        <View style={styles.userInfoContainer}>
          <Text style={styles.displayName} numberOfLines={1}>
            {item.displayName}
          </Text>

          <Text style={styles.institutionText} numberOfLines={1}>
            {item.program || 'Programme not specified'}
          </Text>
        </View>
        </TouchableOpacity>

        {activeTab === 'explore' ? (
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() =>
              pendingRequestIds.includes(item.id)
                ? handleCancelPeerRequest(item)
                : handleRequestPeer(item)
            }
            disabled={requestingPeerId === item.id || cancellingPeerId === item.id}
            accessibilityRole="button"
            accessibilityState={{
              disabled: requestingPeerId === item.id || cancellingPeerId === item.id
            }}
          >
            <Text style={styles.actionButtonText}>
              {requestingPeerId === item.id
                ? 'Requesting ...'
                : cancellingPeerId === item.id
                  ? 'Cancelling...'
                  : pendingRequestIds.includes(item.id)
                    ? 'Cancel request'
                    : 'Request peer'}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => handleOpenChat(item)}
          >
            <Text style={styles.actionButtonText}>Message</Text>
          </TouchableOpacity>
        )}
      </View>
    ),
    [activeTab, handleOpenChat, handleRequestPeer, handleCancelPeerRequest, requestingPeerId, cancellingPeerId, pendingRequestIds]
  );

  return (
    <TouchableWithoutFeedback
      onPress={Keyboard.dismiss}
      accessible={false}
    >
      <View style={styles.container}>
        {/* Original search bar */}
        <View style={styles.searchBarWrapper}>
          <View style={styles.searchInputContainer}>
            <TextInput
              style={styles.searchInput}
              placeholder="Search by name or username"
              placeholderTextColor={colors.textSecondary}
              value={query}
              onChangeText={(value) => {
                setQuery(value);

              }}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
            />

            {query.length > 0 ? (
              <TouchableOpacity
                style={styles.searchIconButton}
                onPress={() => {
                  setQuery('');

                }}
              >
                <Ionicons
                  name="close"
                  size={22}
                  color={colors.primary}
                />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={styles.searchIconButton}
                onPress={() => Keyboard.dismiss()}
              >
                <Ionicons
                  name="search"
                  size={22}
                  color={colors.primary}
                />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Original Explore and Peers tabs */}
        <View style={styles.tabsContainer}>
          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === 'explore' && styles.tabButtonActive,
            ]}
            onPress={() => setActiveTab('explore')}
          >
            <Text
              style={[
                styles.tabTitle,
                activeTab === 'explore' && styles.tabTitleActive,
              ]}
            >
              Explore
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === 'peers' && styles.tabButtonActive,
            ]}
            onPress={() => setActiveTab('peers')}
          >
            <Text
              style={[
                styles.tabTitle,
                activeTab === 'peers' && styles.tabTitleActive,
              ]}
            >
              Peers
            </Text>
          </TouchableOpacity>
        </View>

        {/* Student list */}
        <View style={styles.contentArea}>
          {isLoading ? (
            <View style={styles.centerContainer}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : directoryLoadError ? (
            <View style={styles.centerContainer}>
              <Text style={styles.directoryErrorText}>
                Oops! Couldn't load students. Please check your internet connection and try again.
              </Text>
            </View>
          ) : displayedUsers.length === 0 ? (
            <View style={styles.centerContainer}>
              <Text style={styles.emptyText}>
                {query.trim()
                  ? 'No users found'
                  : activeTab === 'peers'
                    ? 'You have not added any peers yet'
                    : 'No students are available yet'}
              </Text>
            </View>
          ) : (
            <FlatList
              data={displayedUsers}
              keyExtractor={(item) => item.id}
              renderItem={renderUserCard}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.listContent}
              onEndReached={() => {
                void handleLoadMore();
              }}
              onEndReachedThreshold={0.5}
              ListFooterComponent={
                loadingMoreTab === activeTab ? (
                  <View style={{ paddingVertical: 16 }}>
                    <ActivityIndicator size="small" color={colors.primary} />
                  </View>
                ) : loadMoreError ? (
                  <TouchableOpacity
                    onPress={() => {
                      void handleLoadMore();
                    }}
                    style={{ paddingVertical: 16, alignItems: 'center' }}
                  >
                    <Text style={{ color: colors.primary, fontWeight: '700' }}>
                      Couldn't load more students. Tap to retry.
                    </Text>
                  </TouchableOpacity>
                ) : null
              }
            />
          )}
        </View>

        {toastMessage && (
          <View style={styles.toastContainer} accessibilityLiveRegion="polite">
            <Text style={styles.toastText}>{toastMessage}</Text>
          </View>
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
  searchBarWrapper: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  searchInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 25,
    paddingHorizontal: 16,
    height: 48,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: colors.textPrimary,
    height: '100%',
  },
  searchIconButton: {
    padding: 4,
    marginLeft: 8,
  },
  tabsContainer: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    marginVertical: 8,
    gap: 12,
  },
  tabButton: {
    flex: 1,
    backgroundColor: '#EAEAEA',
    paddingVertical: 10,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabButtonActive: {
    backgroundColor: '#E2EFE7',
  },
  tabTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  tabTitleActive: {
    color: colors.primary,
    fontWeight: '700',
  },
  contentArea: {
    flex: 1,
    marginTop: 4,
  },
  listContent: {
    paddingBottom: 24,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
  },
  emptyText: {
    color: colors.textSecondary,
    fontSize: 15,
    textAlign: 'center',
  },
  directoryErrorText: {
    color: colors.primary,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 24,
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.background,
  },
  userIdentity: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarImage: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surfaceLight,
  },
  avatarFallback: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarInitial: {
    color: colors.primary,
    fontSize: 21,
    fontWeight: '700',
  },
  userInfoContainer: {
    flex: 1,
    marginLeft: 14,
    justifyContent: 'center',
  },
  displayName: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 2,
  },
  institutionText: {
    color: colors.textSecondary,
    fontSize: 13,
  },
  actionButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionButtonText: {
    color: colors.white,
    fontSize: 13,
    fontWeight: '600',
  },
  disabledActionButton: {
    backgroundColor: colors.primary,
    borderWidth: 0,
    borderRadius: 24,
  },
  disabledActionButtonText: {
    color: colors.white,
    fontSize: 13,
    fontWeight: '600',
  },
  toastContainer: {
    position: 'absolute',
    bottom: 12,
    left: 20,
    right: 20,
    backgroundColor: 'rgba(30,30,30,0.92)',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  toastText: {
    color: colors.white,
    fontSize: 13,
    fontWeight: '600',
  },
});
