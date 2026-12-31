import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors } from '../theme/colors';
import {
  fetchDeletionStatus,
  requestAccountDeletion,
  withdrawAccountDeletion,
} from '../services/account-deletion.service';
import { useAuth } from '../context/AuthContext';
import TwoStepVerification from './Security/TwoStepVerification';
import { reauthenticateKeepingMfa } from '../services/mfa.service';
import {
  requestPasswordChangeCode,
  verifyPasswordChangeCode,
  verifyCurrentPassword,
  updateAuthenticatedPassword,
} from '../services/auth.service';
import {
  reauthenticateFirebasePassword,
  updateReauthenticatedFirebasePassword,
} from '../services/firebase-auth.service';

const PRIVACY_POLICY_URL = 'https://autumn-lab-2418.brilliant-blaise-stephen.workers.dev/';

type ModalStep = 'current' | 'email' | 'code' | 'update' | 'logout' | null;

function getErrorMessage(error: unknown): string {
  const value = error as any;

  return (
    value?.response?.data?.message ||
    value?.message ||
    'Something went wrong. Please try again.'
  );
}

function isAllowedEmail(email: string): boolean {
  return /^[^\s@]+@(gmail|yahoo|outlook)\.com$/i.test(email.trim());
}

function isStrongPassword(password: string): boolean {
  return (
    password.length >= 8 &&
    password.length <= 72 &&
    /[A-Za-z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9\s]/.test(password)
  );
}

export default function SecurityPrivacyScreen() {
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const { user, authProvider, logout } = useAuth();

  const [step, setStep] = useState<ModalStep>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [code, setCode] = useState('');
  const [proof, setProof] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [deletionDate, setDeletionDate] = useState<string | null>(null);
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [error, setError] = useState('');
  const [twoStepVisible, setTwoStepVisible] = useState(false);
  const [toastVisible, setToastVisible] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  useEffect(() => {
    if (!toastVisible) return;

    const timeout = setTimeout(() => setToastVisible(false), 3000);
    return () => clearTimeout(timeout);
  }, [toastVisible]);

  useEffect(() => {
    let active = true;
    const load = () => {
      fetchDeletionStatus()
        .then((date) => {
          if (active) setDeletionDate(date);
        })
        .catch(() => undefined);
    };

    load();
    const unsubscribe = navigation.addListener('focus', load);

    return () => {
      active = false;
      unsubscribe();
    };
  }, [navigation]);

  const accountEmail = (user?.email || '').trim().toLowerCase();
  const enteredEmail = email.trim().toLowerCase();

  const emailIsValid = useMemo(
    () =>
      Boolean(enteredEmail) &&
      isAllowedEmail(enteredEmail) &&
      enteredEmail === accountEmail,
    [enteredEmail, accountEmail]
  );

  const passwordIsUnchanged =
    Boolean(currentPassword) && newPassword === currentPassword;

  const closeModal = () => {
    if (busy) return;
    setStep(null);
    setError('');
  };

  const openPasswordChange = () => {
    setError('');
    setCurrentPassword('');
    setEmail(user?.email || '');
    setCode('');
    setProof('');
    setNewPassword('');
    setConfirmPassword('');
    setStep('current');
  };

  const showComingSoon = () => {
    setToastVisible(false);
    requestAnimationFrame(() => setToastVisible(true));
  };

  const openPrivacyPolicy = () => {
    Linking.openURL(PRIVACY_POLICY_URL).catch(() => {
      Alert.alert('Unable to open page', 'Please try again in a moment.');
    });
  };

  const handleCurrentPassword = async () => {
    if (!currentPassword) {
      setError('Enter your current password to continue.');
      return;
    }

    setBusy(true);
    setError('');

    try {
      if (authProvider === 'firebase') {
        await reauthenticateKeepingMfa(() => reauthenticateFirebasePassword(currentPassword));
      } else {
        await verifyCurrentPassword(currentPassword);
      }

      setStep('update');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRequestCode = async () => {
    if (!isAllowedEmail(enteredEmail)) {
      setError('Use a Gmail, Yahoo or Outlook email address.');
      return;
    }

    if (enteredEmail !== accountEmail) {
      setError('Enter the email address registered to this account.');
      return;
    }

    setBusy(true);
    setError('');

    try {
      await requestPasswordChangeCode();
      setCode('');
      setStep('code');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyCode = async () => {
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the six-digit verification code.');
      return;
    }

    setBusy(true);
    setError('');

    try {
      const result = await verifyPasswordChangeCode(code);
      setProof(result.proof);
      setStep('update');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdatePassword = async () => {
    if (!newPassword || !confirmPassword) {
      setError('Complete both new password fields.');
      return;
    }

    if (passwordIsUnchanged) {
      setError('Your new password must be different from your current password.');
      return;
    }

    if (!isStrongPassword(newPassword)) {
      setError(
        'Use at least 8 characters, including letters, numbers and a symbol.'
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }

    setBusy(true);
    setError('');

    try {
      if (authProvider === 'firebase' && !proof) {
        await updateReauthenticatedFirebasePassword(newPassword);
      } else {
        await updateAuthenticatedPassword(newPassword, {
          ...(proof ? { proof } : {}),
          ...(!proof && currentPassword ? { currentPassword } : {}),
        });
      }

      await logout();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const deletionLabel = deletionDate
    ? new Date(deletionDate).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '';

  const submitDeletionRequest = async () => {
    setDeletionBusy(true);
    try {
      const date = await requestAccountDeletion();
      setDeletionDate(date);
      Alert.alert(
        'Deletion scheduled',
        'Your account will be deleted in 30 days. You can keep using Student Centre and withdraw this request here at any time.'
      );
    } catch (err) {
      Alert.alert('Unable to schedule deletion', getErrorMessage(err));
    } finally {
      setDeletionBusy(false);
    }
  };

  const confirmDeleteAccount = () => {
    Alert.alert(
      'Delete account?',
      'Do you want to delete this account? It will be permanently deleted in 30 days. Until then you can keep using Student Centre and withdraw this request at any time.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Yes',
          style: 'destructive',
          onPress: () => {
            void submitDeletionRequest();
          },
        },
      ]
    );
  };

  const withdrawDeletion = async () => {
    setDeletionBusy(true);
    try {
      await withdrawAccountDeletion();
      setDeletionDate(null);
      Alert.alert('Request withdrawn', 'Your account will not be deleted.');
    } catch (err) {
      Alert.alert('Unable to withdraw request', getErrorMessage(err));
    } finally {
      setDeletionBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    setError('');

    try {
      await logout();
    } catch {
      setError('Unable to log out right now. Please try again.');
      setBusy(false);
    }
  };

  const modalTitle = {
    current: 'Confirm your identity',
    email: 'Verify your email',
    code: 'Enter verification code',
    update: 'Update password',
    logout: 'Log out?',
  } as const;

  const modalDescription = {
    current: 'Enter your current password to continue changing your password.',
    email: 'We will send a verification code to the email address registered to your account.',
    code: 'Enter the six-digit code sent to your registered email address. The code expires after 10 minutes.',
    update: 'Choose a new password to secure your account.',
    logout: 'Are you sure you want to log out of your account?',
  } as const;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backButton}
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Security and Privacy</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, 18) + 18 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.intro}>
          Manage your account security and sign-in preferences.
        </Text>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ACCOUNT SECURITY</Text>

          <TouchableOpacity
            style={styles.option}
            onPress={openPasswordChange}
            activeOpacity={0.75}
          >
            <View style={styles.optionIcon}>
              <Ionicons name="lock-closed-outline" size={22} color={colors.primary} />
            </View>
            <View style={styles.optionText}>
              <Text style={styles.optionTitle}>Change password</Text>
              <Text style={styles.optionDescription}>
                Update the password used to access your account
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
          </TouchableOpacity>

          <View style={styles.separator} />

          <TouchableOpacity
            style={styles.option}
            onPress={() => setTwoStepVisible(true)}
            activeOpacity={0.75}
          >
            <View style={styles.optionIcon}>
              <Ionicons name="shield-checkmark-outline" size={22} color={colors.primary} />
            </View>
            <View style={styles.optionText}>
              <Text style={styles.optionTitle}>Set 2 Factor Authentication</Text>
              <Text style={styles.optionDescription}>
                Add another layer of protection to your account
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
          </TouchableOpacity>

          <View style={styles.separator} />

          <TouchableOpacity
            style={styles.option}
            onPress={openPrivacyPolicy}
            activeOpacity={0.75}
          >
            <View style={styles.optionIcon}>
              <Ionicons name="document-text-outline" size={22} color={colors.primary} />
            </View>
            <View style={styles.optionText}>
              <Text style={styles.optionTitle}>Privacy policy</Text>
              <Text style={styles.optionDescription}>
                Read how Student Centre handles your data
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <View style={styles.logoutArea}>
          <TouchableOpacity
            style={styles.logoutButton}
            onPress={() => {
              setError('');
              setStep('logout');
            }}
            activeOpacity={0.75}
          >
            <Ionicons name="log-out-outline" size={21} color={colors.primary} />
            <Text style={styles.logoutText}>Log Out</Text>
          </TouchableOpacity>

          {deletionDate ? (
            <>
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 14,
                  lineHeight: 21,
                  textAlign: 'center',
                  marginTop: 18,
                }}
              >
                Your account is scheduled for deletion on {deletionLabel}. You can keep using
                Student Centre until then.
              </Text>
              <TouchableOpacity
                style={[
                  styles.logoutButton,
                  { marginTop: 12, backgroundColor: colors.primary, borderColor: colors.primary },
                ]}
                onPress={withdrawDeletion}
                disabled={deletionBusy}
                activeOpacity={0.75}
              >
                {deletionBusy ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="refresh-outline" size={21} color="#FFFFFF" />
                    <Text style={[styles.logoutText, { color: '#FFFFFF' }]}>
                      Withdraw deletion request
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity
              style={[styles.logoutButton, { marginTop: 12, backgroundColor: 'transparent', borderWidth: 0 }]} // quietDeleteApplied
              onPress={confirmDeleteAccount}
              disabled={deletionBusy}
              activeOpacity={0.75}
            >
              {deletionBusy ? (
                <ActivityIndicator color="#D93025" />
              ) : (
                <>
                  <Ionicons name="trash-outline" size={21} color="#D93025" />
                  <Text style={[styles.logoutText, { color: '#D93025' }]}>Delete account</Text>
                </>
              )}
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>

      <TwoStepVerification visible={twoStepVisible} onClose={() => setTwoStepVisible(false)} />

      {toastVisible && (
        <View style={[styles.toast, { bottom: Math.max(insets.bottom, 16) + 12 }]}>
          <Text style={styles.toastText}>Coming soon</Text>
        </View>
      )}

      <Modal
        visible={step !== null}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={closeModal}
      >
        <View style={[styles.modalScreen, { paddingTop: insets.top }]}>
          <View style={styles.modalHeader}>
            <TouchableOpacity
              onPress={closeModal}
              disabled={busy}
              style={styles.modalClose}
              accessibilityLabel="Close"
            >
              <Ionicons name="close" size={25} color={colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.modalHeaderTitle}>
              {step ? modalTitle[step] : ''}
            </Text>
            <View style={styles.headerSpacer} />
          </View>

          <KeyboardAvoidingView
            style={styles.modalBody}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <ScrollView
              contentContainerStyle={styles.modalContent}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.modalIcon}>
                <Ionicons
                  name={step === 'logout' ? 'log-out-outline' : 'shield-checkmark-outline'}
                  size={30}
                  color={colors.primary}
                />
              </View>

              <Text style={styles.modalTitle}>
                {step ? modalTitle[step] : ''}
              </Text>
              <Text style={styles.modalDescription}>
                {step ? modalDescription[step] : ''}
              </Text>

              {step === 'current' && (
                <>
                  <Text style={styles.fieldLabel}>Current password</Text>
                  <View style={styles.inputWrapper}>
                    <TextInput
                      style={styles.input}
                      value={currentPassword}
                      onChangeText={setCurrentPassword}
                      placeholder="Enter current password"
                      placeholderTextColor={colors.textSecondary}
                      secureTextEntry={!showCurrentPassword}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <TouchableOpacity
                      onPress={() => setShowCurrentPassword(!showCurrentPassword)}
                      style={styles.eyeButton}
                    >
                      <Ionicons
                        name={showCurrentPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={21}
                        color={colors.textSecondary}
                      />
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    onPress={() => {
                      setError('');
                      setEmail(user?.email || '');
                      setStep('email');
                    }}
                    style={styles.forgotLink}
                  >
                    <Text style={styles.forgotText}>Forgot password?</Text>
                  </TouchableOpacity>
                </>
              )}

              {step === 'email' && (
                <>
                  <Text style={styles.fieldLabel}>Email address</Text>
                  <TextInput
                    style={styles.inputStandalone}
                    value={email}
                    onChangeText={setEmail}
                    placeholder="Enter your registered email"
                    placeholderTextColor={colors.textSecondary}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Text style={styles.helperText}>
                    The verification code will be sent to your account's registered email.
                  </Text>
                </>
              )}

              {step === 'code' && (
                <>
                  <Text style={styles.fieldLabel}>Six-digit verification code</Text>
                  <TextInput
                    style={styles.codeInput}
                    value={code}
                    onChangeText={(value) =>
                      setCode(value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="000000"
                    placeholderTextColor={colors.textSecondary}
                    keyboardType="number-pad"
                    maxLength={6}
                    textContentType="oneTimeCode"
                  />
                  <Text style={styles.helperText}>
                    Check your inbox, including the spam folder.
                  </Text>
                </>
              )}

              {step === 'update' && (
                <>
                  <Text style={styles.fieldLabel}>Current password</Text>
                  <View style={styles.inputWrapper}>
                    <TextInput
                      style={styles.input}
                      value={currentPassword}
                      onChangeText={setCurrentPassword}
                      placeholder="Enter current password"
                      placeholderTextColor={colors.textSecondary}
                      secureTextEntry={!showCurrentPassword}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <TouchableOpacity
                      onPress={() => setShowCurrentPassword(!showCurrentPassword)}
                      style={styles.eyeButton}
                    >
                      <Ionicons
                        name={showCurrentPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={21}
                        color={colors.textSecondary}
                      />
                    </TouchableOpacity>
                  </View>

                  <Text style={styles.fieldLabel}>New password</Text>
                  <View style={styles.inputWrapper}>
                    <TextInput
                      style={styles.input}
                      value={newPassword}
                      onChangeText={setNewPassword}
                      placeholder="Enter new password"
                      placeholderTextColor={colors.textSecondary}
                      secureTextEntry={!showNewPassword}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <TouchableOpacity
                      onPress={() => setShowNewPassword(!showNewPassword)}
                      style={styles.eyeButton}
                    >
                      <Ionicons
                        name={showNewPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={21}
                        color={colors.textSecondary}
                      />
                    </TouchableOpacity>
                  </View>

                  <Text style={styles.fieldLabel}>Re-enter new password</Text>
                  <View style={styles.inputWrapper}>
                    <TextInput
                      style={styles.input}
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      placeholder="Re-enter new password"
                      placeholderTextColor={colors.textSecondary}
                      secureTextEntry={!showConfirmPassword}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <TouchableOpacity
                      onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                      style={styles.eyeButton}
                    >
                      <Ionicons
                        name={showConfirmPassword ? 'eye-off-outline' : 'eye-outline'}
                        size={21}
                        color={colors.textSecondary}
                      />
                    </TouchableOpacity>
                  </View>

                  {passwordIsUnchanged && (
                    <Text style={styles.inlineError}>
                      Your new password must be different from your current password.
                    </Text>
                  )}

                  <Text style={styles.helperText}>
                    Use at least 8 characters, including letters, numbers and a symbol.
                  </Text>
                </>
              )}

              {step === 'logout' && (
                <View style={styles.logoutNotice}>
                  <Text style={styles.logoutNoticeText}>
                    You will need to sign in again to access your account.
                  </Text>
                </View>
              )}

              {error ? <Text style={styles.inlineError}>{error}</Text> : null}

              {step !== 'logout' ? (
                <TouchableOpacity
                  style={[
                    styles.primaryButton,
                    busy && styles.buttonDisabled,
                    step === 'email' && !emailIsValid && styles.buttonDisabled,
                    step === 'code' && code.length !== 6 && styles.buttonDisabled,
                  ]}
                  disabled={
                    busy ||
                    (step === 'email' && !emailIsValid) ||
                    (step === 'code' && code.length !== 6)
                  }
                  onPress={
                    step === 'current'
                      ? handleCurrentPassword
                      : step === 'email'
                        ? handleRequestCode
                        : step === 'code'
                          ? handleVerifyCode
                          : handleUpdatePassword
                  }
                >
                  {busy ? (
                    <ActivityIndicator color={colors.white} />
                  ) : (
                    <Text style={styles.primaryButtonText}>
                      {step === 'current'
                        ? 'Continue'
                        : step === 'email'
                          ? 'Request Verification Code'
                          : step === 'code'
                            ? 'Continue'
                            : 'Update password'}
                    </Text>
                  )}
                </TouchableOpacity>
              ) : (
                <View style={styles.logoutActions}>
                  <TouchableOpacity
                    style={styles.cancelButton}
                    onPress={closeModal}
                    disabled={busy}
                  >
                    <Text style={styles.cancelButtonText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.primaryButton}
                    onPress={handleLogout}
                    disabled={busy}
                  >
                    {busy ? (
                      <ActivityIndicator color={colors.white} />
                    ) : (
                      <Text style={styles.primaryButtonText}>Log Out</Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}

              {step === 'email' && (
                <TouchableOpacity
                  style={styles.backToPassword}
                  onPress={() => {
                    setError('');
                    setStep('current');
                  }}
                  disabled={busy}
                >
                  <Text style={styles.forgotText}>Back to current password</Text>
                </TouchableOpacity>
              )}
            </ScrollView>
          </KeyboardAvoidingView>

          <View style={{ height: Math.max(insets.bottom, 12) }} />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    minHeight: 58,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceLight,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  backButton: {
    width: 42,
    height: 42,
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  headerTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  headerSpacer: {
    width: 24,
  },
  content: {
    flexGrow: 1,
    padding: 18,
  },
  intro: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 24,
  },
  section: {
    backgroundColor: colors.surfaceLight,
    borderRadius: 15,
    paddingHorizontal: 15,
    paddingTop: 17,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sectionTitle: {
    color: colors.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 8,
  },
  option: {
    minHeight: 78,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  optionIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: `${colors.primary}15`,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  optionText: {
    flex: 1,
    paddingRight: 8,
  },
  optionTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  optionDescription: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginLeft: 54,
  },
  logoutArea: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingTop: 30,
  },
  logoutButton: {
    minHeight: 54,
    borderRadius: 13,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  logoutText: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primary,
  },
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: colors.textPrimary,
    borderRadius: 22,
    paddingHorizontal: 20,
    paddingVertical: 11,
    elevation: 5,
  },
  toastText: {
    color: colors.white,
    fontSize: 13,
    fontWeight: '600',
  },
  modalScreen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  modalHeader: {
    minHeight: 58,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceLight,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  modalClose: {
    width: 42,
    height: 42,
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  modalHeaderTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  modalBody: {
    flex: 1,
  },
  modalContent: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 32,
    paddingBottom: 28,
  },
  modalIcon: {
    width: 62,
    height: 62,
    borderRadius: 20,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  modalTitle: {
    fontSize: 23,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 9,
  },
  modalDescription: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 27,
  },
  fieldLabel: {
    color: colors.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 8,
    marginTop: 15,
  },
  inputWrapper: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 11,
    backgroundColor: colors.surfaceLight,
    flexDirection: 'row',
    alignItems: 'center',
  },
  input: {
    flex: 1,
    minHeight: 50,
    paddingHorizontal: 14,
    color: colors.textPrimary,
    fontSize: 15,
  },
  eyeButton: {
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  inputStandalone: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 11,
    backgroundColor: colors.surfaceLight,
    paddingHorizontal: 14,
    color: colors.textPrimary,
    fontSize: 15,
  },
  codeInput: {
    minHeight: 60,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 11,
    backgroundColor: colors.surfaceLight,
    paddingHorizontal: 14,
    color: colors.textPrimary,
    fontSize: 25,
    fontWeight: '700',
    letterSpacing: 9,
    textAlign: 'center',
  },
  helperText: {
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 9,
  },
  forgotLink: {
    alignSelf: 'flex-end',
    paddingVertical: 15,
  },
  forgotText: {
    color: colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  backToPassword: {
    alignSelf: 'center',
    paddingVertical: 20,
  },
  inlineError: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 10,
  },
  primaryButton: {
    minHeight: 52,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    marginTop: 26,
  },
  primaryButtonText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
  },
  buttonDisabled: {
    opacity: 0.45,
  },
  logoutNotice: {
    backgroundColor: colors.surfaceLight,
    padding: 15,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  logoutNoticeText: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  logoutActions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 10,
  },
  cancelButton: {
    flex: 1,
    minHeight: 52,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceLight,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 26,
  },
  cancelButtonText: {
    color: colors.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
});
