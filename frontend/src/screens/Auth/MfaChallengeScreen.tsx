import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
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
  type MfaStatus,
  getMfaStatus,
  getPasskeyLoginOptions,
  mfaErrorMessage,
  sendLoginEmailCode,
  verifyBackupCode,
  verifyLoginEmailCode,
  verifyPasskeyLogin,
  verifyTotpCode,
} from '../../services/mfa.service';

type Mode = 'menu' | 'totp' | 'email' | 'backup';

function passkeyProblem(error: unknown): string | null {
  const text = String((error as any)?.error ?? (error as any)?.message ?? '');
  if (/cancel/i.test(text)) return null;
  if ((error as any)?.response) return mfaErrorMessage(error);
  if (/no.?credential/i.test(text)) {
    return 'No passkey for this account was found on this phone. Try another method.';
  }
  return 'The passkey could not be used. Try another method.';
}

export default function MfaChallengeScreen() {
  const insets = useSafeAreaInsets();
  const { completeMfa, logout } = useAuth();

  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState<Mode>('menu');
  const [code, setCode] = useState('');
  const [emailSentTo, setEmailSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const finish = useCallback(async () => {
    await completeMfa();
  }, [completeMfa]);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const next = await getMfaStatus();
      setStatus(next);
      if (!next.enabled || next.verified) {
        await finish();
      }
    } catch (e) {
      setLoadError(mfaErrorMessage(e));
    }
  }, [finish]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(mfaErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = () =>
    run(async () => {
      const clean = code.trim();
      if (!clean) throw new Error('Enter the code to continue.');
      if (mode === 'totp') await verifyTotpCode(clean);
      else if (mode === 'email') await verifyLoginEmailCode(clean);
      else await verifyBackupCode(clean);
      await finish();
    });

  const sendEmail = () =>
    run(async () => {
      const sent = await sendLoginEmailCode();
      setEmailSentTo(sent.sentTo);
      setCode('');
      setMode('email');
    });

  const usePasskey = () =>
    run(async () => {
      try {
        const options = await getPasskeyLoginOptions();
        const result = await Passkey.get(options as any);
        await verifyPasskeyLogin({ ...(result as any), clientExtensionResults: (result as any).clientExtensionResults ?? {} });
      } catch (e) {
        const message = passkeyProblem(e);
        if (message === null) return;
        throw new Error(message);
      }
      await finish();
    });

  const choose = (next: Mode) => {
    setMode(next);
    setCode('');
    setError('');
  };

  const methods = status?.methods;
  const passkeyAvailable = Boolean(methods?.passkey) && Passkey.isSupported();

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.badge}>
            <Ionicons name="shield-checkmark" size={34} color={colors.primary} />
          </View>
          <Text style={styles.title}>Two-step verification</Text>

          {loadError ? (
            <>
              <Text style={styles.error}>{loadError}</Text>
              <TouchableOpacity style={styles.primaryButton} onPress={() => void load()} activeOpacity={0.85}>
                <Text style={styles.primaryText}>Try again</Text>
              </TouchableOpacity>
            </>
          ) : !status ? (
            <ActivityIndicator color={colors.primary} style={styles.loader} />
          ) : mode === 'menu' ? (
            <>
              <Text style={styles.subtitle}>
                For your security, confirm it is really you. Choose a way to continue.
              </Text>

              {methods?.totp ? (
                <MethodButton icon="keypad-outline" label="Use authenticator app" onPress={() => choose('totp')} />
              ) : null}
              {passkeyAvailable ? (
                <MethodButton icon="finger-print-outline" label="Use a passkey" onPress={usePasskey} busy={busy} />
              ) : null}
              {methods?.email ? (
                <MethodButton
                  icon="mail-outline"
                  label={'Email me a code' + (status.recoveryEmail ? ' (' + status.recoveryEmail + ')' : '')}
                  onPress={sendEmail}
                  busy={busy}
                />
              ) : null}
              {methods?.backup ? (
                <TouchableOpacity onPress={() => choose('backup')} style={styles.linkButton}>
                  <Text style={styles.linkText}>Use a backup code</Text>
                </TouchableOpacity>
              ) : null}
              {!methods?.totp && !passkeyAvailable && !methods?.email && !methods?.backup ? (
                <Text style={styles.error}>
                  None of your verification methods can be used on this phone. Sign in on a device where you
                  set them up, or use a backup code if you have one.
                </Text>
              ) : null}
            </>
          ) : (
            <>
              <Text style={styles.subtitle}>
                {mode === 'totp'
                  ? 'Open your authenticator app and enter the 6-digit code for Student Centre.'
                  : mode === 'email'
                    ? 'We sent a 6-digit code to ' + (emailSentTo || 'your recovery email') + '. It expires in 10 minutes.'
                    : 'Enter one of the backup codes you saved. Each code works once.'}
              </Text>
              <TextInput
                style={styles.input}
                value={code}
                onChangeText={setCode}
                placeholder={mode === 'backup' ? 'XXXXX-XXXXX' : '123456'}
                placeholderTextColor={colors.textSecondary}
                keyboardType={mode === 'backup' ? 'default' : 'number-pad'}
                autoCapitalize={mode === 'backup' ? 'characters' : 'none'}
                autoCorrect={false}
                maxLength={mode === 'backup' ? 12 : 8}
                autoFocus
                editable={!busy}
                onSubmitEditing={() => void submitCode()}
              />
              <TouchableOpacity
                style={[styles.primaryButton, busy && styles.disabled]}
                onPress={() => void submitCode()}
                disabled={busy}
                activeOpacity={0.85}
              >
                {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Verify</Text>}
              </TouchableOpacity>
              {mode === 'email' ? (
                <TouchableOpacity onPress={() => void sendEmail()} style={styles.linkButton} disabled={busy}>
                  <Text style={styles.linkText}>Send a new code</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity onPress={() => choose('menu')} style={styles.linkButton} disabled={busy}>
                <Text style={styles.linkText}>Choose another way</Text>
              </TouchableOpacity>
            </>
          )}

          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <TouchableOpacity onPress={() => void logout()} style={styles.signOut} disabled={busy}>
        <Text style={styles.signOutText}>Sign out</Text>
      </TouchableOpacity>
    </View>
  );
}

function MethodButton(props: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  busy?: boolean;
}) {
  return (
    <TouchableOpacity style={styles.method} onPress={props.onPress} activeOpacity={0.8} disabled={props.busy}>
      <Ionicons name={props.icon} size={22} color={colors.primary} />
      <Text style={styles.methodText}>{props.label}</Text>
      {props.busy ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 22 },
  flex: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center' },
  badge: {
    alignSelf: 'center',
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { marginTop: 18, fontSize: 26, fontWeight: '800', color: colors.primary, textAlign: 'center' },
  subtitle: { marginTop: 10, marginBottom: 22, fontSize: 15, lineHeight: 22, color: colors.textSecondary, textAlign: 'center' },
  loader: { marginTop: 30 },
  method: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
    marginBottom: 12,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  methodText: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  input: {
    height: 56,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceLight,
    paddingHorizontal: 16,
    fontSize: 22,
    letterSpacing: 4,
    textAlign: 'center',
    color: colors.textPrimary,
    marginBottom: 16,
  },
  primaryButton: {
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  disabled: { opacity: 0.6 },
  linkButton: { alignItems: 'center', paddingVertical: 14 },
  linkText: { fontSize: 15, fontWeight: '600', color: colors.primary },
  error: { marginTop: 14, fontSize: 14, lineHeight: 20, color: colors.danger, textAlign: 'center' },
  signOut: { alignItems: 'center', paddingVertical: 12 },
  signOutText: { fontSize: 15, fontWeight: '600', color: colors.textSecondary },
});
