import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Passkey } from 'react-native-passkey';

import { colors } from '../../theme/colors';
import { useAuth } from '../../context/AuthContext';
import {
  hasPasswordProvider,
  reauthenticateFirebasePassword,
  reauthenticateWithGoogle,
} from '../../services/firebase-auth.service';
import {
  type MfaStatus,
  confirmEmail,
  confirmTotp,
  getMfaStatus,
  getPasskeyRegisterOptions,
  mfaErrorMessage,
  reauthenticateKeepingMfa,
  regenerateBackupCodes,
  registerPasskey,
  removePasskey,
  removeRecoveryEmail,
  removeTotp,
  setMfaEnabled,
  startEmailSetup,
  startTotpSetup,
} from '../../services/mfa.service';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
type Sheet = 'passkey' | 'totp' | 'email' | 'codes' | null;

interface Props {
  visible: boolean;
  onClose: () => void;
}

export default function TwoStepVerification({ visible, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const { authProvider } = useAuth();

  const [stage, setStage] = useState<'gate' | 'settings'>('gate');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [gateBusy, setGateBusy] = useState(false);
  const [gateError, setGateError] = useState('');

  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [switching, setSwitching] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [codes, setCodes] = useState<string[]>([]);

  const usesPassword = visible && authProvider === 'firebase' ? hasPasswordProvider() : true;

  useEffect(() => {
    if (visible) {
      setStage('gate');
      setPassword('');
      setShowPassword(false);
      setGateError('');
      setStatus(null);
      setStatusError('');
      setSheet(null);
    }
  }, [visible]);

  const loadStatus = useCallback(async () => {
    setStatusError('');
    try {
      setStatus(await getMfaStatus());
    } catch (e) {
      setStatusError(mfaErrorMessage(e));
    }
  }, []);

  const confirmIdentity = async () => {
    if (gateBusy) return;
    if (usesPassword && !password) {
      setGateError('Enter your password to continue.');
      return;
    }
    setGateBusy(true);
    setGateError('');
    try {
      if (usesPassword) {
        await reauthenticateKeepingMfa(() => reauthenticateFirebasePassword(password));
      } else {
        await reauthenticateKeepingMfa(() => reauthenticateWithGoogle());
      }
      setPassword('');
      await loadStatus();
      setStage('settings');
    } catch (e) {
      setGateError(mfaErrorMessage(e));
    } finally {
      setGateBusy(false);
    }
  };

  const turnOn = async () => {
    setSwitching(true);
    try {
      const result = await setMfaEnabled(true);
      await loadStatus();
      if (result.backupCodes?.length) {
        setCodes(result.backupCodes);
        setSheet('codes');
      }
    } catch (e) {
      Alert.alert('Could not turn on', mfaErrorMessage(e));
    } finally {
      setSwitching(false);
    }
  };

  const turnOff = () => {
    Alert.alert(
      'Turn off two-step verification?',
      'Your account will be protected by your password only.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Turn off',
          style: 'destructive',
          onPress: async () => {
            setSwitching(true);
            try {
              await setMfaEnabled(false);
              await loadStatus();
            } catch (e) {
              Alert.alert('Could not turn off', mfaErrorMessage(e));
            } finally {
              setSwitching(false);
            }
          },
        },
      ]
    );
  };

  const newBackupCodes = () => {
    Alert.alert(
      'Create new backup codes?',
      'Your old backup codes will stop working.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Create',
          onPress: async () => {
            try {
              setCodes(await regenerateBackupCodes());
              setSheet('codes');
              await loadStatus();
            } catch (e) {
              Alert.alert('Could not create codes', mfaErrorMessage(e));
            }
          },
        },
      ]
    );
  };

  const addPasskey = () => {
    if (!Passkey.isSupported() && !(status?.passkeys.length)) {
      Alert.alert('Passkeys unavailable', 'This phone does not support passkeys. Use the authenticator app or a recovery email instead.');
      return;
    }
    setSheet('passkey');
  };

  const passkeyCount = status?.passkeys.length ?? 0;

  const rows: Array<{
    key: Exclude<Sheet, 'codes' | null>;
    icon: IconName;
    title: string;
    subtitle: string;
    has: boolean;
    onPress: () => void;
  }> = status
    ? [
        {
          key: 'passkey',
          icon: 'finger-print-outline',
          title: 'Passkeys',
          subtitle: passkeyCount
            ? passkeyCount + (passkeyCount === 1 ? ' passkey added' : ' passkeys added')
            : 'Confirm it is you with your fingerprint, face or screen lock',
          has: passkeyCount > 0,
          onPress: addPasskey,
        },
        {
          key: 'totp',
          icon: 'keypad-outline',
          title: 'Authenticator app',
          subtitle: status.methods.totp
            ? 'Set up'
            : 'Use a 6-digit code from an app such as Google Authenticator',
          has: status.methods.totp,
          onPress: () => setSheet('totp'),
        },
        {
          key: 'email',
          icon: 'mail-outline',
          title: 'Account recovery email',
          subtitle: status.methods.email && status.recoveryEmail
            ? status.recoveryEmail
            : 'Get a sign-in code by email',
          has: status.methods.email,
          onPress: () => setSheet('email'),
        },
      ]
    : [];

  const closeAll = () => {
    if (gateBusy || switching) return;
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={closeAll}>
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        {stage === 'gate' ? (
          <>
            <View style={styles.header}>
              <TouchableOpacity onPress={closeAll} style={styles.headerButton} accessibilityLabel="Close">
                <Ionicons name="close" size={25} color={colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.headerTitle}>Two-step verification</Text>
              <View style={styles.headerButton} />
            </View>

            <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
              <ScrollView contentContainerStyle={styles.gateContent} keyboardShouldPersistTaps="handled">
                <View style={styles.badge}>
                  <Ionicons name="shield-checkmark-outline" size={30} color={colors.primary} />
                </View>
                <Text style={styles.gateTitle}>Confirm it is you</Text>
                <Text style={styles.gateText}>
                  {usesPassword
                    ? 'Enter your password to manage two-step verification.'
                    : 'Sign in with Google again to manage two-step verification.'}
                </Text>

                {usesPassword ? (
                  <>
                    <Text style={styles.fieldLabel}>Password</Text>
                    <View style={styles.inputWrap}>
                      <TextInput
                        style={styles.input}
                        value={password}
                        onChangeText={setPassword}
                        secureTextEntry={!showPassword}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder="Your password"
                        placeholderTextColor={colors.textSecondary}
                        editable={!gateBusy}
                        onSubmitEditing={() => void confirmIdentity()}
                      />
                      <TouchableOpacity onPress={() => setShowPassword((v) => !v)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                        <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={22} color={colors.textSecondary} />
                      </TouchableOpacity>
                    </View>
                  </>
                ) : null}

                {gateError ? <Text style={styles.error}>{gateError}</Text> : null}

                <TouchableOpacity
                  style={[styles.primaryButton, gateBusy && styles.disabled]}
                  onPress={() => void confirmIdentity()}
                  disabled={gateBusy}
                  activeOpacity={0.85}
                >
                  {gateBusy ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : usesPassword ? (
                    <Text style={styles.primaryText}>Continue</Text>
                  ) : (
                    <View style={styles.row}>
                      <Ionicons name="logo-google" size={20} color="#FFFFFF" />
                      <Text style={[styles.primaryText, { marginLeft: 10 }]}>Continue with Google</Text>
                    </View>
                  )}
                </TouchableOpacity>
              </ScrollView>
            </KeyboardAvoidingView>
          </>
        ) : (
          <>
            <View style={styles.header}>
              <TouchableOpacity onPress={closeAll} style={styles.headerButton} accessibilityLabel="Close">
                <Ionicons name="close" size={25} color={colors.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.headerTitle}>Two-step verification</Text>
              <View style={styles.toggleWrap}>
                {switching ? (
                  <ActivityIndicator color={colors.primary} />
                ) : (
                  <>
                    <Text style={[styles.toggleLabel, status?.enabled && { color: colors.primary }]}>
                      {status?.enabled ? 'On' : 'Off'}
                    </Text>
                    <Switch
                      value={Boolean(status?.enabled)}
                      onValueChange={(next) => (next ? void turnOn() : turnOff())}
                      disabled={!status}
                      trackColor={{ false: colors.border, true: colors.primary }}
                      thumbColor="#FFFFFF"
                    />
                  </>
                )}
              </View>
            </View>

            <ScrollView contentContainerStyle={[styles.settingsContent, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}>
              {statusError ? (
                <>
                  <Text style={styles.error}>{statusError}</Text>
                  <TouchableOpacity style={styles.primaryButton} onPress={() => void loadStatus()}>
                    <Text style={styles.primaryText}>Try again</Text>
                  </TouchableOpacity>
                </>
              ) : !status ? (
                <ActivityIndicator color={colors.primary} style={{ marginTop: 30 }} />
              ) : (
                <>
                  <Text style={styles.intro}>
                    {status.enabled
                      ? 'Two-step verification is on. When you sign in on a new device, you will be asked for one of the methods below.'
                      : 'Add at least one method, then switch two-step verification on to protect your account.'}
                  </Text>

                  <View style={styles.card}>
                    {rows.map((row, index) => (
                      <View key={row.key}>
                        {index > 0 ? <View style={styles.separator} /> : null}
                        <View style={styles.optionRow}>
                          <View style={styles.optionIcon}>
                            <Ionicons name={row.icon} size={22} color={colors.primary} />
                          </View>
                          <View style={styles.optionText}>
                            <Text style={styles.optionTitle}>{row.title}</Text>
                            <Text style={styles.optionSubtitle} numberOfLines={2}>{row.subtitle}</Text>
                          </View>
                          <TouchableOpacity
                            style={row.has ? styles.updatePill : styles.addPill}
                            onPress={row.onPress}
                            activeOpacity={0.85}
                          >
                            <Text style={row.has ? styles.updatePillText : styles.addPillText}>
                              {row.has ? 'Update' : 'Add'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))}
                  </View>

                  {status.enabled ? (
                    <TouchableOpacity style={styles.codesRow} onPress={newBackupCodes} activeOpacity={0.8}>
                      <Ionicons name="key-outline" size={20} color={colors.primary} />
                      <View style={styles.optionText}>
                        <Text style={styles.optionTitle}>Backup codes</Text>
                        <Text style={styles.optionSubtitle}>
                          {status.backupCodesLeft} unused. Tap to create new codes.
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
                    </TouchableOpacity>
                  ) : null}
                </>
              )}
            </ScrollView>
          </>
        )}

        <AuthenticatorSheet
          visible={sheet === 'totp'}
          hasTotp={Boolean(status?.methods.totp)}
          onClose={() => setSheet(null)}
          onChanged={loadStatus}
        />
        <EmailSheet
          visible={sheet === 'email'}
          hasEmail={Boolean(status?.methods.email)}
          onClose={() => setSheet(null)}
          onChanged={loadStatus}
        />
        <PasskeySheet
          visible={sheet === 'passkey'}
          passkeys={status?.passkeys ?? []}
          onClose={() => setSheet(null)}
          onChanged={loadStatus}
        />
        <BackupCodesSheet visible={sheet === 'codes'} codes={codes} onClose={() => setSheet(null)} />
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

function SheetFrame(props: { visible: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={props.onClose}>
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={props.onClose} style={styles.headerButton} accessibilityLabel="Back">
            <Ionicons name="arrow-back" size={24} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{props.title}</Text>
          <View style={styles.headerButton} />
        </View>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={[styles.sheetContent, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
            keyboardShouldPersistTaps="handled"
          >
            {props.children}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

function PrimaryButton(props: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  return (
    <TouchableOpacity
      style={[styles.primaryButton, (props.busy || props.disabled) && styles.disabled]}
      onPress={props.onPress}
      disabled={props.busy || props.disabled}
      activeOpacity={0.85}
    >
      {props.busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{props.label}</Text>}
    </TouchableOpacity>
  );
}

function AuthenticatorSheet(props: {
  visible: boolean;
  hasTotp: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const { visible, hasTotp, onClose, onChanged } = props;
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setSetup(null);
    setCode('');
    setError('');
    startTotpSetup()
      .then((value) => {
        if (!cancelled) setSetup(value);
      })
      .catch((e) => {
        if (!cancelled) setError(mfaErrorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const openApp = async () => {
    if (!setup) return;
    try {
      await Linking.openURL(setup.uri);
    } catch {
      Alert.alert(
        'No authenticator app found',
        'Install an authenticator app such as Google Authenticator, then come back and enter the key below.'
      );
    }
  };

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await confirmTotp(code.trim());
      await onChanged();
      onClose();
    } catch (e) {
      setError(mfaErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    Alert.alert('Remove authenticator app?', 'You will no longer be able to use it to verify your sign-in.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await removeTotp();
            await onChanged();
            onClose();
          } catch (e) {
            Alert.alert('Could not remove', mfaErrorMessage(e));
          }
        },
      },
    ]);
  };

  const spaced = setup ? (setup.secret.match(/.{1,4}/g) ?? []).join(' ') : '';

  return (
    <SheetFrame visible={visible} title="Authenticator app" onClose={onClose}>
      <Text style={styles.stepTitle}>1. Add Student Centre to your authenticator app</Text>
      <Text style={styles.body}>
        {hasTotp ? 'Setting this up again replaces your current authenticator app once you confirm the new code. ' : ''}
        Tap the button to open your authenticator app, or type the key in by hand.
      </Text>
      <PrimaryButton label="Open authenticator app" onPress={() => void openApp()} disabled={!setup} />
      <Text style={styles.fieldLabel}>Setup key</Text>
      <View style={styles.keyBox}>
        {setup ? <Text style={styles.keyText} selectable>{spaced}</Text> : <ActivityIndicator color={colors.primary} />}
      </View>
      <Text style={styles.hint}>Press and hold the key to copy it. Choose "time based" if asked.</Text>

      <Text style={[styles.stepTitle, { marginTop: 26 }]}>2. Enter the 6-digit code</Text>
      <TextInput
        style={styles.codeInput}
        value={code}
        onChangeText={setCode}
        placeholder="123456"
        placeholderTextColor={colors.textSecondary}
        keyboardType="number-pad"
        maxLength={8}
        editable={!busy}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <PrimaryButton label="Confirm" onPress={() => void confirm()} busy={busy} disabled={!setup || code.trim().length < 6} />

      {hasTotp ? (
        <TouchableOpacity onPress={remove} style={styles.dangerLink}>
          <Text style={styles.dangerText}>Remove authenticator app</Text>
        </TouchableOpacity>
      ) : null}
    </SheetFrame>
  );
}

function EmailSheet(props: {
  visible: boolean;
  hasEmail: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const { visible, hasEmail, onClose, onChanged } = props;
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) {
      setStep('email');
      setEmail('');
      setCode('');
      setSentTo('');
      setError('');
    }
  }, [visible]);

  const send = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await startEmailSetup(email.trim());
      setSentTo(result.sentTo);
      setCode('');
      setStep('code');
    } catch (e) {
      setError(mfaErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await confirmEmail(code.trim());
      await onChanged();
      onClose();
    } catch (e) {
      setError(mfaErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    Alert.alert('Remove recovery email?', 'You will no longer be able to get sign-in codes by email.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await removeRecoveryEmail();
            await onChanged();
            onClose();
          } catch (e) {
            Alert.alert('Could not remove', mfaErrorMessage(e));
          }
        },
      },
    ]);
  };

  return (
    <SheetFrame visible={visible} title="Account recovery email" onClose={onClose}>
      {step === 'email' ? (
        <>
          <Text style={styles.body}>
            We will email a 6-digit code to this address when you sign in on a new device. Use an address you can
            always open.
          </Text>
          <Text style={styles.fieldLabel}>Email address</Text>
          <TextInput
            style={styles.textInput}
            value={email}
            onChangeText={setEmail}
            placeholder="name@example.com"
            placeholderTextColor={colors.textSecondary}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <PrimaryButton label="Send code" onPress={() => void send()} busy={busy} disabled={!email.includes('@')} />
        </>
      ) : (
        <>
          <Text style={styles.body}>We sent a 6-digit code to {sentTo}. It expires in 10 minutes.</Text>
          <TextInput
            style={styles.codeInput}
            value={code}
            onChangeText={setCode}
            placeholder="123456"
            placeholderTextColor={colors.textSecondary}
            keyboardType="number-pad"
            maxLength={8}
            editable={!busy}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <PrimaryButton label="Confirm" onPress={() => void confirm()} busy={busy} disabled={code.trim().length < 6} />
          <TouchableOpacity onPress={() => setStep('email')} style={styles.linkButton} disabled={busy}>
            <Text style={styles.linkText}>Use a different email</Text>
          </TouchableOpacity>
        </>
      )}

      {hasEmail ? (
        <TouchableOpacity onPress={remove} style={styles.dangerLink}>
          <Text style={styles.dangerText}>Remove recovery email</Text>
        </TouchableOpacity>
      ) : null}
    </SheetFrame>
  );
}

function PasskeySheet(props: {
  visible: boolean;
  passkeys: MfaStatus['passkeys'];
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const { visible, passkeys, onClose, onChanged } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) setError('');
  }, [visible]);

  const add = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const options = await getPasskeyRegisterOptions();
      let result: any;
      try {
        result = await Passkey.create(options as any);
      } catch (e) {
        const text = String((e as any)?.error ?? (e as any)?.message ?? '');
        if (/cancel/i.test(text)) return;
        throw new Error('This phone could not create a passkey. Make sure a screen lock is set up and try again.');
      }
      await registerPasskey({ ...result, clientExtensionResults: result?.clientExtensionResults ?? {} });
      await onChanged();
    } catch (e) {
      setError(mfaErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = (id: string, name: string) => {
    Alert.alert('Remove passkey?', name + ' will no longer work for signing in.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await removePasskey(id);
            await onChanged();
          } catch (e) {
            Alert.alert('Could not remove', mfaErrorMessage(e));
          }
        },
      },
    ]);
  };

  return (
    <SheetFrame visible={visible} title="Passkeys" onClose={onClose}>
      <Text style={styles.body}>
        A passkey lets you confirm it is you with your fingerprint, face or screen lock. It is stored safely on
        your phone and your Google account, and cannot be guessed or phished.
      </Text>

      {passkeys.length ? (
        <View style={[styles.card, { marginBottom: 20 }]}>
          {passkeys.map((p, index) => (
            <View key={p.id}>
              {index > 0 ? <View style={styles.separator} /> : null}
              <View style={styles.optionRow}>
                <View style={styles.optionIcon}>
                  <Ionicons name="finger-print-outline" size={22} color={colors.primary} />
                </View>
                <View style={styles.optionText}>
                  <Text style={styles.optionTitle}>{p.name}</Text>
                  <Text style={styles.optionSubtitle}>Added {new Date(p.createdAt).toLocaleDateString()}</Text>
                </View>
                <TouchableOpacity onPress={() => remove(p.id, p.name)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                  <Text style={styles.dangerText}>Remove</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <PrimaryButton label={passkeys.length ? 'Add another passkey' : 'Add a passkey'} onPress={() => void add()} busy={busy} />
    </SheetFrame>
  );
}

function BackupCodesSheet(props: { visible: boolean; codes: string[]; onClose: () => void }) {
  return (
    <SheetFrame visible={props.visible} title="Backup codes" onClose={props.onClose}>
      <Text style={styles.body}>
        Save these codes somewhere safe, such as a screenshot or a note you keep private. If you lose your phone,
        each code lets you sign in once. They will not be shown again.
      </Text>
      <View style={styles.codesBox}>
        {props.codes.map((c) => (
          <Text key={c} style={styles.codeLine} selectable>{c}</Text>
        ))}
      </View>
      <Text style={styles.hint}>Press and hold a code to copy it.</Text>
      <PrimaryButton label="I have saved these codes" onPress={props.onClose} />
    </SheetFrame>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  header: {
    minHeight: 56,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  headerButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: colors.textPrimary },
  toggleWrap: { minWidth: 92, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  toggleLabel: { marginRight: 6, fontSize: 14, fontWeight: '700', color: colors.textSecondary },
  gateContent: { padding: 22, paddingTop: 36 },
  badge: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gateTitle: { marginTop: 16, fontSize: 22, fontWeight: '800', color: colors.primary, textAlign: 'center' },
  gateText: { marginTop: 8, marginBottom: 24, fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center' },
  fieldLabel: { marginTop: 18, marginBottom: 8, fontSize: 14, fontWeight: '700', color: colors.textPrimary },
  inputWrap: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceLight,
    marginBottom: 16,
  },
  input: { flex: 1, fontSize: 16, color: colors.textPrimary },
  textInput: {
    height: 54,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceLight,
    fontSize: 16,
    color: colors.textPrimary,
    marginBottom: 16,
  },
  codeInput: {
    height: 58,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceLight,
    fontSize: 24,
    letterSpacing: 5,
    textAlign: 'center',
    color: colors.textPrimary,
    marginTop: 10,
    marginBottom: 16,
  },
  primaryButton: {
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  primaryText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  disabled: { opacity: 0.55 },
  error: { marginVertical: 10, fontSize: 14, lineHeight: 20, color: colors.danger, textAlign: 'center' },
  settingsContent: { padding: 18 },
  intro: { fontSize: 14, lineHeight: 21, color: colors.textSecondary, marginBottom: 16 },
  card: {
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  optionRow: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  optionIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionText: { flex: 1 },
  optionTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
  optionSubtitle: { marginTop: 2, fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 68 },
  addPill: {
    minWidth: 76,
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPillText: { fontSize: 14, fontWeight: '700', color: colors.primary },
  updatePill: {
    minWidth: 76,
    height: 36,
    paddingHorizontal: 16,
    borderRadius: 18,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updatePillText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  codesRow: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sheetContent: { padding: 22 },
  stepTitle: { fontSize: 16, fontWeight: '800', color: colors.textPrimary, marginBottom: 8 },
  body: { fontSize: 15, lineHeight: 22, color: colors.textSecondary, marginBottom: 16 },
  hint: { marginTop: 8, fontSize: 13, color: colors.textSecondary },
  keyBox: {
    minHeight: 54,
    padding: 14,
    borderRadius: 14,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyText: { fontSize: 17, fontWeight: '700', letterSpacing: 1.5, color: colors.textPrimary, textAlign: 'center' },
  codesBox: {
    padding: 18,
    borderRadius: 16,
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 8,
  },
  codeLine: { paddingVertical: 6, fontSize: 18, fontWeight: '700', letterSpacing: 2, textAlign: 'center', color: colors.textPrimary },
  dangerLink: { alignItems: 'center', paddingVertical: 22 },
  dangerText: { fontSize: 15, fontWeight: '700', color: colors.danger },
  linkButton: { alignItems: 'center', paddingVertical: 14 },
  linkText: { fontSize: 15, fontWeight: '600', color: colors.primary },
});
