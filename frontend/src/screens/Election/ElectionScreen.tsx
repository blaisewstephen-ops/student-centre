import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import type { RootStackParamList } from '../../navigation/types';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { colors } from '../../theme/colors';

type Position =
  | 'class_representative'
  | 'assistant_class_representative';

interface ElectionItem {
  _id: string;
  institution: string;
  unit: string;
  unitKey: string;
  position: Position;
  status: string;
  winningCandidate?: {
    displayName?: string;
    username?: string;
  } | null;
  candidates?: Array<{
    registeredAt?: string;
    campaignRequestedAt?: string;
    user?: {
      _id?: string;
      id?: string;
      displayName?: string;
      username?: string;
      avatarUrl?: string;
    };
  }>;
  registrationEndsAt?: string;
  votingEndsAt?: string;
  leadershipEndedAt?: string | null;
}

interface ElectionContext {
  institution: string;
  units: string[];
  onHoliday?: boolean;
  elections: ElectionItem[];
}

const POSITIONS: { value: Position; label: string }[] = [
  { value: 'class_representative', label: 'Class Representative' },
  { value: 'assistant_class_representative', label: 'Assistant Class Representative' },
];

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    registration: 'Aspirant registration is open',
    voting: 'Student voting is open',
    lecturer_pending: 'Awaiting automatic student-vote result',
    admin_review: 'Election result being reconciled',
    no_winner: 'No winner declared — fresh election available',
    completed: 'Election completed',
    cancelled: 'Election cancelled',
  };
  return labels[status] || status;
}

export default function ElectionScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<RootStackParamList, 'Election'>>();
  const { user } = useAuth();
  const electionId = route.params?.electionId;
  const notificationType = route.params?.notificationType;

  const [notificationElection, setNotificationElection] = useState<any>(null);
  const [notificationLoading, setNotificationLoading] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const [selectedCandidateId, setSelectedCandidateId] = useState('');
  const [voteSubmitting, setVoteSubmitting] = useState(false);
  const [voteSubmitted, setVoteSubmitted] = useState(false);
  const [voteMessage, setVoteMessage] = useState('');
  const [resultModalDismissed, setResultModalDismissed] = useState(false);

  const loadNotificationElection = useCallback(async () => {
    if (!electionId) return;

    setNotificationLoading(true);
    setNotificationError('');

    try {
      const response = await api.get(`/elections/${electionId}`);
      setNotificationElection(response.data);

      const hasVoted = response.data?.hasVoted === true;
      setVoteSubmitted(hasVoted);
      setVoteMessage(
        hasVoted ? 'Your vote has already been recorded.' : ''
      );
    } catch (error: any) {
      setNotificationElection(null);
      setNotificationError(
        error?.response?.data?.message ||
          'Unable to load this election. Please try again.'
      );
    } finally {
      setNotificationLoading(false);
    }
  }, [electionId]);

  useEffect(() => {
    setResultModalDismissed(false);

    if (!electionId) {
      setNotificationElection(null);
      setSelectedCandidateId('');
      setVoteSubmitted(false);
      setVoteMessage('');
      return;
    }

    setNotificationElection(null);
    setSelectedCandidateId('');
    setVoteSubmitted(false);
    setVoteMessage('');
    void loadNotificationElection();
  }, [electionId, notificationType, loadNotificationElection]);

  const submitNotificationVote = async () => {
    if (
      !electionId ||
      !selectedCandidateId ||
      voteSubmitting ||
      voteSubmitted
    ) return;

    try {
      setVoteSubmitting(true);
      const response = await api.post(`/elections/${electionId}/vote`, {
        candidateId: selectedCandidateId,
      });

      setVoteSubmitted(true);
      setVoteMessage(
        response.data?.message || 'Your vote has been recorded.'
      );
      setSelectedCandidateId('');
    } catch (error: any) {
      const code = error?.response?.data?.code;
      const message = error?.response?.data?.message;

      if (code === 'ALREADY_VOTED') {
        setVoteSubmitted(true);
        setVoteMessage('Your vote has already been recorded.');
      } else if (code === 'VOTING_CLOSED') {
        setVoteMessage('Voting has closed. Refreshing the election status.');
        void loadNotificationElection();
      } else if (code === 'NOT_ELIGIBLE_TO_VOTE') {
        setVoteMessage(
          message || 'Your account is not eligible to vote in this election.'
        );
      } else if (code === 'INVALID_CANDIDATE') {
        setVoteMessage(
          message || 'That candidate is no longer available. Refresh the election.'
        );
        void loadNotificationElection();
      } else {
        setVoteMessage(
          message || 'Your vote could not be submitted. Please try again.'
        );
      }
    } finally {
      setVoteSubmitting(false);
    }
  };
  const [context, setContext] = useState<ElectionContext | null>(null);
  const [selectedUnit, setSelectedUnit] = useState('');
  const [selectedPosition, setSelectedPosition] = useState<Position | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [campaignModalVisible, setCampaignModalVisible] = useState(false);
  const [leaderboardVisible, setLeaderboardVisible] = useState(false);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboard, setLeaderboard] = useState<
    Array<{
      id: string;
      name: string;
      avatarUrl?: string;
      votes: number;
      registeredAt?: string;
    }>
  >([]);

  const loadContext = useCallback(async () => {
    try {
      setLoading(true);
      const response = await api.get('/elections/context');
      const data = response.data as ElectionContext;
      setContext(data);
      setSelectedUnit((current) =>
        current && data.units.includes(current)
          ? current
          : (data.units[0] || '')
      );
    } catch (error: any) {
      Alert.alert(
        'Unable to load elections',
        error?.response?.data?.message ||
          'Please check your connection and try again.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!electionId) {
      void loadContext();
    }
  }, [loadContext, electionId]);

  const matchingElection = useMemo(() => {
    if (!context || !selectedUnit || !selectedPosition) return null;

    return context.elections.find((item) =>
      normalize(item.unit) === normalize(selectedUnit) &&
      item.position === selectedPosition &&
      item.status !== 'cancelled' &&
      !item.leadershipEndedAt
    ) || null;
  }, [context, selectedUnit, selectedPosition]);

  // The previous leader's term ended with their semester, so the seat is open again.
  const endedTermElection = useMemo(() => {
    if (!context || !selectedUnit || !selectedPosition) return null;

    return context.elections.find((item) =>
      normalize(item.unit) === normalize(selectedUnit) &&
      item.position === selectedPosition &&
      Boolean(item.leadershipEndedAt)
    ) || null;
  }, [context, selectedUnit, selectedPosition]);

  const hasExistingLeader =
    matchingElection?.status === 'completed' &&
    Boolean(matchingElection.winningCandidate);

  const alreadyRegistered = Boolean(
    matchingElection?.candidates?.some((candidate) => {
      const candidateId = candidate.user?._id || candidate.user?.id;
      return candidateId && candidateId === user?.id;
    })
  );

  const myCandidate = matchingElection?.candidates?.find((candidate) => {
    const candidateId = candidate.user?._id || candidate.user?.id;
    return candidateId && candidateId === user?.id;
  });

  const campaignRequested = Boolean(myCandidate?.campaignRequestedAt);

  const registrationDeadline = matchingElection?.registrationEndsAt
    ? new Date(matchingElection.registrationEndsAt).toLocaleString()
    : null;

  const joinExistingElection = async () => {
    if (!matchingElection || submitting || alreadyRegistered) return;

    try {
      setSubmitting(true);
      await api.post(`/elections/${matchingElection._id}/register`);
      await loadContext();
      setCampaignModalVisible(true);
      Alert.alert(
        'Registration successful',
        `You have registered as an aspirant for ${selectedUnit}.`
      );
    } catch (error: any) {
      Alert.alert(
        'Registration unsuccessful',
        error?.response?.data?.message ||
          'Unable to register. Please try again.'
      );
      await loadContext();
    } finally {
      setSubmitting(false);
    }
  };

  const requestVotes = async () => {
    if (!matchingElection || submitting || campaignRequested) return;

    try {
      setSubmitting(true);
      await api.post(`/elections/${matchingElection._id}/campaign`);
      await loadContext();
      setCampaignModalVisible(true);
      Alert.alert(
        'Announcement sent',
        'Your campaign announcement has been sent to eligible students. Voting will only open after registration closes.'
      );
    } catch (error: any) {
      Alert.alert(
        'Unable to request votes',
        error?.response?.data?.message || 'Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const cancelCampaign = async () => {
    if (!matchingElection || submitting || !campaignRequested) return;

    try {
      setSubmitting(true);
      await api.post(`/elections/${matchingElection._id}/campaign/cancel`);
      await loadContext();
      Alert.alert(
        'Campaign request cancelled',
        'Your in-app campaign announcements have been withdrawn. Push alerts already delivered to devices cannot be recalled.'
      );
    } catch (error: any) {
      Alert.alert(
        'Unable to cancel campaign',
        error?.response?.data?.message || 'Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const openLeaderboard = async () => {
    if (!matchingElection) return;

    try {
      setLeaderboardLoading(true);
      setLeaderboardVisible(true);

      const response = await api.get(`/elections/${matchingElection._id}`);
      const election = response.data?.election;
      const totals = response.data?.candidateVotes || [];

      const entries = (election?.candidates || []).map((candidate: any) => {
        const candidateUser = candidate.user || {};
        const id = String(candidateUser._id || candidateUser.id || '');
        const total = totals.find(
          (item: any) => String(item._id) === id
        );

        return {
          id,
          name: candidateUser.displayName ||
            candidateUser.username ||
            'Student',
          avatarUrl: candidateUser.avatarUrl,
          votes: Number(total?.votes || 0),
          registeredAt: candidate.registeredAt,
        };
      });

      entries.sort((a: any, b: any) =>
        b.votes - a.votes ||
        new Date(a.registeredAt || 0).getTime() -
          new Date(b.registeredAt || 0).getTime()
      );

      setLeaderboard(entries);
    } catch (error: any) {
      setLeaderboardVisible(false);
      Alert.alert(
        'Unable to load leaderboard',
        error?.response?.data?.message || 'Please try again.'
      );
    } finally {
      setLeaderboardLoading(false);
    }
  };

  const createElection = async () => {
    if (!context || !selectedUnit || !selectedPosition || submitting) return;

    try {
      setSubmitting(true);
      const response = await api.post('/elections', {
        institution: context.institution,
        unit: selectedUnit,
        position: selectedPosition,
      });

      await loadContext();
      setCampaignModalVisible(true);

      const election = response.data?.election || response.data;
      Alert.alert(
        'Registration session opened',
        `You are the first aspirant for ${selectedPosition === 'class_representative' ? 'Class Representative' : 'Assistant Class Representative'} in ${selectedUnit}. The registration period lasts 48 hours.`
      );

      if (!election?._id) {
        setCampaignModalVisible(false);
      }
    } catch (error: any) {
      Alert.alert(
        'Unable to start election',
        error?.response?.data?.message ||
          'The election could not be started. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (electionId) {
    const election = notificationElection?.election;
    const candidates = election?.candidates || [];
    const positionLabel =
      election?.position === 'assistant_class_representative'
        ? 'Assistant Class Representative'
        : 'Class Representative';
    const totals = notificationElection?.candidateVotes || [];
    const isEligibleVoter =
      notificationElection?.isEligibleVoter === true;
    const hasVoted = notificationElection?.hasVoted === true;
    const showResults =
      election?.status === 'completed' || election?.status === 'no_winner';

    const winner = election?.winningCandidate;
    const winnerId = String(winner?._id || winner?.id || '');
    const currentUserId = String(user?.id || '');
    const isCurrentUserWinner =
      !!winnerId && !!currentUserId && winnerId === currentUserId;
    const winnerName =
      winner?.displayName || winner?.username || 'Student';

    const privateModalVisible =
      notificationType === 'election_winner_congratulations' &&
      election?.status === 'completed' &&
      !!winner &&
      isCurrentUserWinner &&
      !resultModalDismissed;

    const announcementModalVisible =
      notificationType === 'election_leader_announcement' &&
      election?.status === 'completed' &&
      !!winner &&
      !resultModalDismissed;

    const leadershipRules = [
      'Represent all members fairly.',
      'Listen to members’ concerns.',
      'Communicate academic information promptly.',
      'Respect lecturers and institutional policies.',
      'Never misuse leadership authority.',
      'Keep discussions constructive.',
      'Protect members’ personal information.',
      'Avoid favoritism and discrimination.',
      'Consult members before making decisions.',
      'Remain accountable and accept feedback.',
    ];

    return (
      <>
      <ScrollView
        style={styles.page}
        contentContainerStyle={styles.content}
      >
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => navigation.goBack()}
        >
          <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
          <Text style={styles.backText}>Back</Text>
        </TouchableOpacity>

        <View style={styles.hero}>
          <Ionicons name="ribbon-outline" size={34} color={colors.primary} />
          <Text style={styles.heading}>Student election</Text>
          <Text style={styles.muted}>
            {election?.unit || 'Loading course unit'}
            {election?.institution ? ` · ${election.institution}` : ''}
          </Text>
          <Text style={styles.muted}>{positionLabel}</Text>
        </View>

        {notificationLoading && !election ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={styles.muted}>Loading election details…</Text>
          </View>
        ) : notificationError && !election ? (
          <View style={styles.statusCard}>
            <Text style={styles.muted}>{notificationError}</Text>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => void loadNotificationElection()}
            >
              <Text style={styles.primaryButtonText}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : election ? (
          <>
            <View style={styles.statusCard}>
              <Text style={styles.sectionTitle}>Election status</Text>
              <Text style={styles.statusText}>
                {statusLabel(election.status)}
              </Text>

              {election.status === 'registration' && (
                <Text style={styles.muted}>
                  Aspirant registration is still open. Voting is locked until
                  registration closes.
                </Text>
              )}

              {election.status === 'voting' && isEligibleVoter && !hasVoted && (
                <Text style={styles.muted}>
                  Select one registered candidate and submit your vote.
                  Each eligible student may vote once.
                </Text>
              )}

              {election.status === 'voting' && !isEligibleVoter && (
                <Text style={styles.muted}>
                  Your account is not on this election's eligible voter register.
                  You can view the candidates, but cannot submit a ballot.
                </Text>
              )}

              {election.status === 'completed' && (
                <Text style={styles.muted}>
                  The election has ended. Final results are shown below.
                </Text>
              )}

              {election.status === 'no_winner' && (
                <Text style={styles.muted}>
                  No candidate reached the required 51% of valid votes.
                  No winner has been declared.
                </Text>
              )}

              {election.status === 'cancelled' && (
                <Text style={styles.muted}>
                  This election is no longer active.
                </Text>
              )}
            </View>

            <Text style={styles.sectionTitle}>
              {showResults ? 'Election results' : 'Registered candidates'}
            </Text>

            {candidates.length === 0 ? (
              <Text style={styles.muted}>
                No registered candidates were found for this election.
              </Text>
            ) : (
              candidates.map((candidate: any, index: number) => {
                const candidateUser = candidate.user || {};
                const candidateId = String(
                  candidateUser._id || candidateUser.id || ''
                );
                const candidateName =
                  candidateUser.displayName ||
                  candidateUser.username ||
                  'Student';
                const total = totals.find(
                  (item: any) => String(item._id) === candidateId
                );

                return (
                  <TouchableOpacity
                    key={candidateId || `candidate-${index}`}
                    style={[
                      styles.choice,
                      election.status === 'voting' &&
                        selectedCandidateId === candidateId &&
                        styles.choiceSelected,
                    ]}
                    disabled={
                      election.status !== 'voting' ||
                      !isEligibleVoter ||
                      voteSubmitted ||
                      !candidateId
                    }
                    onPress={() => setSelectedCandidateId(candidateId)}
                  >
                    {candidateUser.avatarUrl ? (
                      <Image
                        source={{ uri: candidateUser.avatarUrl }}
                        style={styles.avatar}
                      />
                    ) : (
                      <View style={styles.avatarFallback}>
                        <Ionicons
                          name="person"
                          size={22}
                          color={colors.textSecondary}
                        />
                      </View>
                    )}

                    <View style={styles.candidateInfo}>
                      <Text style={styles.candidateName}>
                        {candidateName}
                      </Text>
                      {showResults && (
                        <Text style={styles.muted}>
                          {Number(total?.votes || 0)}{' '}
                          {Number(total?.votes || 0) === 1 ? 'vote' : 'votes'}
                        </Text>
                      )}
                    </View>

                    {election.status === 'voting' &&
                      isEligibleVoter &&
                      !voteSubmitted && (
                      <Ionicons
                        name={
                          selectedCandidateId === candidateId
                            ? 'radio-button-on'
                            : 'radio-button-off'
                        }
                        size={22}
                        color={
                          selectedCandidateId === candidateId
                            ? colors.primary
                            : colors.textSecondary
                        }
                      />
                    )}
                  </TouchableOpacity>
                );
              })
            )}

            {election.status === 'voting' &&
              isEligibleVoter &&
              !voteSubmitted && (
              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  (!selectedCandidateId || voteSubmitting) &&
                    styles.disabledButton,
                ]}
                disabled={!selectedCandidateId || voteSubmitting}
                onPress={submitNotificationVote}
              >
                {voteSubmitting ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryButtonText}>Submit my vote</Text>
                )}
              </TouchableOpacity>
            )}

            {voteMessage !== '' && (
              <View style={styles.statusCard}>
                <Text style={styles.statusText}>{voteMessage}</Text>
              </View>
            )}

            {election.status === 'voting' && voteSubmitted && (
              <Text style={styles.footerNote}>
                Your ballot has been recorded. You cannot submit another
                vote in this election.
              </Text>
            )}

            {showResults && election.winningCandidate && (
              <View style={styles.statusCard}>
                <Text style={styles.sectionTitle}>Declared winner</Text>
                <Text style={styles.statusText}>
                  {election.winningCandidate.displayName ||
                    election.winningCandidate.username ||
                    'Student'}
                </Text>
              </View>
            )}

            {election.status === 'registration' && (
              <Text style={styles.footerNote}>
                This notification is not a voting ballot. You can vote only
                after the registration period closes and voting opens.
              </Text>
            )}
          </>
        ) : null}
      </ScrollView>

      <Modal
        visible={privateModalVisible}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setResultModalDismissed(true)}
      >
        <ScrollView
          style={styles.modalPage}
          contentContainerStyle={{ paddingBottom: 36 }}
        >
          <TouchableOpacity
            style={styles.modalBack}
            onPress={() => setResultModalDismissed(true)}
          >
            <Ionicons name="close" size={24} color={colors.textPrimary} />
            <Text style={styles.backText}>Close</Text>
          </TouchableOpacity>

          <View style={styles.modalHero}>
            <Ionicons
              name="trophy"
              size={52}
              color={colors.primary}
            />
            <Text style={styles.heading}>
              Congratulations on your election victory!
            </Text>
            <Text style={styles.muted}>
              {winnerName}, you have been elected {positionLabel} for{' '}
              {election?.unit || 'your course unit'}.
            </Text>
          </View>

          <View style={styles.explanationCard}>
            <Text style={styles.sectionTitle}>
              Your leadership responsibilities
            </Text>
            <Text style={styles.statusText}>
              Your decisions and conduct affect your classmates and the
              members of this course unit. Please keep these ten principles
              in mind throughout your leadership.
            </Text>
            {leadershipRules.map((rule, index) => (
              <Text key={index} style={styles.statusText}>
                {index + 1}. {rule}
              </Text>
            ))}
          </View>

          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => setResultModalDismissed(true)}
          >
            <Text style={styles.primaryButtonText}>Continue</Text>
          </TouchableOpacity>
        </ScrollView>
      </Modal>

      <Modal
        visible={announcementModalVisible}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setResultModalDismissed(true)}
      >
        <View style={styles.modalPage}>
          <TouchableOpacity
            style={styles.modalBack}
            onPress={() => setResultModalDismissed(true)}
          >
            <Ionicons name="close" size={24} color={colors.textPrimary} />
            <Text style={styles.backText}>Close</Text>
          </TouchableOpacity>

          <View style={styles.modalHero}>
            <Ionicons
              name="people-circle-outline"
              size={52}
              color={colors.primary}
            />
            <Text style={styles.heading}>Your new student leader</Text>
            <Text style={styles.muted}>
              A new leader has been elected for your course unit.
            </Text>
          </View>

          <View style={styles.explanationCard}>
            <Text style={styles.explanationText}>
              Congratulations {winnerName} on becoming your {positionLabel}
              {' '}for {election?.unit || 'this course unit'}. Let's cooperate
              and support our new student leader.
            </Text>
          </View>

          <View
            style={[
              styles.explanationCard,
              { flexDirection: 'row', alignItems: 'center' },
            ]}
          >
            {winner?.avatarUrl ? (
              <Image
                source={{ uri: winner.avatarUrl }}
                style={styles.avatar}
              />
            ) : (
              <View style={styles.avatarFallback}>
                <Ionicons
                  name="person"
                  size={23}
                  color={colors.textSecondary}
                />
              </View>
            )}
            <View style={styles.candidateInfo}>
              <Text style={styles.candidateName}>{winnerName}</Text>
              <Text style={styles.muted}>{positionLabel}</Text>
              <Text style={styles.muted}>
                {election?.unit || 'Course unit leader'}
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => setResultModalDismissed(true)}
          >
            <Text style={styles.primaryButtonText}>Continue</Text>
          </TouchableOpacity>
        </View>
      </Modal>
      </>
    );
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.muted}>Loading your academic units…</Text>
      </View>
    );
  }

  if (!context) {
    return (
      <View style={styles.center}>
        <Text style={styles.heading}>Leadership elections</Text>
        <Text style={styles.muted}>Your election information could not be loaded.</Text>
        <TouchableOpacity style={styles.primaryButton} onPress={loadContext}>
          <Text style={styles.primaryButtonText}>Try again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (context.onHoliday) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => navigation.goBack()}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: 'rgba(0,0,0,0.55)',
              justifyContent: 'center',
              padding: 24,
            }}
          >
            <View
              style={{
                backgroundColor: colors.surface,
                borderRadius: 20,
                padding: 24,
                alignItems: 'center',
              }}
            >
              <Ionicons name="sunny-outline" size={44} color={colors.primary} />
              <Text
                style={{
                  color: colors.textPrimary,
                  fontSize: 22,
                  fontWeight: '800',
                  marginTop: 12,
                  marginBottom: 10,
                  textAlign: 'center',
                }}
              >
                Enjoy Your Break
              </Text>
              <Text
                style={{
                  color: colors.textPrimary,
                  fontSize: 16,
                  lineHeight: 24,
                  textAlign: 'center',
                  marginBottom: 22,
                }}
              >
                You are currently on holiday. Leadership elections open when your
                next semester begins, so rest, recharge, and come back then to
                vie for a leadership seat in your course units.
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => navigation.goBack()}
                style={{
                  backgroundColor: colors.primary,
                  borderRadius: 999,
                  paddingHorizontal: 32,
                  paddingVertical: 13,
                }}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '700' }}>
                  Got it
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      </View>
    );
  }

  if (!context.units.length) {
    return (
      <View style={styles.page}>
        <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
          <Text style={styles.backText}>Back</Text>
        </TouchableOpacity>
        <Text style={styles.heading}>Leadership elections</Text>
        <Text style={styles.muted}>
          No course units were found in your academic profile. Complete your academic profile before registering.
        </Text>
      </View>
    );
  }

  return (
    <>
      <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
        <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
        <Text style={styles.backText}>Back</Text>
      </TouchableOpacity>

      <View style={styles.hero}>
        <Ionicons name="ribbon-outline" size={34} color={colors.primary} />
        <Text style={styles.heading}>Become a leader</Text>
        <Text style={styles.muted}>
          Leadership begins with serving your fellow students. Choose a course unit and the position you wish to pursue.
        </Text>
      </View>

      <Text style={styles.sectionTitle}>Your institution</Text>
      <View style={styles.infoCard}>
        <Ionicons name="school-outline" size={21} color={colors.primary} />
        <Text style={styles.infoText}>{context.institution}</Text>
      </View>

      <Text style={styles.sectionTitle}>1. Select a course unit</Text>
      {context.units.map((unit) => (
        <TouchableOpacity
          key={unit}
          style={[styles.choice, selectedUnit === unit && styles.choiceSelected]}
          onPress={() => setSelectedUnit(unit)}
        >
          <Text style={[styles.choiceText, selectedUnit === unit && styles.choiceTextSelected]}>
            {unit}
          </Text>
          <Ionicons
            name={selectedUnit === unit ? 'radio-button-on' : 'radio-button-off'}
            size={21}
            color={selectedUnit === unit ? colors.primary : colors.textSecondary}
          />
        </TouchableOpacity>
      ))}

      <Text style={styles.sectionTitle}>2. Select a leadership position</Text>
      {POSITIONS.map((position) => (
        <TouchableOpacity
          key={position.value}
          style={[
            styles.choice,
            selectedPosition === position.value && styles.choiceSelected,
          ]}
          onPress={() => setSelectedPosition(position.value)}
        >
          <Text style={[
            styles.choiceText,
            selectedPosition === position.value && styles.choiceTextSelected,
          ]}>
            {position.label}
          </Text>
          <Ionicons
            name={selectedPosition === position.value ? 'radio-button-on' : 'radio-button-off'}
            size={21}
            color={selectedPosition === position.value ? colors.primary : colors.textSecondary}
          />
        </TouchableOpacity>
      ))}

      {matchingElection && (
        <View style={styles.statusCard}>
          <Text style={styles.sectionTitle}>Current election status</Text>
          <Text style={styles.statusText}>{statusLabel(matchingElection.status)}</Text>
          {hasExistingLeader && (
            <Text style={styles.muted}>
              Current elected leader: {matchingElection.winningCandidate?.displayName ||
                matchingElection.winningCandidate?.username || 'Student'}
            </Text>
          )}
          {matchingElection.status === 'registration' && (
            <>
              <Text style={styles.muted}>
                Registration closes: {registrationDeadline || 'Deadline unavailable'}
              </Text>
              <Text style={styles.muted}>
                {alreadyRegistered
                  ? 'You are already registered as an aspirant.'
                  : 'Students in this unit can still register as aspirants.'}
              </Text>
              {!alreadyRegistered && (
                <TouchableOpacity
                  style={[styles.primaryButton, submitting && styles.disabledButton]}
                  onPress={joinExistingElection}
                  disabled={submitting}
                >
                  {submitting ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryButtonText}>Join as an aspirant</Text>
                  )}
                </TouchableOpacity>
              )}
              {alreadyRegistered && (
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={() => setCampaignModalVisible(true)}
                >
                  <Text style={styles.primaryButtonText}>Open campaign tools</Text>
                </TouchableOpacity>
              )}
            </>
          )}
          {matchingElection.status === 'voting' && (
            <Text style={styles.muted}>The registration period has closed. Voting is underway.</Text>
          )}
          {matchingElection.status === 'no_winner' && (
            <Text style={styles.muted}>
              No winner was declared. This position is available for a fresh election.
            </Text>
          )}
        </View>
      )}

      {selectedUnit && selectedPosition && !matchingElection && endedTermElection && (
        <View style={styles.statusCard}>
          <Text style={styles.sectionTitle}>Previous term ended</Text>
          <Text style={styles.muted}>
            The last {POSITIONS.find((item) => item.value === selectedPosition)?.label} served until their semester ended. You can register to lead this semester.
          </Text>
        </View>
      )}

      {selectedUnit && selectedPosition && !hasExistingLeader &&
        (!matchingElection || matchingElection.status === 'cancelled' || matchingElection.status === 'no_winner') && (
        <TouchableOpacity
          style={[styles.primaryButton, submitting && styles.disabledButton]}
          onPress={createElection}
          disabled={submitting}
        >
          {submitting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.primaryButtonText}>
              {matchingElection?.status === 'no_winner'
                ? 'Start a fresh election for '
                : 'Register for '}
              {POSITIONS.find((item) => item.value === selectedPosition)?.label}
            </Text>
          )}
        </TouchableOpacity>
      )}

      <Text style={styles.footerNote}>
        Each election is limited to students in the same institution and course unit. Registration lasts 48 hours before student voting begins.
      </Text>
    </ScrollView>

      <Modal
        visible={campaignModalVisible}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setCampaignModalVisible(false)}
      >
        <View style={styles.modalPage}>
          <TouchableOpacity
            style={styles.modalBack}
            onPress={() => setCampaignModalVisible(false)}
          >
            <Ionicons name="arrow-back" size={24} color={colors.textPrimary} />
            <Text style={styles.backText}>Back to elections</Text>
          </TouchableOpacity>

          <View style={styles.modalHero}>
            <Ionicons name="ribbon" size={48} color={colors.primary} />
            <Text style={styles.heading}>
              {selectedPosition === 'assistant_class_representative'
                ? 'Assistant Class Representative'
                : 'Class Representative'}
            </Text>
            <Text style={styles.muted}>{selectedUnit}</Text>
          </View>

          <View style={styles.explanationCard}>
            <Text style={styles.explanationText}>
              To be elected, a candidate must receive at least 51% of all valid student votes cast. The result is determined by student votes alone; no lecturer approval is required.
            </Text>
            <Text style={styles.muted}>
              Requesting votes sends a campaign announcement to eligible students. Actual voting remains locked until the 48-hour aspirant registration period ends.
            </Text>
          </View>

          {matchingElection?.status === 'registration' && alreadyRegistered ? (
            <>
              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  submitting && styles.disabledButton,
                ]}
                onPress={campaignRequested ? cancelCampaign : requestVotes}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryButtonText}>
                    {campaignRequested ? 'Cancel' : 'Request votes'}
                  </Text>
                )}
              </TouchableOpacity>

              {campaignRequested && (
                <TouchableOpacity
                  style={styles.secondaryButton}
                  onPress={openLeaderboard}
                >
                  <Text style={styles.secondaryButtonText}>Leaderboard</Text>
                </TouchableOpacity>
              )}
            </>
          ) : (
            <Text style={styles.muted}>
              Campaign requests are only available to registered aspirants while registration is open.
            </Text>
          )}
        </View>
      </Modal>

      <Modal
        visible={leaderboardVisible}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setLeaderboardVisible(false)}
      >
        <View style={styles.modalPage}>
          <TouchableOpacity
            style={styles.modalBack}
            onPress={() => setLeaderboardVisible(false)}
          >
            <Ionicons name="arrow-back" size={24} color={colors.textPrimary} />
            <Text style={styles.backText}>Back to campaign</Text>
          </TouchableOpacity>

          <Text style={styles.heading}>Election leaderboard</Text>
          <Text style={styles.muted}>
            {selectedUnit} · {statusLabel(matchingElection?.status || '')}
          </Text>

          {leaderboardLoading ? (
            <ActivityIndicator
              size="large"
              color={colors.primary}
              style={{ marginTop: 30 }}
            />
          ) : leaderboard.length === 0 ? (
            <Text style={styles.muted}>No aspirants are registered yet.</Text>
          ) : (
            <ScrollView contentContainerStyle={styles.leaderboardList}>
              {leaderboard.map((candidate, index) => (
                <View key={candidate.id || `${candidate.name}-${index}`} style={styles.leaderboardCard}>
                  <Text style={styles.rankText}>#{index + 1}</Text>
                  {candidate.avatarUrl ? (
                    <Image
                      source={{ uri: candidate.avatarUrl }}
                      style={styles.avatar}
                    />
                  ) : (
                    <View style={styles.avatarFallback}>
                      <Ionicons name="person" size={22} color={colors.textSecondary} />
                    </View>
                  )}
                  <View style={styles.candidateInfo}>
                    <Text style={styles.candidateName}>{candidate.name}</Text>
                    <Text style={styles.muted}>
                      {candidate.votes} {candidate.votes === 1 ? 'vote' : 'votes'}
                    </Text>
                  </View>
                </View>
              ))}
            </ScrollView>
          )}

          {matchingElection?.status === 'registration' && (
            <Text style={styles.footerNote}>
              Voting has not opened. Vote totals will update after the registration period ends and voting begins.
            </Text>
          )}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { padding: 20, paddingBottom: 40 },
  center: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 12,
  },
  hero: { alignItems: 'center', marginBottom: 24, gap: 10 },
  heading: {
    color: colors.textPrimary,
    fontSize: 24,
    fontWeight: '700',
    textAlign: 'center',
  },
  muted: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
  },
  backButton: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 22 },
  backText: { color: colors.textPrimary, fontSize: 15 },
  sectionTitle: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    marginTop: 20,
    marginBottom: 10,
  },
  infoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  infoText: { color: colors.textPrimary, fontSize: 15, flex: 1 },
  choice: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 15,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: 'transparent',
    marginBottom: 9,
  },
  choiceSelected: { borderColor: colors.primary },
  choiceText: { color: colors.textPrimary, fontSize: 15, flex: 1 },
  choiceTextSelected: { color: colors.primary, fontWeight: '700' },
  statusCard: {
    padding: 15,
    borderRadius: 12,
    backgroundColor: colors.surface,
    marginTop: 20,
  },
  statusText: { color: colors.primary, fontSize: 16, fontWeight: '700' },
  primaryButton: {
    backgroundColor: colors.primary,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 24,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  secondaryButton: {
    padding: 15,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    marginTop: 14,
  },
  secondaryButtonText: {
    color: colors.primary,
    fontSize: 15,
    fontWeight: '700',
  },
  modalPage: {
    flex: 1,
    backgroundColor: colors.background,
    padding: 22,
    paddingTop: 30,
  },
  modalBack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 28,
  },
  modalHero: {
    alignItems: 'center',
    gap: 12,
    marginBottom: 26,
  },
  explanationCard: {
    backgroundColor: colors.surface,
    padding: 18,
    borderRadius: 14,
    gap: 14,
  },
  explanationText: {
    color: colors.textPrimary,
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '600',
    textAlign: 'center',
  },
  leaderboardList: {
    paddingTop: 20,
    paddingBottom: 20,
    gap: 12,
  },
  leaderboardCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    padding: 13,
    borderRadius: 12,
  },
  rankText: {
    color: colors.primary,
    fontSize: 16,
    fontWeight: '700',
    width: 30,
  },
  avatar: { width: 46, height: 46, borderRadius: 23 },
  avatarFallback: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  candidateInfo: { flex: 1, gap: 3 },
  candidateName: {
    color: colors.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  disabledButton: { opacity: 0.65 },
  footerNote: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 20,
    textAlign: 'center',
  },
});
