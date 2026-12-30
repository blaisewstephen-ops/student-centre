import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import {
ActivityIndicator,
Animated,
Easing,
Alert,
Dimensions,
Image,
Modal,
Platform,
RefreshControl,
ScrollView,
StatusBar,
StyleSheet,
Text,
TextInput,
TouchableOpacity,
View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as NavigationBar from 'expo-navigation-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AuthenticatedImage from '../../components/common/AuthenticatedImage';
import { api } from '../../services/api';
import { Audio, Video, ResizeMode } from 'expo-av';
import Pdf from 'react-native-pdf';
import { unzipSync, strFromU8 } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { colors } from '../../theme/colors';
import { useAuth } from '../../context/AuthContext';
import {
completeAcademicProfile,
fetchAcademicProfile,
updateAcademicProfile,
type AcademicProfileCompletionInput,
} from '../../services/academic-profile.service';
import type { AcademicProfile, InstitutionCategory } from '../../types/models';
import {
getDownloadedResources,
syncFocusDownloads,
removeDownloadedResource,
type DownloadedResource,
} from '../../services/downloads.service';

const { height: WINDOW_HEIGHT, width: WINDOW_WIDTH } = Dimensions.get('window');

const INSTITUTION_CATEGORIES: { value: InstitutionCategory; label: string }[] = [
{ value: 'university', label: 'University' },
{ value: 'college', label: 'College' },
{ value: 'polytechnic', label: 'Polytechnic' },
{ value: 'national_polytechnic', label: 'National polytechnic' },
{ value: 'tvet', label: 'TVET' },
{ value: 'vocational', label: 'Vocational' },
{ value: 'specialized', label: 'Specialized institution' },
{ value: 'other', label: 'Other' },
];

function parseList(value: string): string[] {
const seen = new Set<string>();
return value
.split(/[,\n]/)
.map(item => item.trim())
.filter(item => {
if (!item) return false;
const key = item.toLocaleLowerCase();
if (seen.has(key)) return false;
seen.add(key);
return true;
});
}

function getErrorStatus(error: unknown): number | undefined {
return (error as any)?.response?.status;
}

export default function ProfileScreen() {
const { user, refreshUser } = useAuth();
const navigation = useNavigation<any>();
const insets = useSafeAreaInsets();
const authUser = user as any;
const currentName = authUser?.displayName || authUser?.name || 'Student';
const currentAvatar =
authUser?.photoURL || authUser?.avatarUrl || authUser?.avatar || null;
const currentCover = authUser?.coverImageUrl || null;

const [profile, setProfile] = useState<AcademicProfile | null>(null);
const [selectedArchiveKey, setSelectedArchiveKey] = useState<string | null>(null);

const academicHistory = profile?.academicHistory || [];
const selectedArchive = useMemo(
  () =>
    academicHistory.find(item => item.periodKey === selectedArchiveKey) ||
    academicHistory[academicHistory.length - 1] ||
    null,
  [academicHistory, selectedArchiveKey],
);
const [isProfileLoading, setIsProfileLoading] = useState(true);
const [profileError, setProfileError] = useState<string | null>(null);
const [isSavingProfile, setIsSavingProfile] = useState(false);
const [isEditing, setIsEditing] = useState(false);

const [country, setCountry] = useState('');
const [institution, setInstitution] = useState('');
const [institutionCategory, setInstitutionCategory] =
useState<InstitutionCategory | ''>('');
const [program, setProgram] = useState('');
const [levelOfStudy, setLevelOfStudy] = useState('');
const [yearOfStudy, setYearOfStudy] = useState('');
const [mainUnitsInput, setMainUnitsInput] = useState('');
const [commonUnitsInput, setCommonUnitsInput] = useState('');
const [otherUnitsInput, setOtherUnitsInput] = useState('');
const [subjectCombinationsInput, setSubjectCombinationsInput] = useState('');

const [isRefreshing, setIsRefreshing] = useState(false);
const [toastMessage, setToastMessage] = useState<string | null>(null);
const [profileImageBusy, setProfileImageBusy] = useState(false);
const [imageSheetType, setImageSheetType] = useState<'avatar' | 'cover' | null>(null);
const [imageViewer, setImageViewer] = useState<{ uri: string; type: 'avatar' | 'cover' } | null>(null);
const [quote, setQuote] = useState('');
const [tempQuote, setTempQuote] = useState('');
const [isQuoteModalVisible, setIsQuoteModalVisible] = useState(false);
const [activeProfileTab, setActiveProfileTab] = useState<'downloads' | 'preferences'>('downloads');
const [preferences, setPreferences] = useState({
  favoriteBooks: [] as string[],
  academicAssociations: [] as string[],
  technologyInterests: [] as string[],
});
const [preferenceInputs, setPreferenceInputs] = useState({
  favoriteBooks: '',
  academicAssociations: '',
  technologyInterests: '',
});
const [preferencesBusy, setPreferencesBusy] = useState(false);

const [downloadedResources, setDownloadedResources] =
useState<DownloadedResource[]>([]);
const [downloadsLoading, setDownloadsLoading] = useState(false);
const [selectedDownloadUnit, setSelectedDownloadUnit] =
useState<string | null>(null);
const [selectedOfflineResource, setSelectedOfflineResource] =
useState<DownloadedResource | null>(null);
const [isOfflineViewerVisible, setIsOfflineViewerVisible] = useState(false);
const [pdfPage, setPdfPage] = useState(1);
const [pdfPageCount, setPdfPageCount] = useState(0);
const [offlineText, setOfflineText] = useState('');
const [offlineParagraphs, setOfflineParagraphs] = useState<Array<{ text: string; heading: boolean }>>([]);
const [offlineLoading, setOfflineLoading] = useState(false);
const [offlineError, setOfflineError] = useState('');
const [offlineViewerBarsHidden, setOfflineViewerBarsHidden] = useState(false);
const offlineViewerTouchStart = useRef<{ x: number; y: number } | null>(null);
const pdfRef = useRef<Pdf | null>(null);
const audioSoundRef = useRef<Audio.Sound | null>(null);
const audioLoadIdRef = useRef(0);
const audioProgressIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
const audioPlaybackRunRef = useRef(0);

const [isAudioPlaying, setIsAudioPlaying] = useState(false);
const [isAudioMuted, setIsAudioMuted] = useState(false);
const [audioPositionMillis, setAudioPositionMillis] = useState(0);
const [audioDurationMillis, setAudioDurationMillis] = useState(0);

const audioPulse = useRef(new Animated.Value(1)).current;
const audioWaveValuesRef = useRef<Animated.Value[]>([]);
if (audioWaveValuesRef.current.length === 0) {
  audioWaveValuesRef.current = Array.from(
    { length: 25 },
    () => new Animated.Value(0.15),
  );
}
const audioWaveValues = audioWaveValuesRef.current;

const stopOfflineAudioAnimations = () => {
  audioPulse.stopAnimation();
  audioPulse.setValue(1);

  audioWaveValues.forEach(value => {
    value.stopAnimation();
    value.setValue(0.15);
  });
};

const formatAudioTime = (milliseconds: number) => {
  const totalSeconds = Math.floor(Math.max(0, milliseconds) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

const toggleOfflineAudio = useCallback(async () => {
  const stopProgressTracking = () => {
    audioPlaybackRunRef.current += 1;

    if (audioProgressIntervalRef.current) {
      clearInterval(audioProgressIntervalRef.current);
      audioProgressIntervalRef.current = null;
    }
  };

  const startProgressTracking = () => {
    stopProgressTracking();

    const playbackRun = audioPlaybackRunRef.current;
    let progressCheckInFlight = false;

    audioProgressIntervalRef.current = setInterval(() => {
      if (
        progressCheckInFlight ||
        playbackRun !== audioPlaybackRunRef.current
      ) return;

      const currentSound = audioSoundRef.current;
      if (!currentSound) {
        stopProgressTracking();
        return;
      }

      progressCheckInFlight = true;

      void currentSound.getStatusAsync()
        .then(status => {
          // Ignore results from an earlier playback session.
          if (
            playbackRun !== audioPlaybackRunRef.current ||
            currentSound !== audioSoundRef.current ||
            !status.isLoaded
          ) return;

          setAudioPositionMillis(
            status.didJustFinish
              ? (status.durationMillis || status.positionMillis || 0)
              : (status.positionMillis || 0)
          );
          setAudioDurationMillis(status.durationMillis || 0);

          if (status.didJustFinish || !status.isPlaying) {
            setIsAudioPlaying(false);
            stopOfflineAudioAnimations();
            stopProgressTracking();
          } else {
            setIsAudioPlaying(true);
          }
        })
        .catch(error => {
          console.warn(
            '[ProfileOfflineViewer] Audio progress update failed:',
            error,
          );
        })
        .finally(() => {
          progressCheckInFlight = false;
        });
    }, 1000);
  };

  try {
    let sound = audioSoundRef.current;

    if (!sound) {
      if (!selectedOfflineResource?.localUri) return;

      const created = await Audio.Sound.createAsync(
        { uri: selectedOfflineResource.localUri },
        {
          shouldPlay: true,
          isMuted: isAudioMuted,
          progressUpdateIntervalMillis: 1000,
        },
        status => {
          if (!status.isLoaded) return;

          if (status.didJustFinish) {
            setIsAudioPlaying(false);
            stopOfflineAudioAnimations();
            setAudioPositionMillis(
              status.durationMillis || status.positionMillis || 0
            );
            setAudioDurationMillis(status.durationMillis || 0);
            stopProgressTracking();
            return;
          }

          setIsAudioPlaying(status.isPlaying);
          setAudioPositionMillis(status.positionMillis || 0);
          setAudioDurationMillis(status.durationMillis || 0);
        },
      );

      sound = created.sound;
      audioSoundRef.current = sound;
      await sound.setProgressUpdateIntervalAsync(1000);

      if (created.status.isLoaded) {
        setIsAudioPlaying(created.status.isPlaying);
        setAudioPositionMillis(created.status.positionMillis || 0);
        setAudioDurationMillis(created.status.durationMillis || 0);
      }

      startProgressTracking();
      return;
    }

    if (isAudioPlaying) {
      // Reflect Pause immediately; the native pause command follows.
      setIsAudioPlaying(false);
      stopOfflineAudioAnimations();
      stopProgressTracking();
      await sound.pauseAsync();
      return;
    }

    const isAtEnd =
      audioDurationMillis > 0 &&
      audioPositionMillis >= audioDurationMillis - 250;

    if (isAtEnd) {
      await sound.replayAsync();
    } else {
      await sound.playAsync();
    }

    // Set playing state after the native command succeeds so the
    // animation effect starts consistently on both first play and replay.
    setIsAudioPlaying(true);
    startProgressTracking();
  } catch (error) {
    setIsAudioPlaying(false);
    stopProgressTracking();
    console.error('[ProfileOfflineViewer] Audio playback error:', error);
    Alert.alert(
      'Audio playback',
      'This saved audio file could not be played.',
    );
  }
}, [
  selectedOfflineResource,
  isAudioMuted,
  isAudioPlaying,
  audioPositionMillis,
  audioDurationMillis,
]);

const toggleOfflineAudioMute = useCallback(async () => {
  const nextMuted = !isAudioMuted;
  setIsAudioMuted(nextMuted);

  try {
    if (audioSoundRef.current) {
      await audioSoundRef.current.setIsMutedAsync(nextMuted);
    }
  } catch (error) {
    console.error('[ProfileOfflineViewer] Audio mute error:', error);
    Alert.alert('Audio playback', 'The mute setting could not be changed.');
  }
}, [isAudioMuted]);

useEffect(() => {
  if (
    !isAudioPlaying ||
    selectedOfflineResource?.type !== 'audio'
  ) {
    stopOfflineAudioAnimations();
    return;
  }

  const pulseAnimation = Animated.loop(
    Animated.sequence([
      Animated.timing(audioPulse, {
        toValue: 1.16,
        duration: 650,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.timing(audioPulse, {
        toValue: 1,
        duration: 650,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
    ]),
  );

  pulseAnimation.start();

  const waveAnimations = audioWaveValues.map((value, index) =>
    Animated.loop(
      Animated.sequence([
        Animated.timing(value, {
          toValue: 0.35 + ((index * 7) % 10) / 15,
          duration: 230 + (index % 5) * 85,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: false,
        }),
        Animated.timing(value, {
          toValue: 0.12,
          duration: 260 + (index % 4) * 70,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: false,
        }),
      ]),
    ),
  );

  waveAnimations.forEach(animation => animation.start());

  return () => {
    pulseAnimation.stop();
    waveAnimations.forEach(animation => animation.stop());
  };
}, [
  isAudioPlaying,
  selectedOfflineResource?.type,
  audioPulse,
  audioWaveValues,
]);

const isEducation = /\beducation(al)?\b/i.test(program);

const showToast = useCallback((message: string) => {
setToastMessage(message);
}, []);

const handleChangeProfileImage = useCallback(async (type: 'avatar' | 'cover') => {
  if (profileImageBusy) return;

  try {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Photo access required', 'Allow photo-library access to choose an image.');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: type === 'avatar' ? [1, 1] : [16, 9],
      quality: 0.85,
    });

    if (result.canceled || !result.assets?.[0]?.uri) return;

    const asset = result.assets[0];
    const fileInfo = await FileSystem.getInfoAsync(asset.uri);
    const fileSize = asset.fileSize || (
      fileInfo.exists && 'size' in fileInfo ? fileInfo.size : 0
    );

    if (!fileSize || fileSize > 5 * 1024 * 1024) {
      Alert.alert('Image size', 'Choose an image that is no larger than 5 MB.');
      return;
    }

    const extension = asset.uri.split('?')[0].split('.').pop()?.toLowerCase();
    const mimeType =
      asset.mimeType ||
      (extension === 'png' ? 'image/png' :
       extension === 'webp' ? 'image/webp' : 'image/jpeg');

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
      Alert.alert('Unsupported image', 'Choose a JPEG, PNG or WebP image.');
      return;
    }

    setProfileImageBusy(true);

    const { data: upload } = await api.post<{
      uploadUrl: string;
      method: 'PUT';
      headers: Record<string, string>;
      expiresIn: number;
      maxFileSize: number;
    }>('/users/me/image-upload-url', {
      type,
      mimeType,
      fileSize,
    });

    const transfer = await FileSystem.uploadAsync(
      upload.uploadUrl,
      asset.uri,
      {
        httpMethod: 'PUT',
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: { 'Content-Type': mimeType },
      }
    );

    if (transfer.status < 200 || transfer.status >= 300) {
      throw new Error(`Image transfer failed (HTTP ${transfer.status}).`);
    }

    await api.post('/users/me/image-upload-complete', { type });
    await refreshUser();
    showToast(type === 'avatar' ? 'Profile photo updated.' : 'Cover image updated.');
  } catch (error) {
    const message =
      (error as any)?.response?.data?.message ||
      (error as any)?.message ||
      'The image could not be updated. Please try again.';
    Alert.alert('Image update failed', message);
  } finally {
    setProfileImageBusy(false);
  }
}, [profileImageBusy, refreshUser, showToast]);

const handleRemoveProfileImage = useCallback((type: 'avatar' | 'cover') => {
  if (profileImageBusy) return;

  Alert.alert(
    type === 'avatar' ? 'Remove profile photo?' : 'Remove cover image?',
    'This image will no longer appear on your profile.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setProfileImageBusy(true);
          try {
            await api.delete(`/users/me/image/${type}`);
            await refreshUser();
            showToast(type === 'avatar' ? 'Profile photo removed.' : 'Cover image removed.');
          } catch (error) {
            const message =
              (error as any)?.response?.data?.message ||
              'The image could not be removed. Please try again.';
            Alert.alert('Removal failed', message);
          } finally {
            setProfileImageBusy(false);
          }
        },
      },
    ]
  );
}, [profileImageBusy, refreshUser, showToast]);

const applyProfileToDraft = useCallback((value: AcademicProfile | null) => {
setCountry(value?.country || '');
setInstitution(value?.institution || '');
setInstitutionCategory(value?.institutionCategory || '');
setProgram(value?.program || '');
setLevelOfStudy(value?.levelOfStudy || '');
setYearOfStudy(value?.yearOfStudy || '');
setMainUnitsInput((value?.mainUnits || []).join('\n'));
setCommonUnitsInput((value?.commonUnits || []).join('\n'));
setOtherUnitsInput((value?.otherUnits || []).join('\n'));
setSubjectCombinationsInput(
(value?.subjectCombinations || []).join('\n'),
);
}, []);

const loadProfile = useCallback(async () => {
setIsProfileLoading(true);
setProfileError(null);

const accountId = user?.id;
const cacheKey = accountId
? `@students_centre/academic_profile_cache:${encodeURIComponent(accountId)}`
: null;
let hasCachedProfile = false;

if (cacheKey) {
try {
const cached = await AsyncStorage.getItem(cacheKey);
if (cached) {
const parsed: unknown = JSON.parse(cached);
if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
const cachedProfile = parsed as AcademicProfile;
setProfile(cachedProfile);
applyProfileToDraft(cachedProfile);
hasCachedProfile = true;
}
}
} catch (cacheError) {
console.warn('[Profile] Cached academic profile unavailable:', cacheError);
}
}

try {
const result = await fetchAcademicProfile();
setProfile(result);
applyProfileToDraft(result);
if (cacheKey) {
try {
await AsyncStorage.setItem(cacheKey, JSON.stringify(result));
} catch (cacheError) {
console.warn('[Profile] Academic profile cache could not be saved:', cacheError);
}
}
} catch (error) {
if (getErrorStatus(error) === 404) {
setProfile(null);
applyProfileToDraft(null);
if (cacheKey) {
try {
await AsyncStorage.removeItem(cacheKey);
} catch (cacheError) {
console.warn('[Profile] Stale academic profile cache could not be cleared:', cacheError);
}
}
} else if (!hasCachedProfile) {
setProfileError(
'Your academic profile could not be loaded. Check your connection and try again.',
);
}
} finally {
setIsProfileLoading(false);
}
}, [applyProfileToDraft, user?.id]);

const loadDownloads = useCallback(async () => {
const accountId = user?.id;
if (!accountId) {
setDownloadedResources([]);
setDownloadsLoading(false);
return;
}

setDownloadsLoading(true);
try {
const localItems = await getDownloadedResources(accountId);
setDownloadedResources(localItems);
} catch {
Alert.alert(
'Downloads unavailable',
'Your saved files could not be loaded.',
);
setDownloadsLoading(false);
return;
}
setDownloadsLoading(false);

// Refresh Focus assignments after local downloads are already visible.
void (async () => {
try {
await syncFocusDownloads(accountId);
const updatedItems = await getDownloadedResources(accountId);
if (user?.id === accountId) {
setDownloadedResources(updatedItems);
}
} catch (syncError) {
console.warn('[Profile] Focus Downloads sync unavailable:', syncError);
}
})();
}, [user?.id]);

useFocusEffect(
useCallback(() => {
void loadProfile();
void loadDownloads();
return undefined;
}, [loadProfile, loadDownloads]),
);

useEffect(() => {
if (toastMessage === null) return undefined;
const timer = setTimeout(() => setToastMessage(null), 2800);
return () => clearTimeout(timer);
}, [toastMessage]);

useEffect(() => {
  setQuote(user?.quote || '');
  setPreferences({
    favoriteBooks: user?.preferences?.favoriteBooks || [],
    academicAssociations: user?.preferences?.academicAssociations || [],
    technologyInterests: user?.preferences?.technologyInterests || [],
  });
}, [user?.id, user?.quote, user?.preferences]);

const downloadsByUnit = useMemo(() => {
return downloadedResources.reduce<Record<string, DownloadedResource[]>>(
(groups, item) => {
const unit = item.courseUnit || 'Other downloads';
if (!groups[unit]) groups[unit] = [];
groups[unit].push(item);
return groups;
},
{},
);
}, [downloadedResources]);

const onRefresh = useCallback(async () => {
setIsRefreshing(true);
try {
await Promise.all([loadProfile(), loadDownloads()]);
} finally {
setIsRefreshing(false);
}
}, [loadProfile, loadDownloads]);

const openOfflineResource = useCallback(async (item: DownloadedResource) => {
const audioLoadId = ++audioLoadIdRef.current;
if (audioProgressIntervalRef.current) {
  clearInterval(audioProgressIntervalRef.current);
  audioProgressIntervalRef.current = null;
}
const previousAudioSound = audioSoundRef.current;
audioSoundRef.current = null;
if (previousAudioSound) {
  void previousAudioSound.unloadAsync().catch(() => {});
}
const fileName = (item.fileName || '').toLowerCase();
const mimeType = (item.mimeType || '').split(';')[0].trim().toLowerCase();

const isPdf = fileName.endsWith('.pdf') || mimeType === 'application/pdf';
const isTxt = fileName.endsWith('.txt') || mimeType === 'text/plain';
const isDocx =
fileName.endsWith('.docx') ||
mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

if (item.type === 'document' && !isPdf && !isTxt && !isDocx) {
Alert.alert(
'Document viewer',
'This file format is not supported yet. PDF, TXT and DOCX files can be opened here.',
);
return;
}

setPdfPage(1);
setPdfPageCount(0);
setOfflineText('');
setOfflineParagraphs([]);
setOfflineError('');
setIsAudioPlaying(false);
setIsAudioMuted(false);
setAudioPositionMillis(0);
setAudioDurationMillis(0);
setOfflineLoading(item.type === 'document' && !isPdf);
setOfflineViewerBarsHidden(false);
setSelectedOfflineResource(item);
setIsOfflineViewerVisible(true);
void NavigationBar.setVisibilityAsync('visible').catch(() => {});

if (item.type === 'audio') {
  void (async () => {
    try {
      const created = await Audio.Sound.createAsync(
        { uri: item.localUri },
        {
          shouldPlay: false,
          isMuted: false,
          progressUpdateIntervalMillis: 1000,
        },
        status => {
          if (
            audioLoadIdRef.current !== audioLoadId ||
            !status.isLoaded
          ) return;

          setAudioPositionMillis(
            status.didJustFinish
              ? (status.durationMillis || status.positionMillis || 0)
              : (status.positionMillis || 0)
          );
          setAudioDurationMillis(status.durationMillis || 0);

        },
      );

      if (audioLoadIdRef.current !== audioLoadId) {
        await created.sound.unloadAsync().catch(() => {});
        return;
      }

      audioSoundRef.current = created.sound;
      await created.sound.setProgressUpdateIntervalAsync(1000);

      if (created.status.isLoaded) {
        setIsAudioPlaying(false);
        setAudioPositionMillis(created.status.positionMillis || 0);
        setAudioDurationMillis(created.status.durationMillis || 0);
      }
    } catch (error) {
      if (audioLoadIdRef.current !== audioLoadId) return;
      console.error('[ProfileOfflineViewer] Audio preparation error:', error);
      Alert.alert(
        'Audio playback',
        'This saved audio file could not be prepared for playback.',
      );
    }
  })();
}

if (isTxt) {
try {
const text = await FileSystem.readAsStringAsync(item.localUri, {
encoding: FileSystem.EncodingType.UTF8,
});
const isRecoveryCodeFile = /recovery[-_\s]?codes?/i.test(item.fileName || '');
const safeText = isRecoveryCodeFile
? text
    .split(/\\r?\\n/)
    .filter(line => {
      const token = line.trim();
      // Hide only standalone alphanumeric tokens containing both letters and digits.
      // Keep headings, prose, and numeric-only information visible.
      return !/^[A-Za-z0-9]{8,24}$/.test(token) ||
        !/[A-Za-z]/.test(token) ||
        !/[0-9]/.test(token);
    })
    .join('\\n')
: text;

setOfflineText(
isRecoveryCodeFile
? 'Recovery-code strings are hidden for security. Other file content is shown below.\\n\\n' + safeText
: safeText
);
setOfflineLoading(false);
} catch {
setOfflineError('The saved text file could not be read. It may be damaged or unavailable.');
setOfflineLoading(false);
}
}

if (isDocx) {
try {
const base64 = await FileSystem.readAsStringAsync(item.localUri, {
encoding: FileSystem.EncodingType.Base64,
});
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const cleaned = base64.replace(/[^A-Za-z0-9+/]/g, '');
const bytes: number[] = [];
let buffer = 0;
let bits = 0;

for (const character of cleaned) {
const value = alphabet.indexOf(character);
if (value < 0) continue;
buffer = (buffer << 6) | value;
bits += 6;
if (bits >= 8) {
bits -= 8;
bytes.push((buffer >> bits) & 255);
}
}

const archive = unzipSync(new Uint8Array(bytes));
const documentXml = archive['word/document.xml'];
if (!documentXml) {
throw new Error('This DOCX file does not contain a readable document.');
}

const parsed = new XMLParser({
ignoreAttributes: false,
attributeNamePrefix: '@_',
}).parse(strFromU8(documentXml));

const body = parsed?.['w:document']?.['w:body'];
const rawParagraphs = body?.['w:p'];
const paragraphList = Array.isArray(rawParagraphs)
? rawParagraphs
: rawParagraphs
? [rawParagraphs]
: [];

const collectText = (node: any): string => {
if (typeof node === 'string' || typeof node === 'number') return String(node);
if (Array.isArray(node)) return node.map(collectText).join('');
if (!node || typeof node !== 'object') return '';

const textContainerKeys = new Set([
'w:p', 'w:r', 'w:hyperlink', 'w:smartTag', 'w:sdt',
'w:sdtContent', 'w:ins', 'w:customXml', 'w:txbxContent',
]);

return Object.entries(node)
.map(([key, value]) => {
if (key === 'w:t') {
if (
value &&
typeof value === 'object' &&
Object.prototype.hasOwnProperty.call(value, '#text')
) {
return String((value as Record<string, unknown>)['#text'] ?? '');
}
return collectText(value);
}
if (key === 'w:tab') return '\t';
if (key === 'w:br' || key === 'w:cr') return '\n';
if (textContainerKeys.has(key)) return collectText(value);
return '';
})
.join('');
};

const paragraphs = paragraphList
.map((paragraph: any) => {
const style = paragraph?.['w:pPr']?.['w:pStyle']?.['@_w:val'] || '';
return {
text: collectText(paragraph).trim(),
heading: /heading|title/i.test(String(style)),
};
})
.filter((paragraph: { text: string }) => paragraph.text.length > 0);

if (!paragraphs.length) {
throw new Error('No readable text was found in this DOCX document.');
}

setOfflineParagraphs(paragraphs);
setOfflineLoading(false);
} catch (error: any) {
console.error('[ProfileOfflineViewer] Failed to open DOCX:', error);
setOfflineError(
error?.message || 'The saved DOCX file could not be read. It may be damaged or unavailable.'
);
setOfflineLoading(false);
}
}
}, []);

const toggleOfflineViewerSystemBars = useCallback(async () => {
const hide = !offlineViewerBarsHidden;
setOfflineViewerBarsHidden(hide);
try {
await NavigationBar.setVisibilityAsync(hide ? 'hidden' : 'visible');
} catch (error) {
console.warn('[ProfileOfflineViewer] Could not toggle navigation bar:', error);
}
}, [offlineViewerBarsHidden]);

const handleOfflineViewerTouchStart = (event: any) => {
const { pageX, pageY } = event.nativeEvent;
offlineViewerTouchStart.current = { x: pageX, y: pageY };
};

const handleOfflineViewerTouchEnd = (event: any) => {
const start = offlineViewerTouchStart.current;
offlineViewerTouchStart.current = null;
if (!start || !isOfflineViewerVisible) return;

const { pageX, pageY } = event.nativeEvent;
const moved = Math.abs(pageX - start.x) + Math.abs(pageY - start.y);
if (moved < 12) {
void toggleOfflineViewerSystemBars();
}
};

const closeOfflineViewer = useCallback(() => {
audioLoadIdRef.current += 1;
if (audioProgressIntervalRef.current) {
  clearInterval(audioProgressIntervalRef.current);
  audioProgressIntervalRef.current = null;
}
setOfflineViewerBarsHidden(false);
void NavigationBar.setVisibilityAsync('visible').catch(() => {});
setIsOfflineViewerVisible(false);
setSelectedOfflineResource(null);
setIsAudioPlaying(false);
setIsAudioMuted(false);
setAudioPositionMillis(0);
setAudioDurationMillis(0);
const audioSound = audioSoundRef.current;
audioSoundRef.current = null;
if (audioSound) {
  void audioSound.unloadAsync().catch(() => {});
}
setOfflineText('');
setOfflineParagraphs([]);
setOfflineLoading(false);
setOfflineError('');
setPdfPage(1);
setPdfPageCount(0);
}, []);

const openDownloadedUnit = useCallback((unit: string) => {
navigation.navigate('MainTabs', {
screen: 'AppTabs',
params: {
screen: 'LibraryTab',
params: { selectedUnit: unit },
},
});
}, [navigation]);

const confirmRemoveDownload = useCallback((item: DownloadedResource) => {
Alert.alert(
'Remove downloaded file?',
`${item.title} will be removed from this device. The online resource will not be deleted.`,
[
{ text: 'Cancel', style: 'cancel' },
{
text: 'Remove',
style: 'destructive',
onPress: async () => {
try {
if (!user?.id) {
throw new Error('Please sign in to manage downloads.');
}
await removeDownloadedResource(user.id, item.resourceId);
setDownloadedResources(current =>
  current.filter(resource => resource.resourceId !== item.resourceId)
);
} catch {
Alert.alert(
'Removal failed',
'The downloaded file could not be removed.',
);
}
},
},
 ],
);
}, [loadDownloads, user?.id]);

const handleSaveProfile = useCallback(async () => {
const cleanCountry = country.trim();
const cleanInstitution = institution.trim();
const cleanProgram = program.trim();
const cleanLevel = levelOfStudy.trim();
const cleanYear = yearOfStudy.trim();

if (
!cleanCountry ||
!cleanInstitution ||
!cleanProgram ||
!cleanLevel ||
!cleanYear
) {
Alert.alert(
'Required details',
'Enter your country, institution, programme, level of study and year of study.',
);
return;
}

const mainUnits = parseList(mainUnitsInput);
const commonUnits = parseList(commonUnitsInput);
const otherUnits = parseList(otherUnitsInput);
const allUnits = [...mainUnits, ...commonUnits, ...otherUnits];

if (allUnits.length === 0) {
Alert.alert(
'Course units required',
'Add at least one main, common or other course unit.',
);
return;
}

const normalizedUnits = allUnits.map(item => item.toLocaleLowerCase());
if (new Set(normalizedUnits).size !== normalizedUnits.length) {
Alert.alert(
'Duplicate course units',
'A course unit cannot appear in more than one group.',
);
return;
}

const subjectCombinations = parseList(subjectCombinationsInput);
if (isEducation) {
if (subjectCombinations.length > 20) {
Alert.alert(
'Too many subject combinations',
'You can add a maximum of 20 subject combinations.',
);
return;
}
if (subjectCombinations.some(item => item.length > 60)) {
Alert.alert(
'Subject combination too long',
'Each subject combination must be 60 characters or fewer.',
);
return;
}
}

const currentUnitGroups = {
mainUnits,
commonUnits,
otherUnits,
};
const unitDetails = (profile?.unitDetails || []).flatMap(detail => {
const matchingUnit = currentUnitGroups[detail.category].find(
unit => unit.toLocaleLowerCase() === detail.unit.toLocaleLowerCase(),
);
return matchingUnit ? [{ ...detail, unit: matchingUnit }] : [];
});

const payload: AcademicProfileCompletionInput = {
country: cleanCountry,
institution: cleanInstitution,
levelOfStudy: cleanLevel,
yearOfStudy: cleanYear,
program: cleanProgram,
mainUnits,
commonUnits,
otherUnits,
...(unitDetails.length ? { unitDetails } : {}),
...(institutionCategory ? { institutionCategory } : {}),
...(isEducation ? { subjectCombinations } : {}),
};

setIsSavingProfile(true);
try {
const saved = profile
? await updateAcademicProfile(payload)
: await completeAcademicProfile(payload);

setProfile(saved);
applyProfileToDraft(saved);
setIsEditing(false);
showToast('Academic profile saved');
} catch (error) {
const message =
(error as any)?.response?.data?.message ||
'Your academic profile could not be saved. Please try again.';
Alert.alert('Save failed', message);
} finally {
setIsSavingProfile(false);
}
}, [
country,
institution,
institutionCategory,
program,
levelOfStudy,
yearOfStudy,
mainUnitsInput,
commonUnitsInput,
otherUnitsInput,
subjectCombinationsInput,
isEducation,
profile,
applyProfileToDraft,
showToast,
 ]);

const handleCancelEdit = useCallback(() => {
applyProfileToDraft(profile);
setIsEditing(false);
}, [applyProfileToDraft, profile]);

const handleSaveQuote = useCallback(async () => {
  const cleanQuote = tempQuote.trim();
  try {
    await api.patch('/users/me/profile-details', { quote: cleanQuote });
    setQuote(cleanQuote);
    setIsQuoteModalVisible(false);
    void refreshUser().catch(() => undefined);
    showToast('Quote saved to your account.');
  } catch (error) {
    showToast((error as any)?.response?.data?.message || 'Could not save your quote.');
  }
}, [refreshUser, showToast, tempQuote]);

const handleRemoveQuote = useCallback(async () => {
  try {
    await api.patch('/users/me/profile-details', { quote: '' });
    setQuote('');
    setTempQuote('');
    setIsQuoteModalVisible(false);
    void refreshUser().catch(() => undefined);
    showToast('Quote removed.');
  } catch (error) {
    showToast((error as any)?.response?.data?.message || 'Could not remove your quote.');
  }
}, [refreshUser, showToast]);

const handleAddPreference = useCallback(async (category: 'favoriteBooks' | 'academicAssociations' | 'technologyInterests') => {
  const value = preferenceInputs[category].trim();
  if (!value) return;
  if (preferences[category].some(item => item.toLowerCase() === value.toLowerCase())) {
    showToast('That entry is already in this list.');
    return;
  }
  if (preferences[category].length >= 30) {
    showToast('You can add up to 30 entries in each category.');
    return;
  }
  const next = { ...preferences, [category]: [...preferences[category], value] };
  setPreferencesBusy(true);
  try {
    await api.patch('/users/me/profile-details', { preferences: next });
    setPreferences(next);
    setPreferenceInputs(current => ({ ...current, [category]: '' }));
    void refreshUser().catch(() => undefined);
    showToast('Preference saved.');
  } catch (error) {
    showToast((error as any)?.response?.data?.message || 'Could not save that preference.');
  } finally {
    setPreferencesBusy(false);
  }
}, [preferenceInputs, preferences, refreshUser, showToast]);

const handleRemovePreference = useCallback(async (category: 'favoriteBooks' | 'academicAssociations' | 'technologyInterests', value: string) => {
  const next = { ...preferences, [category]: preferences[category].filter(item => item !== value) };
  setPreferencesBusy(true);
  try {
    await api.patch('/users/me/profile-details', { preferences: next });
    setPreferences(next);
    void refreshUser().catch(() => undefined);
    showToast('Preference removed.');
  } catch (error) {
    showToast((error as any)?.response?.data?.message || 'Could not remove that preference.');
  } finally {
    setPreferencesBusy(false);
  }
}, [preferences, refreshUser, showToast]);

const initials = currentName
.trim()
.split(/\s+/)
.slice(0, 2)
.map((part: string) => part.charAt(0).toUpperCase())
.join('');

const selectedCategoryLabel =
INSTITUTION_CATEGORIES.find(
item => item.value === institutionCategory,
)?.label || 'Select institution category';

return (
<View style={styles.mainContainer}>
<Modal
  visible={imageSheetType !== null}
  transparent
  animationType="slide"
  onRequestClose={() => setImageSheetType(null)}
>
  <TouchableOpacity
    style={profileImageSheetStyles.backdrop}
    activeOpacity={1}
    onPress={() => setImageSheetType(null)}
  >
    <View style={[profileImageSheetStyles.card, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
      <View style={profileImageSheetStyles.handle} />
      <Text style={profileImageSheetStyles.title}>
        {imageSheetType === 'cover' ? 'Profile banner' : 'Profile picture'}
      </Text>

      {(imageSheetType === 'cover' ? currentCover : currentAvatar) ? (
        <TouchableOpacity
          style={profileImageSheetStyles.row}
          onPress={() => {
            const type = imageSheetType;
            const uri = type === 'cover' ? currentCover : currentAvatar;
            setImageSheetType(null);
            if (type && uri) setTimeout(() => setImageViewer({ uri, type }), 250);
          }}
        >
          <Ionicons name="eye-outline" size={22} color={colors.primary} />
          <Text style={profileImageSheetStyles.rowText}>
            {imageSheetType === 'cover' ? 'See profile banner' : 'See profile picture'}
          </Text>
        </TouchableOpacity>
      ) : null}

      <TouchableOpacity
        style={profileImageSheetStyles.row}
        disabled={profileImageBusy}
        onPress={() => {
          const type = imageSheetType;
          setImageSheetType(null);
          if (type) setTimeout(() => void handleChangeProfileImage(type), 250);
        }}
      >
        <Ionicons name="camera-outline" size={22} color={colors.primary} />
        <Text style={profileImageSheetStyles.rowText}>
          {imageSheetType === 'cover' ? 'Update profile banner' : 'Update profile picture'}
        </Text>
      </TouchableOpacity>

      {(imageSheetType === 'cover' ? currentCover : currentAvatar) ? (
        <TouchableOpacity
          style={profileImageSheetStyles.row}
          disabled={profileImageBusy}
          onPress={() => {
            const type = imageSheetType;
            setImageSheetType(null);
            if (type) setTimeout(() => handleRemoveProfileImage(type), 250);
          }}
        >
          <Ionicons name="trash-outline" size={22} color={colors.danger} />
          <Text style={[profileImageSheetStyles.rowText, { color: colors.danger }]}>
            {imageSheetType === 'cover' ? 'Remove profile banner' : 'Remove profile picture'}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  </TouchableOpacity>
</Modal>

<Modal
  visible={imageViewer !== null}
  animationType="fade"
  statusBarTranslucent
  onRequestClose={() => setImageViewer(null)}
>
  <View style={profileImageSheetStyles.viewer}>
    <TouchableOpacity
      style={[profileImageSheetStyles.viewerClose, { top: insets.top + 12 }]}
      onPress={() => setImageViewer(null)}
      accessibilityRole="button"
      accessibilityLabel="Close"
    >
      <Ionicons name="close" size={26} color="#FFFFFF" />
    </TouchableOpacity>
    {imageViewer ? (
      <AuthenticatedImage
        uri={imageViewer.uri}
        resizeMode="contain"
        style={{ width: '100%', height: '80%' }}
        {...(imageViewer.type === 'avatar' ? { cacheUserId: user?.id } : {})}
      />
    ) : null}
  </View>
</Modal>

<ScrollView
style={styles.container}
contentContainerStyle={styles.contentContainer}
keyboardShouldPersistTaps="handled"
refreshControl={
<RefreshControl
refreshing={isRefreshing}
onRefresh={onRefresh}
colors={[colors.primary]}
tintColor={colors.primary}
/>
}
>
<TouchableOpacity
  style={styles.bannerContainer}
  activeOpacity={0.9}
  onPress={() => setImageSheetType('cover')}
  accessibilityRole="button"
  accessibilityLabel="Profile banner options"
>
  {currentCover ? (
    <AuthenticatedImage uri={currentCover} style={styles.bannerImage} />
  ) : null}
</TouchableOpacity>

<View style={styles.profileHeaderContainer}>
<View style={styles.avatarRow}>
<TouchableOpacity
style={styles.avatarContainer}
activeOpacity={0.85}
onPress={() => setImageSheetType('avatar')}
accessibilityRole="button"
accessibilityLabel="Profile photo options"
>
{currentAvatar ? (
<AuthenticatedImage
uri={currentAvatar}
style={styles.avatarImage}
cacheUserId={user?.id}
/>
) : (
<View
style={[
styles.avatarImage,
{
alignItems: 'center',
justifyContent: 'center',
},
 ]}
>
<Text style={{ color: colors.white, fontSize: 25, fontWeight: '700' }}>
{initials || 'S'}
</Text>
</View>
)}
</TouchableOpacity>

<TouchableOpacity
style={styles.editProfileButton}
onPress={() => {
if (isEditing) {
void handleSaveProfile();
} else {
setIsEditing(true);
}
}}
disabled={isSavingProfile || isProfileLoading}
accessibilityRole="button"
>
<Text style={styles.editProfileButtonText}>
{isSavingProfile
? 'Saving...'
: isEditing
? 'Save profile'
: 'Edit profile'}
</Text>
</TouchableOpacity>
</View>



<View style={styles.userDetails}>
<Text style={styles.displayName}>{currentName}</Text>

{isProfileLoading ? (
<Text style={styles.downloadsEmptyText}>
Loading academic profile...
</Text>
) : profileError ? (
<View>
<Text style={styles.downloadsEmptyText}>{profileError}</Text>
<TouchableOpacity onPress={() => void loadProfile()}>
<Text style={styles.browseLibraryButtonText}>Try again</Text>
</TouchableOpacity>
</View>
) : profile ? (
<>
<Text style={styles.institution}>{profile.institution}</Text>
<Text style={styles.courseLevel}>{profile.program}</Text>
<Text style={styles.courseLevel}>
{[profile.levelOfStudy, profile.yearOfStudy ? (/^year/i.test(String(profile.yearOfStudy)) ? profile.yearOfStudy : `Year ${profile.yearOfStudy}`) : ''].filter(Boolean).join(' · ')}
</Text>
{!!profile.country && (
<Text style={styles.countryText}>{profile.country}</Text>
)}
</>
) : (
<Text style={styles.downloadsEmptyText}>
Academic profile not added yet.
</Text>
)}

{!isEditing && (
<TouchableOpacity
style={styles.quoteBox}
onPress={() => {
setTempQuote(quote);
setIsQuoteModalVisible(true);
}}
accessibilityRole="button"
accessibilityLabel={quote ? 'Edit saved quote' : 'Add a quote'}
>
<Text style={styles.quoteText}>
{quote ? `"${quote}"` : 'Add a quote'}
</Text>
</TouchableOpacity>
)}
</View>

{isEditing && (
<View style={styles.editFormContainer}>
<Text style={styles.inputLabel}>Country *</Text>
<TextInput
style={styles.inputField}
value={country}
onChangeText={setCountry}
placeholder="Enter your country"
placeholderTextColor={colors.textSecondary}
maxLength={80}
/>

<Text style={styles.inputLabel}>Institution *</Text>
<TextInput
style={styles.inputField}
value={institution}
onChangeText={setInstitution}
placeholder="Enter your institution"
placeholderTextColor={colors.textSecondary}
maxLength={120}
/>

<Text style={styles.inputLabel}>Institution category</Text>
<Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 7 }}>
{selectedCategoryLabel}
</Text>
<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
{INSTITUTION_CATEGORIES.map(item => (
<TouchableOpacity
key={item.value}
onPress={() => setInstitutionCategory(item.value)}
style={{
borderWidth: 1,
borderColor: institutionCategory === item.value
? colors.primary
: colors.border,
backgroundColor: institutionCategory === item.value
? colors.surfaceLight
: colors.surface,
borderRadius: 8,
paddingHorizontal: 10,
paddingVertical: 8,
}}
>
<Text style={{ color: colors.textPrimary, fontSize: 12 }}>
{item.label}
</Text>
</TouchableOpacity>
))}
</View>

<Text style={styles.inputLabel}>Programme / course *</Text>
<TextInput
style={styles.inputField}
value={program}
onChangeText={setProgram}
placeholder="Enter your programme"
placeholderTextColor={colors.textSecondary}
maxLength={120}
/>

<Text style={styles.inputLabel}>Level of study *</Text>
<TextInput
style={styles.inputField}
value={levelOfStudy}
onChangeText={setLevelOfStudy}
placeholder="e.g. Undergraduate"
placeholderTextColor={colors.textSecondary}
maxLength={40}
/>

<Text style={styles.inputLabel}>Year of study *</Text>
<TextInput
style={styles.inputField}
value={yearOfStudy}
onChangeText={setYearOfStudy}
placeholder="e.g. Year 1"
placeholderTextColor={colors.textSecondary}
maxLength={30}
/>

<Text style={styles.inputLabel}>Main course units *</Text>
<TextInput
style={[styles.inputField, { minHeight: 85, textAlignVertical: 'top' }]}
value={mainUnitsInput}
onChangeText={setMainUnitsInput}
placeholder={'Enter one unit per line'}
placeholderTextColor={colors.textSecondary}
multiline
/>

<Text style={styles.inputLabel}>Common course units</Text>
<TextInput
style={[styles.inputField, { minHeight: 75, textAlignVertical: 'top' }]}
value={commonUnitsInput}
onChangeText={setCommonUnitsInput}
placeholder={'Enter one unit per line'}
placeholderTextColor={colors.textSecondary}
multiline
/>

<Text style={styles.inputLabel}>Other course units</Text>
<TextInput
style={[styles.inputField, { minHeight: 75, textAlignVertical: 'top' }]}
value={otherUnitsInput}
onChangeText={setOtherUnitsInput}
placeholder={'Enter one unit per line'}
placeholderTextColor={colors.textSecondary}
multiline
/>

{isEducation && (
<>
<Text style={styles.inputLabel}>Subject combinations</Text>
<TextInput
style={[styles.inputField, { minHeight: 75, textAlignVertical: 'top' }]}
value={subjectCombinationsInput}
onChangeText={setSubjectCombinationsInput}
placeholder={'Enter one subject combination per line'}
placeholderTextColor={colors.textSecondary}
multiline
maxLength={1400}
/>
<Text style={styles.downloadsEmptyText}>
Education programmes only · Maximum 20 combinations · 60 characters each
</Text>
</>
)}

<TouchableOpacity
onPress={handleCancelEdit}
disabled={isSavingProfile}
style={[styles.cancelEditPill, isSavingProfile && { opacity: 0.6 }]}
>
<Text style={styles.cancelEditPillText}>Cancel editing</Text>
</TouchableOpacity>
</View>
)}
</View>


{!isEditing && academicHistory.length > 0 && (
  <View style={{
    marginHorizontal: 16,
    marginBottom: 16,
    padding: 13,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 11,
    backgroundColor: colors.surface,
  }}>
    <Text style={{
      color: colors.textPrimary,
      fontSize: 16,
      fontWeight: '800',
    }}>
      Previous Units
    </Text>
    <Text style={{
      color: colors.textSecondary,
      fontSize: 12,
      marginTop: 3,
      marginBottom: 10,
    }}>
      Archived course units from completed academic periods.
    </Text>

    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
      {[...academicHistory].reverse().map(item => {
        const selected = selectedArchive?.periodKey === item.periodKey;
        const label = item.yearOfStudy
          ? `${item.yearOfStudy}, Semester ${item.semester}`
          : `Academic year ${item.academicYear}, Semester ${item.semester}`;

        return (
          <TouchableOpacity
            key={item.periodKey}
            onPress={() => setSelectedArchiveKey(item.periodKey)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            style={{
              borderWidth: 1,
              borderColor: selected ? colors.primary : colors.border,
              backgroundColor: selected ? colors.surfaceLight : colors.background,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 8,
            }}
          >
            <Text style={{
              color: selected ? colors.primary : colors.textPrimary,
              fontSize: 12,
              fontWeight: selected ? '800' : '600',
            }}>
              {label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>

    {selectedArchive && (
      <View style={{
        marginTop: 13,
        paddingTop: 12,
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}>
        <Text style={{
          color: colors.textSecondary,
          fontSize: 11,
          marginBottom: 10,
        }}>
          Academic year: {selectedArchive.academicYear}
        </Text>

        {(['mainUnits', 'commonUnits', 'otherUnits'] as const).map(category => {
          const units = selectedArchive[category] || [];
          if (units.length === 0) return null;

          const heading = category === 'mainUnits'
            ? 'Main Units'
            : category === 'commonUnits'
              ? 'Common Units'
              : 'Other Units';

          return (
            <View key={category} style={{ marginBottom: 10 }}>
              <Text style={{
                color: colors.textPrimary,
                fontSize: 13,
                fontWeight: '700',
                marginBottom: 5,
              }}>
                {heading}
              </Text>
              {units.map((unit, index) => {
                const detail = selectedArchive.unitDetails?.find(
                  entry => entry.category === category && entry.unit === unit
                );
                const displayName = detail?.fullName || unit;
                const displayCode = detail?.code ? ` · ${detail.code}` : '';

                return (
                  <Text
                    key={`${category}-${unit}-${index}`}
                    style={{
                      color: colors.textSecondary,
                      fontSize: 13,
                      lineHeight: 20,
                    }}
                  >
                    {'• '}{displayName}{displayCode}
                  </Text>
                );
              })}
            </View>
          );
        })}

        {(selectedArchive.mainUnits || []).length === 0 &&
          (selectedArchive.commonUnits || []).length === 0 &&
          (selectedArchive.otherUnits || []).length === 0 && (
            <Text style={styles.downloadsEmptyText}>
              No course units were saved for this period.
            </Text>
          )}
      </View>
    )}
  </View>
)}

<View style={styles.tabsHeaderBar}>
  <TouchableOpacity style={styles.profileTabButton} onPress={() => setActiveProfileTab('downloads')} accessibilityRole="tab" accessibilityState={{ selected: activeProfileTab === 'downloads' }}>
    <Ionicons name="download-outline" size={18} color={activeProfileTab === 'downloads' ? colors.primary : colors.textSecondary} />
    <Text style={[styles.tabTitle, activeProfileTab === 'downloads' && styles.activeTabTitle]}>Downloads</Text>
    <Text style={styles.downloadsTotalCount}>{downloadedResources.length}</Text>
  </TouchableOpacity>
  <TouchableOpacity style={styles.profileTabButton} onPress={() => setActiveProfileTab('preferences')} accessibilityRole="tab" accessibilityState={{ selected: activeProfileTab === 'preferences' }}>
    <Ionicons name="bookmark-outline" size={18} color={activeProfileTab === 'preferences' ? colors.primary : colors.textSecondary} />
    <Text style={[styles.tabTitle, activeProfileTab === 'preferences' && styles.activeTabTitle]}>Preferences</Text>
  </TouchableOpacity>
  {activeProfileTab === 'downloads' ? (
    <TouchableOpacity onPress={loadDownloads} accessibilityRole="button" accessibilityLabel="Refresh downloads" style={styles.downloadRefreshButton}>
      <Ionicons name="refresh" size={19} color={colors.primary} />
    </TouchableOpacity>
  ) : null}
</View>

<View style={[styles.downloadsContent, activeProfileTab !== 'downloads' && { display: 'none' }]}>
{downloadsLoading ? (
<View style={styles.downloadsEmptyState}>
<Ionicons name="sync-outline" size={32} color={colors.textSecondary} />
<Text style={styles.downloadsEmptyText}>Loading your downloads...</Text>
</View>
) : selectedDownloadUnit ? (
<>
<TouchableOpacity
style={styles.downloadsBackButton}
onPress={() => setSelectedDownloadUnit(null)}
>
<Ionicons name="arrow-back" size={19} color={colors.primary} />
<Text style={styles.downloadsBackText}>All folders</Text>
</TouchableOpacity>
<Text style={styles.downloadsUnitHeading}>{selectedDownloadUnit}</Text>
{(downloadsByUnit[selectedDownloadUnit] || []).map(item => (
<TouchableOpacity
key={item.resourceId}
style={styles.downloadFileRow}
onPress={() => openOfflineResource(item)}
accessibilityRole="button"
accessibilityLabel={`Open ${item.title}`}
>
<View style={styles.downloadFileIcon}>
<Ionicons
name={item.type === 'audio' ? 'mic' : item.type === 'video' ? 'videocam' : item.type === 'image' ? 'image' : 'document-text'}
size={23}
color={colors.primary}
/>
</View>
<View style={styles.downloadFileDetails}>
<Text style={styles.downloadFileTitle} numberOfLines={2}>
{item.title}
</Text>
<Text style={styles.downloadFileMeta} numberOfLines={1}>
{item.fileName} · {item.fileSize < 1024 * 1024
? `${Math.max(1, Math.round(item.fileSize / 1024))} KB`
  : `${(item.fileSize / (1024 * 1024)).toFixed(1)} MB`}
</Text>
<Text style={styles.downloadFileDate}>
Saved {new Date(item.downloadedAt).toLocaleDateString()}
</Text>
</View>
<TouchableOpacity
style={styles.removeDownloadButton}
onPress={() => Alert.alert(
  'Resource options',
  item.title,
  [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => confirmRemoveDownload(item) },
  ],
)}
accessibilityRole="button"
accessibilityLabel={`More options for ${item.title}`}
>
<Ionicons name="ellipsis-vertical" size={20} color={colors.textSecondary} />
</TouchableOpacity>
</TouchableOpacity>
))}
{(downloadsByUnit[selectedDownloadUnit] || []).length === 0 && (
<Text style={styles.downloadsEmptyText}>
No saved files in this folder.
</Text>
)}
</>
) : Object.keys(downloadsByUnit).length > 0 ? (
Object.entries(downloadsByUnit).map(([unit, items]) => {
  const shortLabel = unit.length > 22
    ? `${unit.split(/\s+/).slice(0, 2).join(' ')}…`
    : unit;
  return (
    <TouchableOpacity
      key={unit}
      style={[styles.downloadFolderCard, { flexDirection: "row", alignItems: "center" }]}
      onPress={() => setSelectedDownloadUnit(unit)}
      accessibilityRole="button"
      accessibilityLabel={`View saved files in ${unit}`}
    >
      <View style={styles.downloadFolderIcon}>
        <Ionicons name="folder" size={34} color={colors.primary} />
      </View>
      <View style={styles.downloadFolderDetails}>
        <Text style={styles.downloadFolderTitle} numberOfLines={1}>
          {shortLabel}
        </Text>
        <Text style={styles.downloadFolderCount}>
          {items.length} {items.length === 1 ? 'file' : 'files'}
        </Text>
      </View>
    </TouchableOpacity>
  );
})
) : (
<View style={styles.downloadsEmptyState}>
<Ionicons name="cloud-download-outline" size={42} color={colors.textSecondary} />
<Text style={styles.downloadsEmptyTitle}>No downloads yet</Text>
<Text style={styles.downloadsEmptyText}>
Your downloads will appear here
</Text>

</View>
)}
</View>

<View style={[styles.preferencesContent, activeProfileTab !== 'preferences' && { display: 'none' }]}>
  <Text style={styles.preferencesIntro}>Add interests you would like other students to see on your profile.</Text>
  {([
    { key: 'favoriteBooks', title: 'Favourite books', hint: 'Books you enjoy reading' },
    { key: 'academicAssociations', title: 'Academic associations', hint: 'Academic clubs, societies or associations' },
    { key: 'technologyInterests', title: 'Technology interests', hint: 'Technologies and areas you are interested in' },
  ] as const).map(section => (
    <View key={section.key} style={styles.preferenceSection}>
      <Text style={styles.preferenceHeading}>{section.title}</Text>
      <Text style={styles.preferenceHint}>{section.hint}</Text>
      <View style={styles.preferenceInputRow}>
        <TextInput style={styles.preferenceInput} value={preferenceInputs[section.key]} onChangeText={value => setPreferenceInputs(current => ({ ...current, [section.key]: value }))} placeholder={`Add ${section.title.toLowerCase()}...`} placeholderTextColor={colors.textSecondary} maxLength={100} editable={!preferencesBusy} onSubmitEditing={() => void handleAddPreference(section.key)} returnKeyType="done" />
        <TouchableOpacity style={styles.preferenceAddButton} onPress={() => void handleAddPreference(section.key)} disabled={preferencesBusy} accessibilityRole="button" accessibilityLabel={`Add to ${section.title}`}>
          <Ionicons name="add" size={22} color={colors.white} />
        </TouchableOpacity>
      </View>
      <View style={styles.preferenceChips}>
        {preferences[section.key].length ? preferences[section.key].map(item => (
          <View key={item} style={styles.preferenceChip}>
            <Text style={styles.preferenceChipText}>{item}</Text>
            <TouchableOpacity onPress={() => void handleRemovePreference(section.key, item)} disabled={preferencesBusy} accessibilityRole="button" accessibilityLabel={`Remove ${item}`} hitSlop={8}>
              <Ionicons name="close-circle" size={19} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        )) : <Text style={styles.preferenceEmptyText}>Nothing added yet.</Text>}
      </View>
    </View>
  ))}
  <Text style={styles.preferenceFootnote}>Up to 30 entries per category · 100 characters per entry</Text>
</View>
</ScrollView>

<Modal
visible={isOfflineViewerVisible}
animationType="slide"
presentationStyle="fullScreen"
onRequestClose={closeOfflineViewer}
>
<StatusBar hidden={offlineViewerBarsHidden} />
<View
style={styles.offlineDocumentViewerContainer}
onTouchStart={handleOfflineViewerTouchStart}
onTouchEnd={handleOfflineViewerTouchEnd}
>
<View
style={[
styles.offlineDocumentViewerHeader,
{ paddingTop: Math.max(insets.top, 8) },
]}
>
<TouchableOpacity
style={styles.offlineDocumentViewerClose}
onPress={closeOfflineViewer}
accessibilityRole="button"
accessibilityLabel="Close document"
>
<Ionicons name="close" size={25} color={colors.textPrimary} />
</TouchableOpacity>

<View style={styles.offlineDocumentViewerTitleContainer}>
<Text style={styles.offlineDocumentViewerTitle} numberOfLines={1}>
{selectedOfflineResource?.title || 'Offline file'}
</Text>
<Text style={styles.offlineDocumentViewerSubtitle}>
{selectedOfflineResource?.type === 'document'
? (
(selectedOfflineResource.fileName || '').toLowerCase().endsWith('.pdf') ||
selectedOfflineResource.mimeType === 'application/pdf'
? 'PDF'
: (selectedOfflineResource.fileName || '').toLowerCase().endsWith('.docx') ||
selectedOfflineResource.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
? 'DOCX'
: 'TXT'
)
: selectedOfflineResource?.type?.toUpperCase() || 'FILE'}
</Text>
</View>
<View style={styles.offlineDocumentViewerHeaderSpacer} />
</View>

{offlineLoading ? (
<View style={styles.offlineDocumentViewerCenter}>
<ActivityIndicator size="large" color={colors.primary} />
<Text style={styles.offlineDocumentViewerStatus}>Preparing document...</Text>
</View>
) : offlineError ? (
<View style={styles.offlineDocumentViewerCenter}>
<Ionicons name="document-text-outline" size={48} color={colors.textSecondary} />
<Text style={styles.offlineDocumentViewerErrorTitle}>Unable to open document</Text>
<Text style={styles.offlineDocumentViewerError}>{offlineError}</Text>
<TouchableOpacity
style={styles.offlineDocumentViewerRetry}
onPress={closeOfflineViewer}
accessibilityRole="button"
>
<Text style={styles.offlineDocumentViewerRetryText}>Close</Text>
</TouchableOpacity>
</View>
) : selectedOfflineResource?.type === 'audio' ? (
<View style={styles.offlineAudioPlayer}>
  <View style={styles.offlineAudioVisual}>
    <Animated.View
      style={[
        styles.offlineAudioMicCircle,
        { transform: [{ scale: audioPulse }] },
      ]}
    >
      <Ionicons name="mic" size={104} color={colors.primary} />
    </Animated.View>
  </View>

  <View style={styles.offlineAudioControls}>
    <TouchableOpacity
      style={styles.offlineAudioControlButton}
      onPress={() => { void toggleOfflineAudio(); }}
      accessibilityRole="button"
      accessibilityLabel={isAudioPlaying ? 'Pause audio' : 'Play audio'}
    >
      <Ionicons
        name={isAudioPlaying ? 'pause' : 'play'}
        size={25}
        color={colors.white}
      />
    </TouchableOpacity>

    <View style={styles.offlineAudioWaveform}>
      {audioWaveValues.map((value, index) => (
        <Animated.View
          key={`offline-audio-wave-${index}`}
          style={[
            styles.offlineAudioWaveBar,
            {
              height: value.interpolate({
                inputRange: [0, 1],
                outputRange: [5, 38],
              }),
            },
          ]}
        />
      ))}
    </View>

    <TouchableOpacity
      style={styles.offlineAudioMuteButton}
      onPress={() => { void toggleOfflineAudioMute(); }}
      accessibilityRole="button"
      accessibilityLabel={isAudioMuted ? 'Unmute audio' : 'Mute audio'}
    >
      <Ionicons
        name={isAudioMuted ? 'volume-mute' : 'volume-high'}
        size={25}
        color={colors.primary}
      />
    </TouchableOpacity>
  </View>

  <View style={styles.offlineAudioDurationRow}>
    <Text style={styles.offlineAudioDuration}>
      {formatAudioTime(audioPositionMillis)}
    </Text>
    <Text style={styles.offlineAudioDuration}>
      {formatAudioTime(audioDurationMillis)}
    </Text>
  </View>
</View>
) : selectedOfflineResource?.type === 'image' ? (
<Image
source={{ uri: selectedOfflineResource.localUri }}
style={{ width: '100%', flex: 1 }}
resizeMode="contain"
/>
) : selectedOfflineResource?.type === 'video' ? (
<Video
source={{ uri: selectedOfflineResource.localUri }}
style={{ width: '100%', flex: 1 }}
useNativeControls
resizeMode={ResizeMode.CONTAIN}
shouldPlay={false}
isLooping={false}
/>
) : selectedOfflineResource?.type === 'document' &&
(
(selectedOfflineResource.fileName || '').toLowerCase().endsWith('.pdf') ||
selectedOfflineResource.mimeType === 'application/pdf'
) ? (
<View style={styles.offlineDocumentPdfContainer}>
<Pdf
ref={pdfRef}
source={{ uri: selectedOfflineResource.localUri, cache: false }}
style={styles.offlineDocumentPdf}
trustAllCerts={false}
fitPolicy={0}
minScale={1}
maxScale={4}
enableDoubleTapZoom
enableAntialiasing
onLoadComplete={(numberOfPages: number) => {
setPdfPageCount(numberOfPages);
setPdfPage(1);
setOfflineLoading(false);
if (numberOfPages <= 0) {
setOfflineError('This PDF contains no readable pages.');
}
}}
onPageChanged={(page: number, numberOfPages: number) => {
setPdfPage(page);
setPdfPageCount(numberOfPages);
}}
onError={(error: any) => {
console.error('[ProfileOfflineViewer] PDF error:', error);
setOfflineLoading(false);
setOfflineError('This PDF could not be read. It may be damaged or unavailable.');
}}
/>
{pdfPageCount > 0 && (
<View
pointerEvents="none"
style={[
styles.offlineDocumentPageCounter,
{ bottom: Math.max(insets.bottom, 12) },
]}
>
<Text style={styles.offlineDocumentPageCounterText}>
Page {pdfPage} of {pdfPageCount}
</Text>
</View>
)}
</View>
) : selectedOfflineResource?.type === 'document' &&
(
(selectedOfflineResource.fileName || '').toLowerCase().endsWith('.docx') ||
selectedOfflineResource.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
) ? (
<ScrollView
style={styles.offlineDocumentContent}
contentContainerStyle={styles.offlineDocumentContentInner}
>
{offlineParagraphs.map((paragraph, index) => (
<Text
key={`docx-paragraph-${index}`}
selectable
style={
paragraph.heading
? styles.offlineDocumentHeading
: styles.offlineDocumentParagraph
}
>
{paragraph.text}
</Text>
))}
</ScrollView>
) : selectedOfflineResource?.type === 'document' ? (
<ScrollView
style={styles.offlineDocumentContent}
contentContainerStyle={styles.offlineDocumentContentInner}
>
<Text selectable style={styles.offlineDocumentPlainText}>
{offlineText}
</Text>
</ScrollView>
) : null}
</View>
</Modal>

<Modal
visible={isQuoteModalVisible}
transparent
animationType="fade"
onRequestClose={() => setIsQuoteModalVisible(false)}
>
<View style={styles.modalOverlay}>
<View style={styles.modalContent}>
<Text style={styles.modalTitle}>Profile quote</Text>
<Text style={styles.downloadsEmptyText}>
Your quote is saved to your account and appears on your profile.
</Text>
<TextInput
style={styles.modalTextInput}
value={tempQuote}
onChangeText={setTempQuote}
multiline
numberOfLines={3}
placeholder="Enter your quote..."
placeholderTextColor={colors.textSecondary}
maxLength={180}
/>
<View style={styles.modalActionsRow}>
{quote ? <TouchableOpacity style={[styles.modalButton, styles.cancelModalButton]} onPress={() => void handleRemoveQuote()}><Text style={styles.cancelModalButtonText}>Remove</Text></TouchableOpacity> : null}
<TouchableOpacity style={[styles.modalButton, styles.cancelModalButton]} onPress={() => setIsQuoteModalVisible(false)}>
<Text style={styles.cancelModalButtonText}>Cancel</Text>
</TouchableOpacity>
<TouchableOpacity style={[styles.modalButton, styles.saveModalButton]} onPress={() => void handleSaveQuote()}>
<Text style={styles.saveModalButtonText}>Save quote</Text>
</TouchableOpacity>
</View>
</View>
</View>
</Modal>

{toastMessage && (
<View style={styles.toastContainer} accessibilityLiveRegion="polite">
<Text style={styles.toastText}>{toastMessage}</Text>
</View>
)}
</View>
);
}

const styles = StyleSheet.create({
  mainContainer: { flex: 1, backgroundColor: colors.background },
  container: { flex: 1 },
  contentContainer: { paddingBottom: 110 },
  bannerContainer: { width: '100%', height: 225, backgroundColor: colors.surfaceLight },
  bannerImage: { width: '100%', height: '100%', position: 'absolute' },
  coverEditButton: { position: 'absolute', right: 14, bottom: 12, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(0,0,0,0.58)', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  coverRemoveButton: { position: 'absolute', right: 14, top: 12, backgroundColor: 'rgba(0,0,0,0.58)', padding: 8, borderRadius: 18 },
  imageActionText: { color: colors.white, fontSize: 12, fontWeight: '700' },
  imageActionsRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 2, marginBottom: 8 },
  imageActionButton: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 5, paddingHorizontal: 7 },
  imageActionButtonText: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  profileHeaderContainer: { paddingHorizontal: 16, marginBottom: 16 },
  avatarRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: -80, marginBottom: 8 },
  avatarContainer: { shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 4, elevation: 3 },
  avatarImage: { width: 176, height: 176, borderRadius: 88, borderWidth: 3, borderColor: colors.surface, backgroundColor: colors.primary },
  editProfileButton: { backgroundColor: colors.primary, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 9, alignItems: 'center', justifyContent: 'center', marginBottom: 3 },
  editProfileButtonText: { color: colors.white, fontSize: 14, fontWeight: '700' },
  userDetails: { marginTop: 4 },
  displayName: { color: colors.textPrimary, fontSize: 20, fontWeight: '700' },
  institution: { color: colors.textSecondary, fontSize: 14, fontWeight: '600', marginTop: 2 },
  courseLevel: { color: colors.textSecondary, fontSize: 13, marginTop: 2 },
  quoteBox: { marginTop: 8, backgroundColor: 'rgba(0, 128, 96, 0.08)', paddingHorizontal: 12, paddingVertical: 10, borderRadius: 8, borderLeftWidth: 3, borderLeftColor: colors.primary },
  quoteText: { fontSize: 13, fontStyle: 'italic', color: colors.primary, fontWeight: '600' },
  editFormContainer: { marginTop: 12 },
  inputLabel: { fontSize: 12, fontWeight: '700', color: colors.textSecondary, marginBottom: 4 },
  inputField: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: colors.textPrimary, marginBottom: 10 },
  sliderWrapper: { marginBottom: 16 },
  sliderContent: { paddingHorizontal: 16 },
  sliderImageCard: { width: 120, height: 90, borderRadius: 10, marginRight: 10, backgroundColor: colors.surfaceLight },
  tabsHeaderBar: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingVertical: 13, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, marginBottom: 12 },
  tabButton: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 3 },
  tabTitle: { fontSize: 15, fontWeight: '600', color: colors.textSecondary },
  activeTabTitle: { color: colors.primary, fontWeight: '800' },
  fullWidthTabArea: { width: '100%' },
  postCard: { width: '100%', backgroundColor: colors.surface, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border, marginBottom: 14 },
  postCardHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingTop: 13, paddingBottom: 9 },
  postAvatar: { width: 42, height: 42, borderRadius: 21, marginRight: 10, backgroundColor: colors.surfaceLight },
  postHeaderTexts: { flex: 1, minWidth: 0 },
  postAuthorName: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
  postTimeText: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  postText: { fontSize: 15, lineHeight: 22, color: colors.textPrimary, paddingHorizontal: 14, paddingBottom: 12 },
  postMedia: { width: '100%', height: Math.min(WINDOW_WIDTH * 0.85, 420), backgroundColor: colors.surfaceLight },
  postActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingVertical: 13, paddingHorizontal: 5, borderTopWidth: 1, borderTopColor: colors.border, marginTop: 2 },
  postAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7, paddingVertical: 5, minWidth: 85, gap: 6 },
  postActionText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
  floatingAddButton: { position: 'absolute', bottom: Platform.OS === 'android' ? 70 : 55, right: 20, width: 58, height: 58, borderRadius: 29, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', elevation: 6, shadowColor: '#000', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.25, shadowRadius: 5 },
  mediaGridContainer: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12 },
  downloadsTabHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  downloadsTabTitle: { color: colors.textPrimary, fontSize: 16, fontWeight: '800' },
  downloadsTotalCount: { color: colors.textSecondary, fontSize: 12, fontWeight: '700' },
  downloadRefreshButton: { padding: 6 },
  downloadsContent: { paddingHorizontal: 14, paddingBottom: 24 },
  profileTabButton: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 8, paddingVertical: 5 },
  preferencesContent: { paddingHorizontal: 14, paddingBottom: 24 },
  preferencesIntro: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginBottom: 12 },
  preferenceSection: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 11, padding: 13, marginBottom: 12 },
  preferenceHeading: { color: colors.textPrimary, fontSize: 15, fontWeight: '800' },
  preferenceHint: { color: colors.textSecondary, fontSize: 12, marginTop: 3, marginBottom: 10 },
  preferenceInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  preferenceInput: { flex: 1, minWidth: 0, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 11, paddingVertical: 9, color: colors.textPrimary, fontSize: 13 },
  preferenceAddButton: { width: 40, height: 40, borderRadius: 8, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  preferenceChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 },
  preferenceChip: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: colors.background, borderRadius: 18, paddingHorizontal: 10, paddingVertical: 7, maxWidth: '100%' },
  preferenceChipText: { color: colors.textPrimary, fontSize: 12, flexShrink: 1 },
  preferenceEmptyText: { color: colors.textSecondary, fontSize: 12, fontStyle: 'italic' },
  preferenceFootnote: { color: colors.textSecondary, fontSize: 11, textAlign: 'center', marginTop: 2 },

  downloadFolderCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 13, marginBottom: 10 },
  downloadFolderIcon: { width: 52, height: 52, borderRadius: 10, backgroundColor: `${colors.primary}14`, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  downloadFolderDetails: { flex: 1 },
  downloadFolderTitle: { color: colors.textPrimary, fontSize: 15, fontWeight: '700' },
  downloadFolderCount: { color: colors.textSecondary, fontSize: 12, marginTop: 4 },
  downloadsEmptyState: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 35 },
  downloadsEmptyTitle: { color: colors.textPrimary, fontSize: 16, fontWeight: '800', marginTop: 12 },
  downloadsEmptyText: { color: colors.textSecondary, fontSize: 13, textAlign: 'center', lineHeight: 19, marginTop: 8 },
  countryText: { color: colors.textSecondary, fontSize: 13, textAlign: 'left', alignSelf: 'flex-start', lineHeight: 19, marginTop: 8 },
  browseLibraryButton: { backgroundColor: colors.primary, borderRadius: 9, paddingHorizontal: 18, paddingVertical: 11, marginTop: 16 },
  browseLibraryButtonText: { color: colors.white, fontWeight: '700', fontSize: 13 },
  cancelEditPill: { alignSelf: 'center', backgroundColor: colors.primary, borderRadius: 999, paddingHorizontal: 32, paddingVertical: 12, marginTop: 14 },
  cancelEditPillText: { color: colors.white, fontSize: 15, fontWeight: '700' },
  downloadsBackButton: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, gap: 7 },
  downloadsBackText: { color: colors.primary, fontSize: 14, fontWeight: '700' },
  downloadsUnitHeading: { color: colors.textPrimary, fontSize: 17, fontWeight: '800', marginBottom: 10 },
  downloadFileRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 10, marginBottom: 9 },
  downloadFileIcon: { width: 42, height: 42, borderRadius: 9, backgroundColor: `${colors.primary}14`, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  downloadFileDetails: { flex: 1, minWidth: 0 },
  downloadFileTitle: { color: colors.textPrimary, fontSize: 13, fontWeight: '700' },
  downloadFileMeta: { color: colors.textSecondary, fontSize: 11, marginTop: 3 },
  downloadFileDate: { color: colors.textSecondary, fontSize: 10, marginTop: 3 },
  removeDownloadButton: { padding: 9 },
  gridMediaItem: { width: (WINDOW_WIDTH - 36) / 3, height: (WINDOW_WIDTH - 36) / 3, margin: 2, borderRadius: 8, backgroundColor: colors.surfaceLight },
  eventsTabContainer: { paddingHorizontal: 16 },
  sectionHeaderTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginBottom: 8 },
  eventListItem: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 10, padding: 8, marginBottom: 8, alignItems: 'center', borderWidth: 1, borderColor: colors.border },
  eventThumb: { width: 60, height: 60, borderRadius: 6, backgroundColor: colors.surfaceLight, marginRight: 12 },
  eventDetailsBox: { flex: 1 },
  eventTitleText: { fontSize: 14, fontWeight: '700', color: colors.textPrimary },
  eventSubText: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  searchTabContainer: { paddingHorizontal: 16 },
  searchInputBar: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: colors.textPrimary, marginBottom: 12 },
  searchPlaceholderText: { fontSize: 13, color: colors.textSecondary, fontStyle: 'italic', textAlign: 'center', marginTop: 20 },
  offlineDocumentViewerContainer: {
    flex: 1,
    backgroundColor: colors.background,
  },
  offlineDocumentViewerHeader: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.surfaceLight,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  offlineDocumentViewerClose: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 21,
  },
  offlineDocumentViewerTitleContainer: {
    flex: 1,
    minWidth: 0,
    marginLeft: 8,
  },
  offlineDocumentViewerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  offlineDocumentViewerSubtitle: {
    marginTop: 2,
    fontSize: 10,
    color: colors.textSecondary,
    letterSpacing: 0.7,
  },
  offlineDocumentViewerHeaderSpacer: {
    width: 12,
  },
  offlineDocumentViewerCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  offlineDocumentViewerStatus: {
    marginTop: 14,
    fontSize: 15,
    color: colors.textPrimary,
  },
  offlineDocumentViewerErrorTitle: {
    marginTop: 16,
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
  },
  offlineDocumentViewerError: {
    marginTop: 10,
    fontSize: 14,
    lineHeight: 21,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  offlineAudioPlayer: {
    flex: 1,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 56,
    justifyContent: 'space-between',
  },
  offlineAudioVisual: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineAudioMicCircle: {
    width: 190,
    height: 190,
    borderRadius: 95,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  offlineAudioControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 58,
  },
  offlineAudioControlButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  offlineAudioWaveform: {
    flex: 1,
    height: 48,
    marginHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  offlineAudioWaveBar: {
    width: 3,
    marginHorizontal: 1,
    borderRadius: 3,
    backgroundColor: colors.primary,
  },
  offlineAudioMuteButton: {
    width: 42,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineAudioDurationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
    marginHorizontal: 64,
  },
  offlineAudioDuration: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  offlineDocumentViewerRetry: {
    marginTop: 20,
    paddingHorizontal: 26,
    paddingVertical: 11,
    borderRadius: 9,
    backgroundColor: colors.primary,
  },
  offlineDocumentViewerRetryText: {
    color: colors.white,
    fontWeight: '700',
  },
  offlineDocumentPdfContainer: {
    flex: 1,
    backgroundColor: colors.background,
  },
  offlineDocumentPageCounter: {
    position: 'absolute',
    alignSelf: 'center',
  },
  offlineDocumentPageCounterText: {
    color: colors.primary,
    fontSize: 16,
    fontWeight: '700',
  },
  offlineDocumentPdf: {
    flex: 1,
    width: '100%',
    backgroundColor: colors.background,
  },
  offlineDocumentContent: {
    flex: 1,
  },
  offlineDocumentContentInner: {
    paddingHorizontal: 20,
    paddingVertical: 22,
  },
  offlineDocumentHeading: {
    marginTop: 12,
    marginBottom: 9,
    fontSize: 19,
    lineHeight: 27,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  offlineDocumentParagraph: {
    marginBottom: 12,
    fontSize: 15,
    lineHeight: 24,
    color: colors.textPrimary,
  },
  offlineDocumentPlainText: {
    fontSize: 15,
    lineHeight: 24,
    color: colors.textPrimary,
  },
  viewerRoot: { flex: 1, backgroundColor: colors.background },
  viewerHeader: { height: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, backgroundColor: colors.surface },
  headerIconButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  viewerTitle: { color: colors.textPrimary, fontSize: 18, fontWeight: '700' },
  viewerScroll: { flex: 1 },
  viewerScrollContent: { paddingBottom: 32 },
  viewerAuthorRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  viewerAvatar: { width: 46, height: 46, borderRadius: 23, marginRight: 11, backgroundColor: colors.surfaceLight },
  viewerAuthorName: { color: colors.textPrimary, fontSize: 16, fontWeight: '800' },
  viewerPostText: { color: colors.textPrimary, fontSize: 16, lineHeight: 24, paddingHorizontal: 16, paddingBottom: 15 },
  viewerMedia: { width: '100%', height: Math.min(WINDOW_HEIGHT * 0.58, 620), backgroundColor: '#101510' },
  emptyPostText: { color: colors.textSecondary, fontSize: 14, paddingHorizontal: 16, paddingVertical: 22 },
  viewerActionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingVertical: 14, borderBottomWidth: 1, borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  viewerAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 4 },
  commentsSectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 20, paddingBottom: 12 },
  commentsSectionTitle: { color: colors.textPrimary, fontSize: 18, fontWeight: '800' },
  viewAllComments: { color: colors.primary, fontSize: 13, fontWeight: '700' },
  commentRow: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 14, marginBottom: 14 },
  commentAvatar: { width: 36, height: 36, borderRadius: 18, marginRight: 9, backgroundColor: colors.surfaceLight },
  commentBody: { flex: 1, alignItems: 'flex-start' },
  commentBubble: { maxWidth: '100%', backgroundColor: colors.surface, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 9, borderWidth: 1, borderColor: colors.border },
  commentAuthor: { color: colors.textPrimary, fontSize: 13, fontWeight: '800', marginBottom: 3 },
  commentText: { color: colors.textPrimary, fontSize: 14, lineHeight: 20 },
  commentAttachment: { width: Math.min(WINDOW_WIDTH * 0.56, 240), height: 150, borderRadius: 10, marginTop: 7, backgroundColor: colors.surfaceLight },
  commentTimestamp: { color: colors.textSecondary, fontSize: 10, marginTop: 4, marginLeft: 8 },
  emptyComments: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, paddingVertical: 30 },
  emptyCommentsTitle: { color: colors.textPrimary, fontSize: 15, fontWeight: '800', marginTop: 8, textAlign: 'center' },
  emptyCommentsText: { color: colors.textSecondary, fontSize: 12, textAlign: 'center', marginTop: 4, lineHeight: 18 },
  viewerCommentButton: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 14, marginTop: 12, padding: 10, borderRadius: 24, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  smallCurrentAvatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.surfaceLight },
  viewerCommentPlaceholder: { flex: 1, color: colors.textSecondary, fontSize: 14 },
  commentsOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.42)', justifyContent: 'flex-end' },
  overlayDismissArea: { flex: 1 },
  commentsKeyboardFrame: { width: '100%', maxHeight: '82%', flexShrink: 1 },
  commentsKeyboardFrameOpen: { maxHeight: '100%' },
  commentsSheet: { height: Math.min(WINDOW_HEIGHT * 0.76, 760), minHeight: WINDOW_HEIGHT * 0.5, backgroundColor: colors.background, borderTopLeftRadius: 22, borderTopRightRadius: 22, overflow: 'hidden' },
  sheetHandle: { alignSelf: 'center', width: 42, height: 4, borderRadius: 2, backgroundColor: colors.border, marginTop: 9, marginBottom: 6 },
  commentsSheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  commentsSheetTitle: { color: colors.textPrimary, fontSize: 17, fontWeight: '800' },
  commentsCount: { color: colors.textSecondary, fontSize: 13, marginLeft: 7 },
  closeSheetButton: { position: 'absolute', right: 12, top: 7, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  commentsList: { flex: 1, minHeight: 0 },
  commentsListContent: { paddingTop: 14, paddingBottom: 16, flexGrow: 1 },
  attachmentPreviewRow: { paddingHorizontal: 14, paddingTop: 8, paddingBottom: 2, flexDirection: 'row', alignItems: 'flex-start' },
  attachmentPreview: { width: 68, height: 68, borderRadius: 9, backgroundColor: colors.surfaceLight },
  removeAttachmentButton: { marginLeft: -12, marginTop: -7, backgroundColor: colors.background, borderRadius: 12 },
  commentComposer: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface, gap: 8 },
  pickImageButton: { width: 40, height: 42, alignItems: 'center', justifyContent: 'center' },
  commentInput: { flex: 1, maxHeight: 112, minHeight: 42, paddingHorizontal: 14, paddingTop: Platform.OS === 'ios' ? 11 : 9, paddingBottom: 9, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, color: colors.textPrimary, fontSize: 14, lineHeight: 19 },
  sendCommentButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  sendCommentButtonDisabled: { opacity: 0.42 },
  optionsOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.42)', justifyContent: 'flex-end' },
  optionsDismissArea: { flex: 1 },
  optionsSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingBottom: Platform.OS === 'android' ? 50 : 34 },
  optionsTitle: { fontSize: 16, fontWeight: '800', color: colors.textPrimary, textAlign: 'center', paddingVertical: 10 },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 15, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  optionText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  deleteOptionText: { fontSize: 15, fontWeight: '700', color: '#D32F2F' },
  optionsCancelButton: { alignItems: 'center', paddingVertical: 13, marginTop: 4, borderRadius: 10, backgroundColor: colors.background },
  optionsCancelText: { fontSize: 14, fontWeight: '700', color: colors.textSecondary },
  editModalRoot: { flex: 1, backgroundColor: colors.background },
  editModalHeader: { height: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, backgroundColor: colors.surface },
  editModalTitle: { color: colors.textPrimary, fontSize: 18, fontWeight: '800' },
  editModalScroll: { flex: 1 },
  editModalContent: { padding: 16, paddingBottom: 28 },
  editPostInput: { minHeight: 160, maxHeight: 320, textAlignVertical: 'top', color: colors.textPrimary, fontSize: 16, lineHeight: 23, padding: 13, backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
  editMediaWrap: { marginTop: 14, position: 'relative' },
  editMediaPreview: { width: '100%', height: 240, borderRadius: 12, backgroundColor: colors.surfaceLight },
  removeEditMediaButton: { position: 'absolute', top: 7, right: 7, backgroundColor: colors.surface, borderRadius: 15 },
  addEditMediaButton: { flexDirection: 'row', alignItems: 'center', gap: 9, alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 12, marginTop: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.surface },
  addEditMediaText: { color: colors.primary, fontSize: 14, fontWeight: '700' },
  editModalActions: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  discardButton: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12, borderRadius: 30, backgroundColor: colors.surfaceLight },
  discardButtonText: { color: colors.textSecondary, fontSize: 14, fontWeight: '800' },
  saveEditButton: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18, paddingVertical: 12, borderRadius: 30, backgroundColor: colors.primary },
  saveEditButtonText: { color: colors.white, fontSize: 14, fontWeight: '800' },
  disabledButton: { opacity: 0.5 },
  challengeAuthorRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 12 },
  challengeAuthorName: { color: colors.textPrimary, fontSize: 14, fontWeight: '700' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  modalContent: { width: '100%', backgroundColor: colors.surface, borderRadius: 12, padding: 20, elevation: 5 },
  modalTitle: { fontSize: 16, fontWeight: '800', color: colors.textPrimary, marginBottom: 12 },
  modalTextInput: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 12, fontSize: 14, color: colors.textPrimary, textAlignVertical: 'top', minHeight: 80, marginBottom: 16 },
  modalActionsRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  modalButton: { paddingVertical: 9, paddingHorizontal: 16, borderRadius: 8, marginLeft: 8 },
  cancelModalButton: { backgroundColor: colors.surfaceLight },
  cancelModalButtonText: { color: colors.textSecondary, fontWeight: '700' },
  saveModalButton: { backgroundColor: colors.primary },
  saveModalButtonText: { color: colors.white, fontWeight: '700' },
  toastContainer: { position: 'absolute', bottom: 12, left: 20, right: 20, backgroundColor: 'rgba(30,30,30,0.92)', borderRadius: 8, paddingVertical: 10, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', elevation: 6 },
  toastText: { color: colors.white, fontSize: 13, fontWeight: '600' },
});

const profileImageSheetStyles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  card: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 10,
    paddingHorizontal: 20,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: 10,
  },
  title: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  rowText: { fontSize: 16, color: colors.textPrimary, marginLeft: 14 },
  viewer: { flex: 1, backgroundColor: '#000000', justifyContent: 'center', alignItems: 'center' },
  viewerClose: {
    position: 'absolute',
    right: 16,
    zIndex: 2,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
