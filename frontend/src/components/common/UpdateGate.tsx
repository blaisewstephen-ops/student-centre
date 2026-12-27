import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../../theme/colors';
import {
  type ReleaseInfo,
  canInstall,
  downloadUpdate,
  fetchLatestRelease,
  findDownloadedUpdate,
  getInstalledVersion,
  installApk,
  isUpdaterAvailable,
  openInstallSettings,
  verifyUpdate,
} from '../../services/appUpdate.service';

type Phase = 'idle' | 'available' | 'downloading' | 'downloaded';

const RECHECK_MS = 30 * 60 * 1000;

export default function UpdateGate() {
  const insets = useSafeAreaInsets();
  const [release, setRelease] = useState<ReleaseInfo | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [filePath, setFilePath] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [modalDismissed, setModalDismissed] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const phaseRef = useRef<Phase>('idle');
  const awaitingPermission = useRef(false);
  const lastCheck = useRef(0);

  const changePhase = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  const check = useCallback(async () => {
    if (!isUpdaterAvailable()) return;
    if (phaseRef.current === 'downloading' || phaseRef.current === 'downloaded') return;
    lastCheck.current = Date.now();
    try {
      const [installed, latest] = await Promise.all([getInstalledVersion(), fetchLatestRelease()]);
      if (!latest || latest.versionCode <= installed.versionCode) {
        setRelease(null);
        changePhase('idle');
        return;
      }
      setRelease(latest);

      const existing = await findDownloadedUpdate(latest);
      if (existing) {
        try {
          await verifyUpdate(existing, latest);
          setFilePath(existing);
          changePhase('downloaded');
          return;
        } catch {
          // Fall through to a fresh download.
        }
      }
      changePhase('available');
    } catch {
      // Offline or server unavailable: try again next time.
    }
  }, []);

  const startDownload = async () => {
    if (!release || phaseRef.current === 'downloading') return;
    setError('');
    setProgress(0);
    changePhase('downloading');
    if (!release.mandatory) setModalDismissed(true);
    try {
      const path = await downloadUpdate(release, setProgress);
      setFilePath(path);
      changePhase('downloaded');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The download failed. Please try again.');
      changePhase('available');
      setModalDismissed(false);
    }
  };

  const install = async () => {
    if (!filePath) return;
    try {
      if (!(await canInstall())) {
        awaitingPermission.current = true;
        Alert.alert(
          'Allow installs',
          'To install the update, switch on "Allow from this source" for Student Centre on the next screen, then come back.',
          [
            {
              text: 'Open settings',
              onPress: () => {
                void openInstallSettings();
              },
            },
            {
              text: 'Cancel',
              style: 'cancel',
              onPress: () => {
                awaitingPermission.current = false;
              },
            },
          ]
        );
        return;
      }
      await installApk(filePath);
    } catch {
      Alert.alert('Could not install', 'Please try again.');
    }
  };

  const installRef = useRef(install);
  installRef.current = install;

  useEffect(() => {
    void check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (awaitingPermission.current) {
        awaitingPermission.current = false;
        void canInstall().then((ok) => {
          if (ok) void installRef.current();
        });
        return;
      }
      if (Date.now() - lastCheck.current > RECHECK_MS) void check();
    });
    return () => sub.remove();
  }, [check]);

  if (!release || phase === 'idle') return null;

  const pct = Math.round(progress * 100);
  const showModal =
    !modalDismissed &&
    (phase === 'available' ||
      (release.mandatory && (phase === 'downloading' || phase === 'downloaded')));
  const showBanner =
    !release.mandatory && !bannerDismissed && (phase === 'downloading' || phase === 'downloaded');

  const progressBar = (
    <View style={styles.track}>
      <View style={[styles.fill, { flex: progress }]} />
      <View style={{ flex: 1 - progress }} />
    </View>
  );

  return (
    <>
      <Modal
        visible={showModal}
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => {
          if (!release.mandatory) setModalDismissed(true);
        }}
      >
        <View style={[styles.screen, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
          <View style={styles.center}>
            <Ionicons name="cloud-download-outline" size={84} color={colors.primary} />
            <Text style={styles.title}>New updates available</Text>
            <Text style={styles.body}>
              An update for the Student Centre app is available. Please download the updated version.
            </Text>
            <Text style={styles.version}>Version {release.versionName}</Text>
            {release.notes ? (
              <ScrollView style={styles.notesBox} contentContainerStyle={styles.notesContent}>
                <Text style={styles.notes}>{release.notes}</Text>
              </ScrollView>
            ) : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </View>

          <View style={styles.actions}>
            {phase === 'downloading' ? (
              <View style={styles.progressWrap}>
                {progressBar}
                <Text style={styles.progressText}>Downloading... {pct}%</Text>
              </View>
            ) : phase === 'downloaded' ? (
              <TouchableOpacity style={styles.primaryButton} onPress={install} activeOpacity={0.85}>
                <Text style={styles.primaryText}>Install update</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={styles.primaryButton} onPress={startDownload} activeOpacity={0.85}>
                <Text style={styles.primaryText}>Download update</Text>
              </TouchableOpacity>
            )}
            {!release.mandatory && phase === 'available' ? (
              <TouchableOpacity style={styles.laterButton} onPress={() => setModalDismissed(true)}>
                <Text style={styles.laterText}>Later</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </Modal>

      {showBanner ? (
        <View style={[styles.bannerWrap, { top: insets.top + 8 }]} pointerEvents="box-none">
          <View style={styles.banner}>
            {phase === 'downloading' ? (
              <View style={styles.bannerBody}>
                <Text style={styles.bannerTitle}>Downloading update... {pct}%</Text>
                {progressBar}
              </View>
            ) : (
              <View style={styles.bannerRow}>
                <View style={styles.bannerBody}>
                  <Text style={styles.bannerTitle}>Update downloaded</Text>
                  <Text style={styles.bannerSub}>Version {release.versionName} is ready to install.</Text>
                </View>
                <TouchableOpacity style={styles.bannerButton} onPress={install} activeOpacity={0.85}>
                  <Text style={styles.bannerButtonText}>Install update</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setBannerDismissed(true)}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons name="close" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 24 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: { marginTop: 20, fontSize: 28, fontWeight: '800', color: colors.primary, textAlign: 'center' },
  body: { marginTop: 12, fontSize: 16, lineHeight: 23, color: colors.textSecondary, textAlign: 'center' },
  version: { marginTop: 14, fontSize: 14, fontWeight: '700', color: colors.textPrimary },
  notesBox: {
    marginTop: 16,
    maxHeight: 140,
    alignSelf: 'stretch',
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  notesContent: { padding: 14 },
  notes: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  error: { marginTop: 14, fontSize: 14, color: '#b3261e', textAlign: 'center' },
  actions: { alignItems: 'stretch' },
  primaryButton: {
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  laterButton: { alignItems: 'center', paddingVertical: 14 },
  laterText: { fontSize: 15, fontWeight: '600', color: colors.textSecondary },
  progressWrap: { paddingVertical: 8 },
  progressText: { marginTop: 10, textAlign: 'center', fontSize: 15, fontWeight: '700', color: colors.primary },
  track: {
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.border,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  fill: { backgroundColor: colors.primary, borderRadius: 5 },
  bannerWrap: { position: 'absolute', left: 12, right: 12, zIndex: 1000, elevation: 20 },
  banner: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  bannerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bannerBody: { flex: 1, gap: 8 },
  bannerTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
  bannerSub: { fontSize: 13, color: colors.textSecondary },
  bannerButton: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 19,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerButtonText: { color: '#fff', fontSize: 14, fontWeight: '700' },
});
