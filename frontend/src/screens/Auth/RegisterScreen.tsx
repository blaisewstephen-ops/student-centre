import React, { useEffect, useState } from 'react';
import GoogleGIcon from '../../components/GoogleGIcon';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
  ScrollView,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAuth } from '../../context/AuthContext';
import { colors } from '../../theme/colors';
import { RootStackParamList } from '../../navigation/types';

type RegisterNavProp = NativeStackNavigationProp<RootStackParamList, 'Register'>;

export default function RegisterScreen() {
  const navigation = useNavigation<RegisterNavProp>();
  const {
    register,
    authProvider,
    pendingGoogleRegistration,
    signInWithGoogle,
    completeGoogleRegistration,
    cancelGoogleRegistration,
  } = useAuth();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  useEffect(() => {
    if (!pendingGoogleRegistration) return;

    setEmail(pendingGoogleRegistration.email);
    setDisplayName(pendingGoogleRegistration.displayName);
    setPassword('');
    setToastMessage('');
  }, [pendingGoogleRegistration]);

  useEffect(() => {
    if (!toastMessage) return;
    const timeout = setTimeout(() => setToastMessage(''), 4000);
    return () => clearTimeout(timeout);
  }, [toastMessage]);

  function validate(): string | null {
    if (!username.trim() || !displayName.trim()) {
      return 'Display name and username are required.';
    }
    if (displayName.trim().length > 50) {
      return 'Display name must be 50 characters or fewer.';
    }
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(username.trim())) {
      return 'Username must be 3-30 characters, letters/numbers/underscores only.';
    }

    // Google has already authenticated the email, so no password or email
    // field is required when completing a Google registration.
    if (pendingGoogleRegistration) {
      return null;
    }

    if (!email.trim() || !password) {
      return 'All fields are required.';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return 'Please enter a valid email address.';
    }
    if (password.length < 8 || password.length > 72 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
      return 'Password must be 8-72 characters and include a letter and a number.';
    }
    return null;
  }

  async function handleRegister() {
    const validationError = validate();
    if (validationError) {
      Alert.alert('Check your details', validationError);
      return;
    }

    setToastMessage('');
    setIsSubmitting(true);
    try {
      if (pendingGoogleRegistration) {
        await completeGoogleRegistration(username.trim(), displayName.trim());
        return;
      }

      await register(username.trim(), email.trim(), password, displayName.trim());

      // Firebase email/password registration signs the user in immediately.
      // The legacy flow still needs an explicit hand-off to the code screen.
      if (authProvider !== 'firebase') {
        navigation.navigate('VerifyEmail', { email: email.trim().toLowerCase() });
      }
    } catch (error: unknown) {
      const apiError = error as {
        message?: string;
        response?: { data?: { message?: string; code?: string } };
      };
      if (apiError.response?.data?.code === 'VERIFICATION_EMAIL_FAILED') {
        navigation.navigate('VerifyEmail', {
          email: email.trim().toLowerCase(),
          notice: 'Your account was created, but the email could not be sent. Try resending the code.',
        });
        return;
      }
      setToastMessage(
        apiError.response?.data?.message ||
          apiError.message ||
          'Please check your details and try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleGoogleSignIn() {
    setToastMessage('');
    setIsSubmitting(true);

    try {
      await signInWithGoogle();
      // A new Google user stays on this screen to choose a username.
      // An existing user is routed automatically when their profile loads.
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : 'Please try Google sign-in again.';
      setToastMessage(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCancelGoogleRegistration() {
    setIsSubmitting(true);

    try {
      await cancelGoogleRegistration();
      setUsername('');
      setEmail('');
      setDisplayName('');
      setPassword('');
      setToastMessage('');
    } catch (error: unknown) {
      setToastMessage(
        error instanceof Error
          ? error.message
          : 'Unable to cancel Google registration.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>
          {pendingGoogleRegistration ? 'Finish Your Account' : 'Create Account'}
        </Text>
        <Text style={styles.subtitle}>
          {pendingGoogleRegistration
            ? 'Choose a username for your Student Centre profile'
            : 'Join Student Centre'}
        </Text>

        <TextInput
          style={styles.input}
          placeholder="Display name"
          placeholderTextColor={colors.textSecondary}
          value={displayName}
          onChangeText={setDisplayName}
          editable={!isSubmitting}
        />

        <TextInput
          style={styles.input}
          placeholder="Username"
          placeholderTextColor={colors.textSecondary}
          value={username}
          onChangeText={setUsername}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isSubmitting}
        />

        {!pendingGoogleRegistration && (
          <>
            <TextInput
              style={styles.input}
              placeholder="Email"
              placeholderTextColor={colors.textSecondary}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              editable={!isSubmitting}
            />

            <View style={styles.passwordContainer}>
          <TextInput
            style={[styles.input, styles.passwordInput]}
            placeholder="Password"
            placeholderTextColor={colors.textSecondary}
            value={password}
            onChangeText={setPassword}
            secureTextEntry={!isPasswordVisible}
            autoCapitalize="none"
            maxLength={72}
            editable={!isSubmitting}
          />
          <TouchableOpacity
            style={styles.passwordToggle}
            onPress={() => setIsPasswordVisible((visible) => !visible)}
            disabled={isSubmitting}
            accessibilityRole="button"
            accessibilityLabel={isPasswordVisible ? 'Hide password' : 'Show password'}
          >
            <Feather
              name={isPasswordVisible ? 'eye-off' : 'eye'}
              size={20}
              color={colors.textSecondary}
            />
          </TouchableOpacity>
            </View>
          </>
        )}

        {pendingGoogleRegistration && (
          <Text style={styles.googleAccountText}>
            Google account: {pendingGoogleRegistration.email}
          </Text>
        )}

        <TouchableOpacity
          style={[styles.button, isSubmitting && styles.buttonDisabled]}
          onPress={handleRegister}
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <Text style={styles.buttonText}>
              {pendingGoogleRegistration
                ? 'Complete Google Registration'
                : 'Create Account'}
            </Text>
          )}
        </TouchableOpacity>

        {!!toastMessage && (
          <Text style={styles.toastText}>{toastMessage}</Text>
        )}

        {authProvider === 'firebase' && !pendingGoogleRegistration && (
          <>
            <View style={styles.separatorRow}>
              <View style={styles.separatorLine} />
              <Text style={styles.separatorText}>OR</Text>
              <View style={styles.separatorLine} />
            </View>

            <TouchableOpacity
              style={[styles.googleButton, isSubmitting && styles.buttonDisabled]}
              onPress={handleGoogleSignIn}
              disabled={isSubmitting}
              accessibilityRole="button"
              accessibilityLabel="Continue with Google"
            >
              <GoogleGIcon />
              <Text style={styles.googleButtonText}>Continue with Google</Text>
            </TouchableOpacity>
          </>
        )}

        {pendingGoogleRegistration && (
          <TouchableOpacity
            onPress={handleCancelGoogleRegistration}
            disabled={isSubmitting}
          >
            <Text style={styles.cancelGoogleText}>
              Cancel and use a different sign-in method
            </Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          onPress={() => navigation.navigate('Login')}
          disabled={isSubmitting}
        >
          <Text style={styles.linkText}>
            Already have an account? <Text style={styles.linkTextBold}>Log In</Text>
          </Text>
        </TouchableOpacity>
      </ScrollView>

    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 40,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
    color: colors.primary,
    textAlign: 'center',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 15,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 32,
  },
  input: {
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    color: colors.textPrimary,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  passwordContainer: {
    position: 'relative',
  },
  passwordInput: {
    paddingRight: 52,
  },
  passwordToggle: {
    position: 'absolute',
    top: 0,
    right: 4,
    bottom: 12,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastText: {
    color: '#D32F2F',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: -8,
    marginBottom: 14,
  },
  button: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 20,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: colors.white,
    fontSize: 16,
    fontWeight: '600',
  },
  googleAccountText: {
    color: colors.textSecondary,
    fontSize: 13,
    marginBottom: 12,
    textAlign: 'center',
  },
  separatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  separatorLine: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  separatorText: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginHorizontal: 12,
  },
  googleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 14,
    marginBottom: 20,
  },
  googleLetter: {
    color: '#4285F4',
    fontSize: 19,
    fontWeight: '700',
    marginRight: 10,
  },
  googleButtonText: {
    marginLeft: 10,
    color: colors.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  cancelGoogleText: {
    color: colors.primary,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 16,
  },
  linkText: {
    color: colors.textSecondary,
    textAlign: 'center',
    fontSize: 14,
  },
  linkTextBold: {
    color: colors.primary,
    fontWeight: '600',
  },
});
