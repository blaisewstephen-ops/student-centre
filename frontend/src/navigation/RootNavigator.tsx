import React from 'react';
import {
  createNativeStackNavigator,
} from '@react-navigation/native-stack';
import {
  Image,
  View,
} from 'react-native';

import { RootStackParamList } from './types';
import { useAuth } from '../context/AuthContext';
import { colors } from '../theme/colors';

import LoginScreen from '../screens/Auth/LoginScreen';
import RegisterScreen from '../screens/Auth/RegisterScreen';
import VerifyEmailScreen from '../screens/Auth/VerifyEmailScreen';
import ForgotPasswordScreen from '../screens/Auth/ForgotPasswordScreen';
import ResetPasswordScreen from '../screens/Auth/ResetPasswordScreen';
import OnboardingScreen from '../screens/Onboarding/OnboardingScreen';
import MfaChallengeScreen from '../screens/Auth/MfaChallengeScreen';

import DrawerNavigator from './DrawerNavigator';

import ChatModal from '../screens/Messages/ChatModal';
import EditProfileScreen from '../screens/Profile/EditProfileScreen';
import ProfileScreen from '../screens/Profile/ProfileScreen';
import UserProfileScreen from '../screens/UserProfileScreen';
import NotificationsScreen from '../screens/Notifications/NotificationsScreen';
import AcademicCampaignScreen from '../screens/AcademicCampaign/AcademicCampaignScreen';
import ElectionScreen from '../screens/Election/ElectionScreen';
import CallScreen from '../screens/Calls/CallScreen';
import EventConferenceScreen from '../screens/Calls/EventConferenceScreen';

const Stack =
  createNativeStackNavigator<RootStackParamList>();

function LoadingScreen() {
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: '#129A51',
      }}
    >
      <Image
        source={require('../../assets/Splash screen.png')}
        style={{
          width: '100%',
          height: '100%',
        }}
        resizeMode="contain"
      />
    </View>
  );
}

export default function RootNavigator() {
  const { user, isLoading, authProvider, mfaRequired } = useAuth();

  if (isLoading) {
    return <LoadingScreen />;
  }

  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
      }}
    >
      {mfaRequired ? (
        <Stack.Screen name="MfaChallenge" component={MfaChallengeScreen} />
      ) : !user ? (
        <>
          <Stack.Screen
            name="Login"
            component={LoginScreen}
          />

          <Stack.Screen
            name="Register"
            component={RegisterScreen}
          />

          <Stack.Screen name="VerifyEmail" component={VerifyEmailScreen} />
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
          <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} />
        </>
      ) : authProvider === 'firebase' && !user.isVerified ? (
        <>
          <Stack.Screen
            name="VerifyEmail"
            component={VerifyEmailScreen}
            initialParams={{ email: user.email }}
          />
        </>
      ) : !user.onboardingComplete ? (
        <>
          <Stack.Screen name="Onboarding" component={OnboardingScreen} />
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
          <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} />
        </>
      ) : (
        <>
          <Stack.Screen
            name="MainTabs"
            component={DrawerNavigator}
          />

          <Stack.Screen
            name="ChatModal"
            component={ChatModal}
            options={{
              presentation: 'card',
              headerShown: true,
              headerStyle: {
                backgroundColor: colors.surface,
              },
              headerTintColor: colors.textPrimary,
              headerBackTitle: '',
              unstable_headerInsets: {
                left: false,
              },
            }}
          />

          <Stack.Screen
            name="UserProfile"
            component={UserProfileScreen}
            options={{
              presentation: 'card',
              headerShown: true,
              title: 'Student Profile',
              headerStyle: {
                backgroundColor: colors.surface,
              },
              headerTintColor: colors.textPrimary,
              headerBackTitle: '',
            }}
          />

          <Stack.Screen
            name="EditProfile"
            component={EditProfileScreen}
            options={{
              presentation: 'modal',
              headerShown: true,
              title: 'Edit Profile',
              headerStyle: {
                backgroundColor: colors.surface,
              },
              headerTintColor: colors.textPrimary,
            }}
          />

          <Stack.Screen
            name="Profile"
            component={ProfileScreen}
            options={{
              headerShown: true,
              title: 'Profile',
              headerStyle: {
                backgroundColor: colors.surface,
              },
              headerTintColor: colors.textPrimary,
            }}
          />

          <Stack.Screen
            name="Notifications"
            component={NotificationsScreen}
            options={{
              headerShown: true,
              title: 'Notifications',
              headerStyle: {
                backgroundColor: colors.surface,
              },
              headerTintColor: colors.textPrimary,
            }}
          />

          <Stack.Screen
            name="AcademicCampaign"
            component={AcademicCampaignScreen}
            options={{ presentation: "fullScreenModal", animation: "slide_from_bottom", headerShown: false, gestureEnabled: true }}
          />
          <Stack.Screen name="Election" component={ElectionScreen} />
          <Stack.Screen name="Call" component={CallScreen} />
          <Stack.Screen name="EventConference" component={EventConferenceScreen} />
          <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} />
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
        </>
      )}
    </Stack.Navigator>
  );
}
