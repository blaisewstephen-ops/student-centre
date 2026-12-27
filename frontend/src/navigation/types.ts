import { NavigatorScreenParams } from '@react-navigation/native';

/**
 * Bottom Tab Navigator
 *
 * These are the five primary sections of the authenticated app.
 */
export type TabParamList = {
  HomeTab: {
    postId?: string;
    openDiscussion?: {
      postId: string;
      discussionId: string;
      discussionKind: 'comment' | 'challenge';
      parentDiscussionId?: string;
    };
  } | undefined;
  LibraryTab: {
    selectedUnit?: string;
    openDownloadedResourceId?: string;
  } | undefined;
  CommunityTab: undefined;
  MessagesTab: undefined;
  LiveEventsTab: { openCreateOptions?: boolean; openEventId?: string } | undefined;
};

/**
 * Drawer Navigator
 *
 * The drawer hosts the bottom-tab navigator and available drawer screens.
 */
export type DrawerParamList = {
  AppTabs: NavigatorScreenParams<TabParamList>;
  Settings: { openAcademicCalendar?: boolean } | undefined;
  SecurityPrivacy: undefined;
};

/**
 * Root Stack Navigator
 *
 * Authentication screens and authenticated screens that sit above
 * the Drawer/Tab navigation hierarchy belong here.
 */
export type RootStackParamList = {
  // Authentication
  Login: undefined;
  Register: undefined;
  VerifyEmail: { email?: string; notice?: string } | undefined;
  ForgotPassword: { email?: string } | undefined;
  ResetPassword:
    | { token?: string; oobCode?: string; mode?: string }
    | undefined;
  Onboarding: undefined;
  MfaChallenge: undefined;

  // Authenticated application
  MainTabs: NavigatorScreenParams<DrawerParamList>;

  // Global authenticated screens
  ChatModal: {
    conversationId?: string;
    participantId?: string;
    conversationName: string;
  };
  UserProfile: { userId: string };
  EditProfile: undefined;
  Profile: undefined;
  Notifications: undefined;
  AcademicCampaign: { notificationId: string };
  Election: {
    electionId?: string;
    notificationType?:
      | 'election_registration'
      | 'election_campaign'
      | 'election_voting'
      | 'election_result'
      | 'election_lecturer'
      | 'election_lecturer_reminder'
      | 'election_admin_review'
      | 'election_winner_congratulations'
      | 'election_leader_announcement';
  } | undefined;
  Call: { callId: string; autoAction?: 'accept' | 'decline' };
  EventConference: {
    eventId: string;
    eventTitle: string;
    serverUrl: string;
    token: string;
  };
};

/**
 * Global React Navigation type augmentation.
 *
 * This allows React Navigation's hooks and navigation objects to
 * understand the application's root routes throughout the project.
 */
declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
