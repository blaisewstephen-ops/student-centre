import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import {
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
import { Video, ResizeMode } from 'expo-av';
import Pdf from 'react-native-pdf';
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
const { user } = useAuth();
const navigation = useNavigation<any>();
const authUser = user as any;
const currentName = authUser?.displayName || authUser?.name || 'Student';
const currentAvatar =
authUser?.photoURL || authUser?.avatarUrl || authUser?.avatar || null;

const [profile, setProfile] = useState<AcademicProfile | null>(null);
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
const [quote, setQuote] = useState('');
const [tempQuote, setTempQuote] = useState('');
const [isQuoteModalVisible, setIsQuoteModalVisible] = useState(false);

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
const pdfRef = useRef<Pdf | null>(null);

const isEducation = /\beducation(al)?\b/i.test(program);

const showToast = useCallback((message: string) => {
setToastMessage(message);
}, []);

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

try {
const result = await fetchAcademicProfile();
setProfile(result);
applyProfileToDraft(result);
} catch (error) {
if (getErrorStatus(error) === 404) {
setProfile(null);
applyProfileToDraft(null);
} else {
setProfileError(
'Your academic profile could not be loaded. Check your connection and try again.',
);
}
} finally {
setIsProfileLoading(false);
}
}, [applyProfileToDraft]);

const loadDownloads = useCallback(async () => {
if (!user?.id) {
setDownloadedResources([]);
setDownloadsLoading(false);
return;
}

setDownloadsLoading(true);
try {
const items = await getDownloadedResources(user.id);
setDownloadedResources(items);
} catch {
Alert.alert(
'Downloads unavailable',
'Your saved files could not be loaded.',
);
} finally {
setDownloadsLoading(false);
}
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

const openOfflineResource = useCallback((item: DownloadedResource) => {
if (item.type === 'document') {
const extension = item.fileName.split('.').pop()?.toLowerCase();
const isPdf = extension === 'pdf' || item.mimeType === 'application/pdf';

if (!isPdf) {
Alert.alert(
'Document viewer',
'The offline reader for Word, PowerPoint, Excel and other document formats has not been added yet.',
);
return;
}
}

setPdfPage(1);
setPdfPageCount(0);
setSelectedOfflineResource(item);
setIsOfflineViewerVisible(true);
}, []);

const closeOfflineViewer = useCallback(() => {
setIsOfflineViewerVisible(false);
setSelectedOfflineResource(null);
setPdfPage(1);
setPdfPageCount(0);
}, []);

const openDownloadedUnit = useCallback((unit: string) => {
navigation.navigate('MainTabs', {
screen: 'MainTabs',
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
await loadDownloads();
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

const payload: AcademicProfileCompletionInput = {
country: cleanCountry,
institution: cleanInstitution,
levelOfStudy: cleanLevel,
yearOfStudy: cleanYear,
program: cleanProgram,
mainUnits,
commonUnits,
otherUnits,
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

const handleSaveQuote = useCallback(() => {
setQuote(tempQuote.trim());
setIsQuoteModalVisible(false);
showToast('Quote updated for this session only');
}, [showToast, tempQuote]);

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
<View style={styles.bannerContainer} />

<View style={styles.profileHeaderContainer}>
<View style={styles.avatarRow}>
<View style={styles.avatarContainer}>
{currentAvatar ? (
<Image
source={{ uri: currentAvatar }}
style={styles.avatarImage}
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
</View>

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
<Text style={styles.courseLevel}>
{profile.program} · {profile.levelOfStudy} · Year {profile.yearOfStudy}
</Text>
{!!profile.country && (
<Text style={styles.downloadsEmptyText}>{profile.country}</Text>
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
accessibilityLabel={quote ? 'Edit session-only quote' : 'Add a session-only quote'}
>
<Text style={styles.quoteText}>
{quote ? `"${quote}"` : 'Add a quote (session only)'}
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

<Text style={[styles.downloadsEmptyText, { marginTop: 10 }]}>
Academic details are saved to your authenticated account. Your name and profile photo are managed by your sign-in account.
</Text>

<TouchableOpacity
onPress={handleCancelEdit}
disabled={isSavingProfile}
style={{ paddingVertical: 12, alignItems: 'center' }}
>
<Text style={{ color: colors.textSecondary }}>Cancel editing</Text>
</TouchableOpacity>
</View>
)}
</View>

<View style={styles.tabsHeaderBar}>
<View style={styles.downloadsTabHeading}>
<Ionicons name="download" size={19} color={colors.primary} />
<Text style={styles.downloadsTabTitle}>Downloads</Text>
<Text style={styles.downloadsTotalCount}>
{downloadedResources.length}
</Text>
</View>
<TouchableOpacity
onPress={loadDownloads}
accessibilityRole="button"
accessibilityLabel="Refresh downloads"
style={styles.downloadRefreshButton}
>
<Ionicons name="refresh" size={19} color={colors.primary} />
</TouchableOpacity>
</View>

<View style={styles.downloadsContent}>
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
<View key={item.resourceId} style={styles.downloadFileRow}>
<View style={styles.downloadFileIcon}>
<Ionicons
name={item.type === 'video' ? 'videocam' : item.type === 'image' ? 'image' : 'document-text'}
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
<TouchableOpacity style={styles.removeDownloadButton} onPress={() => openOfflineResource(item)} accessibilityRole="button" accessibilityLabel={`Open ${item.title}`}>
  <Ionicons name="open-outline" size={20} color={colors.primary} />
</TouchableOpacity>
<TouchableOpacity style={styles.removeDownloadButton} onPress={() => confirmRemoveDownload(item)} accessibilityRole="button" accessibilityLabel={`Remove ${item.title} from downloads`}>
  <Ionicons name="trash-outline" size={19} color={colors.textSecondary} />
</TouchableOpacity>
</View>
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
    <View key={unit} style={styles.downloadFolderCard}>
      <TouchableOpacity
        style={{ flex: 1, flexDirection: "row", alignItems: "center" }}
        onPress={() => openDownloadedUnit(unit)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${unit} in Library`}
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
        <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
      </TouchableOpacity>
      <TouchableOpacity
        onPress={() => setSelectedDownloadUnit(unit)}
        accessibilityRole="button"
        accessibilityLabel={`View saved files in ${unit}`}
        style={{ paddingHorizontal: 10, paddingVertical: 9 }}
      >
        <Ionicons name="folder-open-outline" size={21} color={colors.primary} />
      </TouchableOpacity>
    </View>
  );
})
) : (
<View style={styles.downloadsEmptyState}>
<Ionicons name="cloud-download-outline" size={42} color={colors.textSecondary} />
<Text style={styles.downloadsEmptyTitle}>No downloads yet</Text>
<Text style={styles.downloadsEmptyText}>
Files you save from Library will appear here, organized by course unit.
</Text>
<TouchableOpacity
style={styles.browseLibraryButton}
onPress={() => navigation.navigate('MainTabs', {
screen: 'MainTabs',
params: { screen: 'LibraryTab' },
})}
>
<Text style={styles.browseLibraryButtonText}>Go to Library</Text>
</TouchableOpacity>
</View>
)}
</View>
</ScrollView>

<Modal
visible={isOfflineViewerVisible}
animationType="slide"
presentationStyle="fullScreen"
onRequestClose={closeOfflineViewer}
>
<View style={styles.viewerRoot}>
<StatusBar barStyle="light-content" backgroundColor="#000000" />
<View
style={[
styles.viewerHeader,
{ backgroundColor: '#111111', borderBottomColor: '#333333' },
 ]}
>
<TouchableOpacity
onPress={closeOfflineViewer}
style={styles.headerIconButton}
accessibilityRole="button"
accessibilityLabel="Close offline viewer"
>
<Ionicons name="arrow-back" size={25} color="#FFFFFF" />
</TouchableOpacity>
<Text
style={[styles.viewerTitle, { color: '#FFFFFF', flex: 1 }]}
numberOfLines={1}
>
{selectedOfflineResource?.title || 'Offline file'}
</Text>
<View style={styles.headerIconButton} />
</View>

<View style={{ flex: 1, backgroundColor: '#000000', justifyContent: 'center' }}>
{selectedOfflineResource?.type === 'image' ? (
<Image
source={{ uri: selectedOfflineResource.localUri }}
style={{ width: '100%', height: '100%' }}
resizeMode="contain"
/>
) : selectedOfflineResource?.type === 'video' ? (
<Video
source={{ uri: selectedOfflineResource.localUri }}
style={{ width: '100%', height: '100%' }}
useNativeControls
resizeMode={ResizeMode.CONTAIN}
shouldPlay={false}
isLooping={false}
/>
) : selectedOfflineResource?.type === 'document' ? (
<Pdf
ref={pdfRef}
source={{
uri: selectedOfflineResource.localUri,
cache: false,
}}
style={{ flex: 1, width: '100%' }}
trustAllCerts={false}
fitPolicy={0}
minScale={1}
maxScale={4}
enableDoubleTapZoom
enableAntialiasing
onLoadComplete={numberOfPages => {
setPdfPageCount(numberOfPages);
setPdfPage(1);
}}
onPageChanged={(page, numberOfPages) => {
setPdfPage(page);
setPdfPageCount(numberOfPages);
}}
onError={() => {
Alert.alert(
'Unable to open PDF',
'This file could not be read. Please check that the download is complete.',
);
}}
/>
) : null}
</View>

<View
style={{
backgroundColor: '#111111',
paddingVertical: 10,
paddingHorizontal: 16,
flexDirection: 'row',
alignItems: 'center',
justifyContent: 'space-between',
}}
>
{selectedOfflineResource?.type === 'document' &&
(selectedOfflineResource.mimeType === 'application/pdf' ||
selectedOfflineResource.fileName.toLowerCase().endsWith('.pdf')) ? (
<>
<TouchableOpacity
onPress={() => pdfRef.current?.setPage(Math.max(1, pdfPage - 1))}
disabled={pdfPage <= 1}
accessibilityRole="button"
accessibilityLabel="Previous PDF page"
style={{ padding: 8, opacity: pdfPage <= 1 ? 0.35 : 1 }}
>
<Ionicons name="chevron-back" size={25} color="#FFFFFF" />
</TouchableOpacity>
<Text style={{ color: '#FFFFFF', fontSize: 13 }}>
Page {pdfPage} of {pdfPageCount || '…'}
</Text>
<TouchableOpacity
onPress={() => pdfRef.current?.setPage(Math.min(pdfPageCount, pdfPage + 1))}
disabled={!pdfPageCount || pdfPage >= pdfPageCount}
accessibilityRole="button"
accessibilityLabel="Next PDF page"
style={{
padding: 8,
opacity: !pdfPageCount || pdfPage >= pdfPageCount ? 0.35 : 1,
}}
>
<Ionicons name="chevron-forward" size={25} color="#FFFFFF" />
</TouchableOpacity>
</>
) : (
<Text style={{ color: '#FFFFFF', textAlign: 'center', fontSize: 12, flex: 1 }}>
Available offline · {selectedOfflineResource?.courseUnit || ''}
</Text>
)}
</View>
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
<Text style={styles.modalTitle}>Session-only quote</Text>
<Text style={styles.downloadsEmptyText}>
This quote is kept temporarily on this device screen. It is not saved to your account.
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
<TouchableOpacity
style={[styles.modalButton, styles.cancelModalButton]}
onPress={() => setIsQuoteModalVisible(false)}
>
<Text style={styles.cancelModalButtonText}>Cancel</Text>
</TouchableOpacity>
<TouchableOpacity
style={[styles.modalButton, styles.saveModalButton]}
onPress={handleSaveQuote}
>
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
  bannerContainer: { width: '100%', height: 180, backgroundColor: colors.surfaceLight },
  bannerImage: { width: '100%', height: '100%' },
  profileHeaderContainer: { paddingHorizontal: 16, marginBottom: 16 },
  avatarRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: -40, marginBottom: 8 },
  avatarContainer: { shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 4, elevation: 3 },
  avatarImage: { width: 88, height: 88, borderRadius: 44, borderWidth: 3, borderColor: colors.surface, backgroundColor: colors.primary },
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
  downloadFolderCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 13, marginBottom: 10 },
  downloadFolderIcon: { width: 52, height: 52, borderRadius: 10, backgroundColor: `${colors.primary}14`, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  downloadFolderDetails: { flex: 1 },
  downloadFolderTitle: { color: colors.textPrimary, fontSize: 15, fontWeight: '700' },
  downloadFolderCount: { color: colors.textSecondary, fontSize: 12, marginTop: 4 },
  downloadsEmptyState: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 35 },
  downloadsEmptyTitle: { color: colors.textPrimary, fontSize: 16, fontWeight: '800', marginTop: 12 },
  downloadsEmptyText: { color: colors.textSecondary, fontSize: 13, textAlign: 'center', lineHeight: 19, marginTop: 8 },
  browseLibraryButton: { backgroundColor: colors.primary, borderRadius: 9, paddingHorizontal: 18, paddingVertical: 11, marginTop: 16 },
  browseLibraryButtonText: { color: colors.white, fontWeight: '700', fontSize: 13 },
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
