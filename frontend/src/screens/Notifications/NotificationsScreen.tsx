import React, { useCallback, useEffect, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  FlatList,
  Image,
  SafeAreaView,
  Modal,
  StatusBar,
  TouchableWithoutFeedback,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { getMediaUrl } from '../../services/api';
import { fetchCallInvitation } from '../../services/call.service';
import {
  AppNotification,
  fetchMyNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  acceptPeerRequest,
  rejectPeerRequest,
  respondToElectionInvitation,
  muteUser,
} from '../../services/notification.service';
import { useNotifications } from '../../context/NotificationContext';

const COLORS = {
  primary: '#2E7D32',
  background: '#E8F5E9',
  white: '#FFFFFF',
  textPrimary: '#1F2937',
  textSecondary: '#6B7280',
  border: '#E0E0E0',
  danger: '#EF4444',
};

export default function NotificationsScreen() {
  const navigation = useNavigation<any>();
  const { refreshUnreadCount } = useNotifications();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [selectedItem, setSelectedItem] = useState<AppNotification | null>(null);
  const [menuVisible, setMenuVisible] = useState(false);
  const [statusClock, setStatusClock] = useState(Date.now());
  const [visibleCount, setVisibleCount] = useState(10);

  useEffect(() => {
    const timer = setInterval(() => setStatusClock(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const result = await fetchMyNotifications();
      setNotifications(result.notifications);
      await refreshUnreadCount();
    } catch (error: any) {
      console.warn('[Notifications] Load failed:', error?.message || error);
      Alert.alert('Notifications', 'Could not load notifications. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [refreshUnreadCount]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      void loadNotifications();
    }, [loadNotifications])
  );

  const handleMarkAllAsRead = async () => {
    if (markingAllRead || !notifications.some(item => !item.isRead)) return;

    setMarkingAllRead(true);
    try {
      await markAllNotificationsRead();
      setNotifications(prev => prev.map(item => ({ ...item, isRead: true })));
      await refreshUnreadCount();
    } catch (error: any) {
      Alert.alert(
        'Notifications',
        error?.response?.data?.message || 'Could not mark notifications as read. Please try again.'
      );
    } finally {
      setMarkingAllRead(false);
    }
  };

  const getTitle = (item: AppNotification) =>
    item.sender?.displayName || item.sender?.username || 'Student Centre';

  const getSubtitle = (item: AppNotification) => {
    if (item.type === 'peer_request') return 'Requested to connect with you';
    return item.content || 'You have a new notification';
  };

  const handleOpen = async (item: AppNotification) => {
    try {
      if (!item.isRead) {
        await markNotificationRead(item._id);
        setNotifications(prev =>
          prev.map(n => n._id === item._id ? { ...n, isRead: true } : n)
        );
        await refreshUnreadCount();
      }

      const electionNotificationTypes = [
        'election_registration',
        'election_campaign',
        'election_voting',
        'election_result',
        'election_lecturer',
        'election_lecturer_reminder',
        'election_admin_review',
        'election_winner_congratulations',
        'election_leader_announcement',
      ];

      if (electionNotificationTypes.includes(item.type)) {
        if (!item.electionId || !/^[a-f0-9]{24}$/i.test(item.electionId)) {
          Alert.alert(
            'Election unavailable',
            'This notification has no valid election link.'
          );
          return;
        }

        navigation.navigate('Election', {
          electionId: item.electionId,
          notificationType: item.type as
            | 'election_registration'
            | 'election_campaign'
            | 'election_voting'
            | 'election_result'
            | 'election_lecturer'
            | 'election_lecturer_reminder'
            | 'election_admin_review'
            | 'election_winner_congratulations'
            | 'election_leader_announcement',
        });
        return;
      }

      if ((item.type as string) === 'account_deletion') {
        navigation.navigate('MainTabs', { screen: 'SecurityPrivacy' });
        return;
      }

      if (item.type === 'academic_calendar' &&
          (item.academicCampaignType === 'semester_completion' ||
           item.academicCampaignType === 'semester_commencement')) {
        if (!/^[a-f0-9]{24}$/i.test(item._id)) {
          Alert.alert('Campaign unavailable', 'This campaign link is invalid.');
          return;
        }
        navigation.navigate('AcademicCampaign', {
          notificationId: item._id,
        });
        return;
      }

      if (item.type === 'academic_calendar') {
        navigation.navigate('MainTabs', {
          screen: 'Settings',
          params: { openAcademicCalendar: true },
        });
        return;
      }

      if (item.type === 'event') {
        if (!item.eventId || !/^[a-f0-9]{24}$/i.test(item.eventId)) {
          Alert.alert('Event unavailable', 'This notification has no valid event link.');
          return;
        }

        navigation.navigate('MainTabs', {
          screen: 'AppTabs',
          params: {
            screen: 'LiveEventsTab',
            params: { openEventId: item.eventId },
          },
        });
        return;
      }

      if (item.type === 'discussion') {
        const validId = (value?: string) =>
          typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);

        if (
          !validId(item.postId) ||
          !validId(item.discussionId) ||
          (item.discussionKind !== 'comment' && item.discussionKind !== 'challenge') ||
          (item.parentDiscussionId && !validId(item.parentDiscussionId))
        ) {
          Alert.alert('Discussion unavailable', 'This notification has an invalid discussion link.');
          return;
        }

        navigation.navigate('MainTabs', {
          screen: 'AppTabs',
          params: {
            screen: 'HomeTab',
            params: {
              openDiscussion: {
                postId: item.postId!,
                discussionId: item.discussionId!,
                discussionKind: item.discussionKind,
                ...(item.parentDiscussionId
                  ? { parentDiscussionId: item.parentDiscussionId }
                  : {}),
              },
            },
          },
        });
        return;
      }

      if (item.type === 'incoming_call') {
        if (!item.callId || !/^[a-f\d]{24}$/i.test(item.callId)) {
          Alert.alert('Call unavailable', 'This notification has no valid call invitation.');
          return;
        }

        const call = await fetchCallInvitation(item.callId);

        if (call.status !== 'ringing' && call.status !== 'active') {
          Alert.alert('Call unavailable', 'This call invitation has expired or ended.');
          return;
        }

        navigation.navigate('Call', { callId: item.callId });
        return;
      }

      if (item.type === 'message') {
        const conversationId =
          typeof item.relatedConversation === 'string'
            ? item.relatedConversation
            : item.relatedConversation?._id;

        if (!conversationId) {
          Alert.alert('Conversation unavailable', 'This notification has no linked conversation.');
          return;
        }

        navigation.navigate('ChatModal', {
          conversationId,
          conversationName: getTitle(item),
        });
      }
    } catch {
      Alert.alert('Notifications', 'Could not open this notification.');
    }
  };

  const handleAccept = async (item: AppNotification) => {
    const senderId = item.sender?._id;
    if (!senderId) {
      Alert.alert('Request unavailable', 'The requester information is missing.');
      return;
    }
    setBusyId(item._id);
    try {
      await acceptPeerRequest(senderId);
      await loadNotifications();
      Alert.alert('Peer request accepted', `${getTitle(item)} is now your peer.`);
    } catch (error: any) {
      Alert.alert('Could not accept request', error?.response?.data?.message || 'Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (item: AppNotification) => {
    const senderId = item.sender?._id;
    if (!senderId) return;
    setBusyId(item._id);
    try {
      await rejectPeerRequest(senderId);
      await loadNotifications();
    } catch (error: any) {
      Alert.alert('Could not decline request', error?.response?.data?.message || 'Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const handleElectionResponse = async (
    item: AppNotification,
    decision: 'register' | 'not_interested'
  ) => {
    setBusyId(item._id);
    try {
      await respondToElectionInvitation(item._id, decision);
      setNotifications(prev =>
        prev.map(n =>
          n._id === item._id
            ? { ...n, actionTaken: true, isRead: true }
            : n
        )
      );
      await refreshUnreadCount();

      Alert.alert(
        decision === 'register' ? 'Registration successful' : 'Response recorded',
        decision === 'register'
          ? 'You have joined the aspirants for this leadership election.'
          : 'You have chosen not to participate in this election.'
      );
    } catch (error: any) {
      Alert.alert(
        'Election invitation',
        error?.response?.data?.message || 'Could not submit your response. Please try again.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMute = async () => {
    const senderId = selectedItem?.sender?._id;
    const senderName = selectedItem?.sender?.displayName
      || selectedItem?.sender?.username
      || 'this user';

    if (!senderId) {
      Alert.alert('Mute unavailable', 'Sender information is missing.');
      return;
    }

    setMenuVisible(false);
    setBusyId(selectedItem!._id);
    try {
      await muteUser(senderId);
      Alert.alert('Notifications muted', `You will no longer receive message notifications from ${senderName}.`);
    } catch (error: any) {
      Alert.alert('Mute failed', error?.response?.data?.message || 'Could not mute this user.');
    } finally {
      setBusyId(null);
      setSelectedItem(null);
    }
  };

  const handleDelete = async () => {
    if (!selectedItem) return;
    const id = selectedItem._id;
    setMenuVisible(false);
    setBusyId(id);
    try {
      await deleteNotification(id);
      setNotifications(prev => prev.filter(n => n._id !== id));
      await refreshUnreadCount();
    } catch {
      Alert.alert('Delete failed', 'Could not delete this notification.');
    } finally {
      setBusyId(null);
      setSelectedItem(null);
    }
  };

  // ---- 10 at a time, with one grey timestamp per 10-minute window ----
  const WINDOW_MS = 10 * 60 * 1000;
  const visibleNotifications = notifications.slice(0, visibleCount);

  const timeOf = (item: AppNotification): number => {
    const value = new Date((item as any).createdAt).getTime();
    return Number.isFinite(value) ? value : 0;
  };
  const windowOf = (item: AppNotification): number => Math.floor(timeOf(item) / WINDOW_MS);

  const formatStamp = (time: number): string => {
    if (!time) return '';
    const date = new Date(time);
    const hours = date.getHours();
    const clock = `${hours % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
    const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dayDiff = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86400000);
    if (dayDiff === 0) return clock;
    if (dayDiff === 1) return `Yesterday, ${clock}`;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const year = date.getFullYear() === new Date().getFullYear() ? '' : ` ${date.getFullYear()}`;
    return `${date.getDate()} ${months[date.getMonth()]}${year}, ${clock}`;
  };

  // The stamp shows the time of the first notification received in that window.
  const stampFor = (item: AppNotification): string => {
    const bucket = windowOf(item);
    let earliest = timeOf(item);
    for (const other of notifications) {
      if (windowOf(other) === bucket) earliest = Math.min(earliest, timeOf(other));
    }
    return formatStamp(earliest);
  };

  const renderItemWithStamp = ({ item, index }: { item: AppNotification; index: number }) => {
    const next = visibleNotifications[index + 1];
    const showStamp = !next || windowOf(next) !== windowOf(item);
    return (
      <View>
        {renderItem({ item })}
        {showStamp ? (
          <Text style={{ alignSelf: 'flex-end', marginRight: 6, marginTop: -4, marginBottom: 10, fontSize: 11, color: '#8A8F98' }}>
            {stampFor(item)}
          </Text>
        ) : null}
      </View>
    );
  };

  const renderItem = ({ item }: { item: AppNotification }) => {
    const isPeerRequest = item.type === 'peer_request' || item.type === 'friend_request';
    const isEvent = item.type === 'event';
    const avatar = getMediaUrl(item.sender?.avatarUrl);
    const eventAvatar = getMediaUrl(item.eventThumbnailUrl);
    const eventTitle = item.eventTitle || 'Event invitation';
    const eventStart = item.eventStartAt ? new Date(item.eventStartAt).getTime() : NaN;
    const eventEnd = item.eventEndAt ? new Date(item.eventEndAt).getTime() : NaN;
    const eventStatus =
      item.eventAction === 'ended' ||
      (Number.isFinite(eventEnd) && eventEnd <= statusClock)
        ? 'Ended'
        : Number.isFinite(eventStart) && eventStart > statusClock
          ? 'Upcoming'
          : Number.isFinite(eventStart) && eventStart <= statusClock
            ? 'Ongoing'
            : 'Status unavailable';
    const isOngoing = eventStatus === 'Ongoing';

    return (
      <TouchableOpacity
        style={[styles.notificationItem, !item.isRead && styles.unreadItem]}
        activeOpacity={0.8}
        onPress={() => void handleOpen(item)}
      >
        {isEvent && eventAvatar ? (
          <Image source={{ uri: eventAvatar }} style={styles.avatar} />
        ) : isEvent ? (
          <View style={styles.avatarFallback}>
            <Text style={styles.avatarLetter}>
              {eventTitle.charAt(0).toUpperCase()}
            </Text>
          </View>
        ) : avatar ? (
          <Image source={{ uri: avatar }} style={styles.avatar} />
        ) : (
          <View style={styles.avatarFallback}>
            <Text style={styles.avatarLetter}>{getTitle(item).charAt(0).toUpperCase()}</Text>
          </View>
        )}

        <View style={styles.contentContainer}>
          <Text style={styles.itemTitle} numberOfLines={1}>
            {isEvent ? eventTitle : getTitle(item)}
          </Text>
          <Text style={styles.itemSubtitle} numberOfLines={2}>{getSubtitle(item)}</Text>
          {isEvent && (
            <Text
              style={[
                styles.eventStatus,
                eventStatus === 'Ended' && styles.eventStatusEnded,
                eventStatus === 'Ongoing' && styles.eventStatusOngoing,
              ]}
            >
              {eventStatus}
            </Text>
          )}

          {isPeerRequest && !item.actionTaken && (
            <View style={styles.peerActions}>
              <TouchableOpacity
                style={styles.acceptButton}
                disabled={busyId === item._id}
                onPress={() => void handleAccept(item)}
              >
                {busyId === item._id
                  ? <ActivityIndicator size="small" color={COLORS.white} />
                  : <Text style={styles.acceptButtonText}>Confirm</Text>}
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.declineButton}
                disabled={busyId === item._id}
                onPress={() => void handleDecline(item)}
              >
                <Text style={styles.declineButtonText}>Decline</Text>
              </TouchableOpacity>
            </View>
          )}
          {item.type === 'election_registration' && !item.actionTaken && (
            <View style={styles.peerActions}>
              <TouchableOpacity
                style={styles.acceptButton}
                disabled={busyId === item._id}
                onPress={() => void handleElectionResponse(item, 'register')}
              >
                {busyId === item._id
                  ? <ActivityIndicator size="small" color={COLORS.white} />
                  : <Text style={styles.acceptButtonText}>Register</Text>}
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.declineButton}
                disabled={busyId === item._id}
                onPress={() => void handleElectionResponse(item, 'not_interested')}
              >
                <Text style={styles.declineButtonText}>Not interested</Text>
              </TouchableOpacity>
            </View>
          )}
          {isEvent && (
            <View style={styles.eventActions}>
              {isOngoing && (
                <TouchableOpacity
                  style={styles.joinDisabledButton}
                  disabled
                  accessibilityState={{ disabled: true }}
                >
                  <Text style={styles.joinDisabledText}>Join</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.eventViewButton}
                onPress={() => void handleOpen(item)}
              >
                <Text style={styles.eventViewText}>View</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        <View style={styles.rightSide}>
          {!item.isRead && <View style={styles.unreadDot} />}
          <TouchableOpacity
            style={styles.moreOptionsButton}
            onPress={() => {
              setSelectedItem(item);
              setMenuVisible(true);
            }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Ionicons name="ellipsis-vertical" size={18} color={COLORS.textSecondary} />
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={COLORS.background} />
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : (
        <FlatList
          data={visibleNotifications}
          keyExtractor={item => item._id}
          onEndReached={() => setVisibleCount(count => (count < notifications.length ? count + 10 : count))}
          onEndReachedThreshold={0.4}
          initialNumToRender={10}
          renderItem={renderItemWithStamp}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            <View style={styles.markAllReadContainer}>
              <TouchableOpacity
                style={[
                  styles.markAllReadButton,
                  (!notifications.some(item => !item.isRead) || markingAllRead) &&
                    styles.markAllReadButtonDisabled,
                ]}
                onPress={() => void handleMarkAllAsRead()}
                disabled={!notifications.some(item => !item.isRead) || markingAllRead}
                accessibilityRole="button"
                accessibilityLabel="Mark all as read"
              >
                {markingAllRead ? (
                  <ActivityIndicator size="small" color={COLORS.primary} />
                ) : (
                  <Text style={styles.markAllReadText}>Mark all as read</Text>
                )}
              </TouchableOpacity>
            </View>
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="notifications-off-outline" size={48} color={COLORS.textSecondary} />
              <Text style={styles.emptyText}>No notifications</Text>
            </View>
          }
        />
      )}

      <Modal
        visible={menuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuVisible(false)}
      >
        <TouchableWithoutFeedback onPress={() => setMenuVisible(false)}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback>
              <View style={styles.modalCard}>
                <Text style={styles.modalTitle}>Notification options</Text>
                <Text style={styles.modalDescription}>
                  Delete this notification from your inbox?
                </Text>
                {selectedItem?.type === 'message' && selectedItem.sender?._id && (
                  <TouchableOpacity
                    style={styles.muteButton}
                    onPress={() => void handleMute()}
                  >
                    <Text style={styles.muteButtonText}>
                      Mute {selectedItem.sender.displayName || selectedItem.sender.username || 'sender'}
                    </Text>
                  </TouchableOpacity>
                )}
                <View style={styles.modalActions}>
                  <TouchableOpacity
                    style={[styles.modalButton, styles.cancelButton]}
                    onPress={() => setMenuVisible(false)}
                  >
                    <Text style={styles.cancelButtonText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modalButton, styles.deleteButton]}
                    onPress={() => void handleDelete()}
                  >
                    <Text style={styles.deleteButtonText}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  listContent: { paddingVertical: 8, flexGrow: 1 },
  markAllReadContainer: {
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingBottom: 4,
  },
  markAllReadButton: {
    minHeight: 36,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  markAllReadButtonDisabled: { opacity: 0.45 },
  markAllReadText: {
    color: COLORS.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  notificationItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: COLORS.white,
    marginHorizontal: 8,
    marginVertical: 4,
    borderRadius: 10,
  },
  unreadItem: { borderLeftWidth: 3, borderLeftColor: COLORS.primary },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: COLORS.border },
  avatarFallback: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: '#C8E6C9',
    justifyContent: 'center', alignItems: 'center',
  },
  avatarLetter: { color: COLORS.primary, fontSize: 20, fontWeight: '700' },
  eventIconContainer: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: COLORS.primary,
    justifyContent: 'center', alignItems: 'center',
  },
  contentContainer: { flex: 1, marginLeft: 14, marginRight: 8, justifyContent: 'center' },
  itemTitle: { fontSize: 16, fontWeight: '700', color: COLORS.textPrimary, marginBottom: 2 },
  itemSubtitle: { fontSize: 13, color: COLORS.textSecondary, lineHeight: 18 },
  peerActions: { flexDirection: 'row', alignItems: 'center', marginTop: 7 },
  acceptButton: {
    backgroundColor: COLORS.primary, paddingHorizontal: 16, paddingVertical: 7,
    borderRadius: 6, alignSelf: 'flex-start', minWidth: 82, alignItems: 'center',
  },
  acceptButtonText: { color: COLORS.white, fontSize: 13, fontWeight: '600' },
  declineButton: { paddingHorizontal: 14, paddingVertical: 7, marginLeft: 5 },
  declineButtonText: { color: COLORS.textSecondary, fontSize: 13, fontWeight: '600' },
  eventActions: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
  eventStatus: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
    marginTop: 4,
  },
  eventStatusOngoing: { color: COLORS.primary },
  eventStatusEnded: { color: '#9CA3AF' },
  joinDisabledButton: {
    paddingHorizontal: 13, paddingVertical: 6, borderRadius: 6,
    backgroundColor: '#E5E7EB', marginRight: 7,
  },
  joinDisabledText: { color: '#9CA3AF', fontSize: 12, fontWeight: '600' },
  eventViewButton: {
    paddingHorizontal: 16, paddingVertical: 6, borderRadius: 6,
    backgroundColor: COLORS.primary,
  },
  eventViewText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  rightSide: { alignItems: 'center', justifyContent: 'center' },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.primary, marginBottom: 5 },
  moreOptionsButton: { padding: 6 },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyContainer: { paddingTop: 80, alignItems: 'center', justifyContent: 'center' },
  emptyText: { marginTop: 12, fontSize: 15, color: COLORS.textSecondary },
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center',
    alignItems: 'center', paddingHorizontal: 24,
  },
  modalCard: {
    width: '100%', backgroundColor: COLORS.white, borderRadius: 14,
    padding: 20, elevation: 5,
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: COLORS.textPrimary, marginBottom: 8 },
  modalDescription: { fontSize: 14, color: COLORS.textSecondary, marginBottom: 20 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end' },
  modalButton: { paddingVertical: 8, paddingHorizontal: 16, borderRadius: 6, marginLeft: 10 },
  cancelButton: { backgroundColor: '#F3F4F6' },
  cancelButtonText: { color: COLORS.textPrimary, fontWeight: '600', fontSize: 14 },
  muteButton: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: '#E8F5E9',
    marginBottom: 12,
  },
  muteButtonText: { color: COLORS.primary, fontWeight: '600', fontSize: 14 },
  deleteButton: { backgroundColor: COLORS.danger },
  deleteButtonText: { color: COLORS.white, fontWeight: '600', fontSize: 14 },
});
