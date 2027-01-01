import React, { useState, useRef, useEffect, useCallback, useImperativeHandle, forwardRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ActivityIndicator,
  ScrollView,
  Image,
  KeyboardAvoidingView,
  Platform,
  Dimensions,
  PanResponder,
  Clipboard,
  Alert,
  Share,
  RefreshControl,
  TouchableWithoutFeedback,
  Keyboard,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ResizeMode, Video } from 'expo-av';
import { LinearGradient } from 'expo-linear-gradient';
import { colors } from '../theme/colors';
import AuthenticatedImage from '../components/common/AuthenticatedImage';
import DocumentViewer from '../components/common/DocumentViewer';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Linking from 'expo-linking';
import { Directory, File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useKeyboardHandler } from 'react-native-keyboard-controller';
import {
  EventItem,
  EventDetailModal,
  mapEventDtoToItem,
} from './EventsScreen';
import { EventDto, fetchEvents } from '../services/event.service';
import { fetchAcademicProfile, updateActiveUnit } from '../services/academic-profile.service';
import {
  deleteUnitPost,
  fetchUnitPosts,
  fetchPostById,
  createUnitPost,
  updateUnitPost,
  fetchPostDiscussions,
  createPostDiscussion,
  updatePostDiscussion,
  deletePostDiscussion,
} from '../services/posts.service';
import type { PostDto, PostDiscussionDto, PostDiscussionKind } from '../services/posts.service';
import { useAuth } from '../context/AuthContext';
import { savePostDocumentOffline } from '../services/downloads.service';
import { useIsFocused as useHomeIsFocused, useNavigation as useHomeNavigation } from '@react-navigation/native';
import { fetchAcademicCalendar as fetchHomeAcademicCalendar } from '../services/academic-calendar.service';
import {
  buildUnitPeriods,
  groupPeriodsByYear,
  needsNewUnits as profileNeedsNewUnits,
  resolveActiveUnit,
  semesterLabel,
} from '../utils/unitPeriods';
import type { PeriodProfileLike, UnitPeriod } from '../utils/unitPeriods';

interface HomeCalendarInfo {
  semester: number | null;
  active: boolean;
}

// The student's profile plus which semester their current units belong to (a failed calendar call is not fatal).
async function loadUnitsSnapshot() {
  const profile = await fetchAcademicProfile();
  let calendar: HomeCalendarInfo = { semester: null, active: false };
  try {
    const result = await fetchHomeAcademicCalendar();
    const data = result?.calendar;
    if (data) {
      const active = data.semesterStatus === 'active';
      calendar = {
        active,
        semester: (active ? data.currentSemester : data.lastCompletedSemester) ?? null,
      };
    }
  } catch {
    // keep the defaults
  }
  return { profile, calendar };
}

const { height: SCREEN_HEIGHT, width: SCREEN_WIDTH } = Dimensions.get('window');

const POST_BACKGROUND_OPTIONS: Array<{
  id: string;
  name: string;
  colors: [string, string];
  textColor: string;
}> = [
  { id: 'forest-slate', name: 'Forest Slate', colors: ['#14533C', '#14533C'], textColor: '#FFFFFF' },
  { id: 'eucalyptus-mist', name: 'Eucalyptus Mist', colors: ['#E3F4EA', '#E3F4EA'], textColor: '#1A2E1E' },
  { id: 'teal-canopy', name: 'Teal Canopy', colors: ['#0F766E', '#0F766E'], textColor: '#FFFFFF' },
  { id: 'seafoam-wash', name: 'Seafoam Wash', colors: ['#CCFBF1', '#CCFBF1'], textColor: '#134E4A' },
  { id: 'olive-leaf', name: 'Olive Leaf', colors: ['#4D7C0F', '#4D7C0F'], textColor: '#FFFFFF' },
  { id: 'terracotta-clay', name: 'Terracotta Clay', colors: ['#C2410C', '#C2410C'], textColor: '#FFFFFF' },
  { id: 'warm-apricot', name: 'Warm Apricot', colors: ['#FFEDD5', '#FFEDD5'], textColor: '#7C2D12' },
  { id: 'golden-amber', name: 'Golden Amber', colors: ['#D97706', '#D97706'], textColor: '#FFFFFF' },
  { id: 'sunlit-ochre', name: 'Sunlit Ochre', colors: ['#FEF3C7', '#FEF3C7'], textColor: '#78350F' },
  { id: 'berry-plum', name: 'Berry Plum', colors: ['#881337', '#881337'], textColor: '#FFFFFF' },
  { id: 'midnight-indigo', name: 'Midnight Indigo', colors: ['#1E3A8A', '#1E3A8A'], textColor: '#FFFFFF' },
  { id: 'periwinkle-sky', name: 'Periwinkle Sky', colors: ['#E0E7FF', '#E0E7FF'], textColor: '#1E1B4B' },
  { id: 'charcoal-ink', name: 'Charcoal Ink', colors: ['#1F2937', '#1F2937'], textColor: '#F9FAFB' },
  { id: 'emerald-to-teal', name: 'Emerald to Teal', colors: ['#129A51', '#0D9488'], textColor: '#FFFFFF' },
  { id: 'sage-to-warm-sand', name: 'Sage to Warm Sand', colors: ['#D1FAE5', '#FEF3C7'], textColor: '#1A2E1E' },
  { id: 'pine-shadow', name: 'Pine Shadow', colors: ['#0B3D2E', '#0B3D2E'], textColor: '#FFFFFF' },
  { id: 'mint-cream', name: 'Mint Cream', colors: ['#DCFCE7', '#DCFCE7'], textColor: '#14532D' },
  { id: 'deep-ocean', name: 'Deep Ocean', colors: ['#0C4A6E', '#0C4A6E'], textColor: '#FFFFFF' },
  { id: 'sky-breeze', name: 'Sky Breeze', colors: ['#E0F2FE', '#E0F2FE'], textColor: '#0C4A6E' },
  { id: 'lime-zest', name: 'Lime Zest', colors: ['#84CC16', '#84CC16'], textColor: '#1A2E05' },
  { id: 'coral-sunset', name: 'Coral Sunset', colors: ['#E11D48', '#E11D48'], textColor: '#FFFFFF' },
  { id: 'blush-rose', name: 'Blush Rose', colors: ['#FFE4E6', '#FFE4E6'], textColor: '#881337' },
  { id: 'royal-violet', name: 'Royal Violet', colors: ['#6D28D9', '#6D28D9'], textColor: '#FFFFFF' },
  { id: 'lavender-haze', name: 'Lavender Haze', colors: ['#EDE9FE', '#EDE9FE'], textColor: '#4C1D95' },
  { id: 'fern-shade', name: 'Fern Shade', colors: ['#166534', '#166534'], textColor: '#FFFFFF' },
  { id: 'butter-cream', name: 'Butter Cream', colors: ['#FEF9C3', '#FEF9C3'], textColor: '#713F12' },
  { id: 'cobalt-blue', name: 'Cobalt Blue', colors: ['#1D4ED8', '#1D4ED8'], textColor: '#FFFFFF' },
  { id: 'powder-blue', name: 'Powder Blue', colors: ['#DBEAFE', '#DBEAFE'], textColor: '#1E3A8A' },
  { id: 'cinnabar-red', name: 'Cinnabar Red', colors: ['#B91C1C', '#B91C1C'], textColor: '#FFFFFF' },
  { id: 'soft-peach', name: 'Soft Peach', colors: ['#FED7AA', '#FED7AA'], textColor: '#7C2D12' },
  { id: 'moss-garden', name: 'Moss Garden', colors: ['#3F6212', '#3F6212'], textColor: '#FFFFFF' },
  { id: 'aqua-lagoon', name: 'Aqua Lagoon', colors: ['#0E7490', '#0E7490'], textColor: '#FFFFFF' },
  { id: 'ice-mint', name: 'Ice Mint', colors: ['#CFFAFE', '#CFFAFE'], textColor: '#164E63' },
  { id: 'fuchsia-night', name: 'Fuchsia Night', colors: ['#86198F', '#86198F'], textColor: '#FFFFFF' },
  { id: 'orchid-petal', name: 'Orchid Petal', colors: ['#FAE8FF', '#FAE8FF'], textColor: '#701A75' },
  { id: 'bronze-earth', name: 'Bronze Earth', colors: ['#92400E', '#92400E'], textColor: '#FFFFFF' },
  { id: 'slate-blue', name: 'Slate Blue', colors: ['#334155', '#334155'], textColor: '#FFFFFF' },
  { id: 'cloud-grey', name: 'Cloud Grey', colors: ['#F1F5F9', '#F1F5F9'], textColor: '#0F172A' },
  { id: 'meadow-to-lagoon', name: 'Meadow to Lagoon', colors: ['#15803D', '#0E7490'], textColor: '#FFFFFF' },
  { id: 'sunrise-coral', name: 'Sunrise Coral', colors: ['#F97316', '#E11D48'], textColor: '#FFFFFF' },
];

const MAX_COLOR_BG_WORDS = 32;
const MAX_COLOR_BG_FONT_SIZE = 27;
const MIN_COLOR_BG_FONT_SIZE = 17;

function getPostFontSize(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const progress = Math.min(1, Math.max(0, (words - 1) / (MAX_COLOR_BG_WORDS - 1)));
  return Math.round(
    MAX_COLOR_BG_FONT_SIZE -
      progress * (MAX_COLOR_BG_FONT_SIZE - MIN_COLOR_BG_FONT_SIZE),
  );
}

function PostBackgroundText({
  text,
  backgroundStyle,
  detail = false,
  hasDocument = false,
  onOpenDocument,
}: {
  text: string;
  backgroundStyle?: string;
  detail?: boolean;
  hasDocument?: boolean;
  onOpenDocument?: () => void;
}) {
  const option = POST_BACKGROUND_OPTIONS.find((item) => item.id === backgroundStyle);
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  const useColorBackground = Boolean(option) && wordCount <= MAX_COLOR_BG_WORDS;

  if (!useColorBackground || !option) {
    return (
      <View>
        <Text
          style={[
            detail ? styles.postDetailText : styles.postText,
            styles.postTextOverflow,
          ]}
        >
          {text}
        </Text>
        {hasDocument && onOpenDocument ? (
          <TouchableOpacity style={styles.openDocumentButton} onPress={onOpenDocument}>
            <Ionicons name="document-text-outline" size={17} color="#fff" />
            <Text style={styles.openDocumentButtonText}>Open Document</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  }

  const fontSize = getPostFontSize(text);
  const content = (
    <Text
      style={[
        styles.postBackgroundText,
        {
          color: option.textColor,
          fontSize,
          lineHeight: Math.ceil(fontSize * 1.4),
        },
      ]}
    >
      {text}
    </Text>
  );

  return (
    <View
      style={[
        detail ? styles.postBackgroundDetail : styles.postBackgroundPreview,
        hasDocument && styles.postBackgroundWithDocument,
      ]}
    >
      {option.colors.length > 1 ? (
        <LinearGradient colors={option.colors} style={StyleSheet.absoluteFillObject} />
      ) : (
        <View style={[StyleSheet.absoluteFillObject, { backgroundColor: option.colors[0] }]} />
      )}
      {content}
      {hasDocument && onOpenDocument ? (
        <TouchableOpacity style={styles.openDocumentButtonOnBackground} onPress={onOpenDocument}>
          <Ionicons name="document-text-outline" size={17} color="#fff" />
          <Text style={styles.openDocumentButtonText}>Open Document</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

interface ReplyItem {
  id: string;
  author: string;
  authorId: string;
  avatar: string;
  text: string;
  timestamp: string;
}

interface CommentItemData {
  id: string;
  author: string;
  authorId: string;
  avatar: string;
  isAuthor: boolean;
  text: string;
  image?: string;
  replies: ReplyItem[];
}

interface Post {
  id: string;
  authorId: string;
  courseUnit: string;
  author: string;
  avatarUrl: string;
  authorQuote?: string;
  subtitle: string;
  text: string;
  backgroundStyle?: string;
  mediaUri?: string;
  mediaType?: 'image' | 'video' | null;
  documentUri?: string;
  documentFileName?: string;
  documentExtension?: 'pdf' | 'docx' | 'txt' | '';
  commentsCount: number;
  challengesCount: number;
}

function formatPostTimestamp(value: string): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Recently';

  const ageMs = Math.max(0, Date.now() - timestamp);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (ageMs < minute) return 'Just now';
  if (ageMs < hour) return `${Math.floor(ageMs / minute)}m ago`;
  if (ageMs < day) return `${Math.floor(ageMs / hour)}h ago`;
  if (ageMs < 7 * day) return `${Math.floor(ageMs / day)} ${Math.floor(ageMs / day) === 1 ? 'day' : 'days'} ago`;
  if (ageMs < 30 * day) {
    const weeks = Math.floor(ageMs / (7 * day));
    return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`;
  }
  if (ageMs < 365 * day) {
    const months = Math.floor(ageMs / (30 * day));
    return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  }

  const years = Math.floor(ageMs / (365 * day));
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

function mapDiscussionDto(
  item: PostDiscussionDto,
  currentUserId: string,
): CommentItemData {
  return {
    id: item.id,
    author: item.author?.trim() || item.username?.trim() || 'Student',
    authorId: item.authorId || '',
    avatar: item.avatar || '',
    isAuthor: item.authorId === currentUserId,
    text: item.text,
    replies: (item.replies || []).map(reply => ({
      id: reply.id,
      author: reply.author?.trim() || reply.username?.trim() || 'Student',
      authorId: reply.authorId || '',
      avatar: reply.avatar || '',
      text: reply.text,
      timestamp: formatPostTimestamp(reply.createdAt),
    })),
  };
}

function mapPostDto(post: PostDto): Post {
  return {
    id: post.id,
    authorId: post.author.id,
    courseUnit: post.courseUnit,
    author: post.author.displayName || post.author.username || 'Student',
    avatarUrl: post.author.avatarUrl || '',
    authorQuote: post.author.quote || '',
    subtitle: formatPostTimestamp(post.createdAt),
    text: post.text,
    backgroundStyle: post.backgroundStyle || undefined,
    mediaUri: post.mediaUri || undefined,
    mediaType: post.mediaType,
    documentUri: post.documentUri || undefined,
    documentFileName: post.documentFileName || undefined,
    documentExtension: post.documentExtension || undefined,
    commentsCount: post.commentsCount,
    challengesCount: post.challengesCount,
  };
}

export interface HomeScreenRef {
  triggerRefresh: () => void;
  scrollToTop: () => void;
}

function useGradualKeyboardHeight() {
  const height = useSharedValue(0);

  useKeyboardHandler(
    {
      onMove: (e) => {
        'worklet';
        height.value = e.height;
      },
      onEnd: (e) => {
        'worklet';
        height.value = e.height;
      },
    },
    []
  );

  return height;
}

// ==========================================
// 1. CREATE / EDIT POST SCREEN COMPONENT
// ==========================================
export function CreatePostScreen({
  onClose,
  onSubmit,
  onPreviewDocument,
  initialText = '',
  initialMediaUri = '',
  initialBackgroundStyle = '',
  initialDocumentUri = '',
  initialDocumentFileName = '',
  initialDocumentExtension = '',
  isEditing = false,
}: {
  onClose: () => void;
  onPreviewDocument?: (uri: string, name: string, extension: string) => void;
  onSubmit: (
    text: string,
    mediaUri?: string,
    backgroundStyle?: string,
    documentUri?: string,
    documentFileName?: string,
    removeDocument?: boolean
  ) => Promise<void>;
  initialText?: string;
  initialMediaUri?: string;
  initialBackgroundStyle?: string;
  initialDocumentUri?: string;
  initialDocumentFileName?: string;
  initialDocumentExtension?: string;
  isEditing?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [text, setText] = useState(initialText);
  const [mediaUri, setMediaUri] = useState<string | null>(initialMediaUri || null);
  const [captionText, setCaptionText] = useState(initialMediaUri ? initialText : '');
  const [selectedBackgroundStyle, setSelectedBackgroundStyle] = useState(initialBackgroundStyle);
  const [selectedDocument, setSelectedDocument] = useState<{
    uri: string;
    name: string;
    extension: 'pdf' | 'docx' | 'txt';
    mimeType: string;
  } | null>(
    initialDocumentUri
      ? {
          uri: initialDocumentUri,
          name: initialDocumentFileName || 'Document',
          extension: (initialDocumentExtension || initialDocumentFileName.split('.').pop() || 'pdf').toLowerCase() as 'pdf' | 'docx' | 'txt',
          mimeType: '',
        }
      : null
  );
  const [documentToast, setDocumentToast] = useState('');
  const selectedBackground = POST_BACKGROUND_OPTIONS.find((item) => item.id === selectedBackgroundStyle);
  const composerWordCount = text.trim().split(/\s+/).filter(Boolean).length;
  const useComposerBackground = Boolean(selectedBackground && composerWordCount <= 40);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const pickImage = async () => {
    let result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.All,
      allowsEditing: true,
      quality: 0.8,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      if (!mediaUri) setCaptionText(text);
      setSelectedDocument(null);
      setMediaUri(result.assets[0].uri);
    }
  };

  const showDocumentToast = (message: string) => {
    setDocumentToast(message);
    setTimeout(() => setDocumentToast(''), 3000);
  };

  const pickDocument = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'text/plain',
        ],
        multiple: false,
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets?.length) return;

      const asset = result.assets[0];
      const name = asset.name || 'document';
      const extension = name.split('.').pop()?.toLowerCase() || '';
      const allowed = ['pdf', 'docx', 'txt'];
      const mimeTypes: Record<string, string> = {
        pdf: 'application/pdf',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        txt: 'text/plain',
      };

      if (
        !allowed.includes(extension) ||
        (asset.mimeType &&
          asset.mimeType !== mimeTypes[extension] &&
          asset.mimeType !== 'application/octet-stream')
      ) {
        showDocumentToast('Please upload a PDF, DOCX, or TXT document.');
        return;
      }

      if (mediaUri) setText(captionText);
      setMediaUri(null);
      setSelectedDocument({
        uri: asset.uri,
        name,
        extension: extension as 'pdf' | 'docx' | 'txt',
        mimeType: mimeTypes[extension],
      });
    } catch {
      showDocumentToast('Unable to select the document. Please try again.');
    }
  };

  return (
    
<KeyboardAvoidingView
  behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
  style={styles.container}
>

      <View style={[styles.header, styles.createPostHeader]}>
        <Text style={styles.headerTitle}>{isEditing ? 'Edit Post' : 'Create Post'}</Text>
      </View>

      <ScrollView contentContainerStyle={[styles.scrollContent, styles.createPostScrollContent]}>
        {mediaUri ? (
          <View style={styles.previewContainer}>
            <View style={styles.mediaPreviewWrapper}>
              {/\.(mp4|mov|webm)(?:\?|$)/i.test(mediaUri) ? (
                <Video source={{ uri: mediaUri }} style={styles.mediaPreview} resizeMode={ResizeMode.COVER} useNativeControls />
              ) : (
                <Image source={{ uri: mediaUri }} style={styles.mediaPreview} />
              )}
              <TouchableOpacity style={styles.removeMedia} onPress={() => setMediaUri(null)}>
                <Ionicons name="close-circle" size={28} color="#d32f2f" />
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.captionInput}
              placeholder="Write a caption for this photo/video..."
              placeholderTextColor="#888"
              multiline
              value={captionText}
              onChangeText={setCaptionText}
            />
          </View>
        ) : (
          <View style={styles.createPostTextContent}>
            <View style={styles.composerTextPreview}>
              {useComposerBackground ? (
                <LinearGradient colors={selectedBackground!.colors} style={StyleSheet.absoluteFillObject} />
              ) : null}
              {selectedDocument ? (
                <View style={styles.composerDocumentPreview}>
                  <Text style={styles.composerDocumentName} numberOfLines={1}>
                    {selectedDocument.name}
                  </Text>
                  <TouchableOpacity
                    style={styles.openDocumentButton}
                    onPress={() => {
                      if (onPreviewDocument) {
                        onPreviewDocument(
                          selectedDocument.uri,
                          selectedDocument.name,
                          selectedDocument.extension
                        );
                      }
                    }}
                  >
                    <Ionicons name="document-text-outline" size={17} color="#fff" />
                    <Text style={styles.openDocumentButtonText}>Open Document</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setSelectedDocument(null)} accessibilityLabel="Remove document">
                    <Ionicons name="close-circle" size={23} color="#d32f2f" />
                  </TouchableOpacity>
                </View>
              ) : null}
              <TextInput
                style={[
                  styles.initialTextInput,
                  {
                    color: useComposerBackground ? selectedBackground?.textColor || '#333' : '#333',
                    fontSize: useComposerBackground ? getPostFontSize(text) : 16,
                  },
                ]}
                placeholder="What's on your mind?"
                placeholderTextColor={useComposerBackground && selectedBackground ? `${selectedBackground.textColor}99` : '#888'}
                multiline
                value={text}
                onChangeText={setText}
              />
            </View>
            <Text style={styles.backgroundPaletteLabel}>Post background</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.backgroundPaletteScroll} contentContainerStyle={styles.backgroundPalette}>
              <TouchableOpacity
                style={[
                  styles.backgroundSwatch,
                  styles.noBackgroundSwatch,
                  !selectedBackgroundStyle && styles.backgroundSwatchSelected,
                ]}
                onPress={() => setSelectedBackgroundStyle('')}
                accessibilityRole="button"
                accessibilityLabel="No background"
              >
                <Ionicons name="ban-outline" size={20} color="#666" />
              </TouchableOpacity>
              {POST_BACKGROUND_OPTIONS.map((option) => (
                <TouchableOpacity
                  key={option.id}
                  style={[
                    styles.backgroundSwatch,
                    selectedBackgroundStyle === option.id && styles.backgroundSwatchSelected,
                  ]}
                  onPress={() => setSelectedBackgroundStyle(option.id)}
                  accessibilityRole="button"
                  accessibilityLabel={option.name}
                >
                  {option.colors.length > 1 ? (
                    <LinearGradient colors={option.colors} style={styles.backgroundSwatchFill} />
                  ) : (
                    <View style={[styles.backgroundSwatchFill, { backgroundColor: option.colors[0] }]} />
                  )}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}
      </ScrollView>

      <View style={styles.mediaPickerBar}>
        <TouchableOpacity style={styles.mediaPickerOption} onPress={pickImage}>
          <Ionicons name="image-outline" size={24} color="#2e7d32" />
          <Text style={styles.mediaPickerText}>Photos</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.mediaPickerOption} onPress={pickDocument}>
          <Ionicons name="document-text-outline" size={24} color="#2e7d32" />
          <Text style={styles.mediaPickerText}>Documents</Text>
        </TouchableOpacity>
      </View>
      {documentToast ? (
        <Text style={styles.documentToast}>{documentToast}</Text>
      ) : null}

      <View style={styles.createPostActions}>
        <TouchableOpacity
          style={[styles.createPostActionButton, styles.discardActionButton]}
          onPress={onClose}
          disabled={isSubmitting}
          accessibilityRole="button"
          accessibilityLabel="Discard post"
        >
          <Text style={styles.discardActionText}>Discard</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.createPostActionButton, styles.submitActionButton]}
          onPress={async () => {
            const postText = mediaUri ? captionText : text;
            if (!postText.trim() && !mediaUri && !selectedDocument) {
              Alert.alert('Post is empty', 'Write something or attach a photo, video, or document.');
              return;
            }
            setIsSubmitting(true);
            try {
              const localDocumentUri = selectedDocument?.uri.startsWith('file://') || selectedDocument?.uri.startsWith('content://')
                ? selectedDocument.uri
                : undefined;
              const removeDocument = Boolean(initialDocumentUri && !selectedDocument && !mediaUri);
              await onSubmit(
                postText,
                mediaUri || undefined,
                mediaUri ? undefined : selectedBackgroundStyle || undefined,
                localDocumentUri,
                localDocumentUri ? selectedDocument?.name : undefined,
                removeDocument
              );
              if (isEditing) Alert.alert('Success', 'Post updated successfully');
              onClose();
            } catch (error: any) {
              const message = error?.response?.data?.message || error?.message || 'Please try again.';
              Alert.alert(isEditing ? 'Unable to update post' : 'Unable to publish post', message);
            } finally {
              setIsSubmitting(false);
            }
          }}
          disabled={isSubmitting}
          accessibilityRole="button"
          accessibilityLabel={isEditing ? 'Save post' : 'Publish post'}
        >
          <Text style={styles.addButtonText}>{isSubmitting ? 'Saving…' : isEditing ? 'Save' : 'Post'}</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

// ==========================================
// 2. COMMENTS / CHALLENGES MODAL COMPONENT
// ==========================================
export function CommentsModal({
  visible,
  onClose,
  title = "Comments",
  initialData = [],
  onDataChange,
  onCountChange,
  postId,
  kind,
  currentUserId,
  navigation,
  targetDiscussionId,
  parentDiscussionId,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  initialData?: CommentItemData[];
  onDataChange?: (updatedComments: CommentItemData[]) => void;
  onCountChange?: (delta: number) => void;
  postId: string;
  kind: PostDiscussionKind;
  currentUserId: string;
  navigation: any;
  targetDiscussionId?: string;
  parentDiscussionId?: string;
}) {
  const insets = useSafeAreaInsets();
  const keyboardHeight = useGradualKeyboardHeight();
  const [comments, setComments] = useState<CommentItemData[]>(initialData);
  const [totalCount, setTotalCount] = useState(initialData.length);
  const [isLoadingDiscussions, setIsLoadingDiscussions] = useState(false);
  const [isLoadingMoreDiscussions, setIsLoadingMoreDiscussions] = useState(false);
  const [isSavingDiscussion, setIsSavingDiscussion] = useState(false);
  const onDataChangeRef = useRef(onDataChange);
  const onCountChangeRef = useRef(onCountChange);
  const commentsRef = useRef<CommentItemData[]>(initialData);
  const nextCursorRef = useRef<string | null>(null);
  const hasMoreRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const discussionRequestKeyRef = useRef('');

  useEffect(() => {
    onDataChangeRef.current = onDataChange;
  }, [onDataChange]);

  useEffect(() => {
    onCountChangeRef.current = onCountChange;
  }, [onCountChange]);

  useEffect(() => {
    if (!visible || !postId) {
      discussionRequestKeyRef.current = '';
      return;
    }

    let cancelled = false;
    const requestKey = `${postId}:${kind}:${targetDiscussionId || ''}:${currentUserId}`;
    discussionRequestKeyRef.current = requestKey;

    setIsLoadingDiscussions(true);
    setIsLoadingMoreDiscussions(false);
    loadingMoreRef.current = false;
    nextCursorRef.current = null;
    hasMoreRef.current = false;
    setTotalCount(0);

    fetchPostDiscussions(postId, kind, { targetDiscussionId })
      .then(page => {
        if (cancelled || discussionRequestKeyRef.current !== requestKey) return;

        const mapped = page.discussions.map(item =>
          mapDiscussionDto(item, currentUserId)
        );

        commentsRef.current = mapped;
        setComments(mapped);
        setTotalCount(page.totalCount);
        nextCursorRef.current = page.nextCursor;
        hasMoreRef.current = page.hasMore;
        onDataChangeRef.current?.(mapped);
      })
      .catch(error => {
        if (cancelled) return;
        const message = error instanceof Error
          ? error.message
          : 'Could not load this discussion.';
        Alert.alert('Discussion unavailable', message);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingDiscussions(false);
      });

    return () => {
      cancelled = true;
    };
  }, [visible, postId, kind, currentUserId, targetDiscussionId]);

  const [modalHeightState, setModalHeightState] = useState<'threeQuarter' | 'full'>('threeQuarter');
  const [inputText, setInputText] = useState('');

  const [activeItem, setActiveItem] = useState<CommentItemData | null>(null);
  const [actionSheetVisible, setActionSheetVisible] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [expandedReplies, setExpandedReplies] = useState<{ [key: string]: boolean }>({});
  const discussionScrollRef = useRef<ScrollView | null>(null);

  useEffect(() => {
    if (!visible || !targetDiscussionId) return;
    setModalHeightState('full');
    if (parentDiscussionId) {
      setExpandedReplies(prev => ({ ...prev, [parentDiscussionId]: true }));
    }
  }, [visible, targetDiscussionId, parentDiscussionId]);
  
  const [viewingMediaUri, setViewingMediaUri] = useState<string | null>(null);

  const animatedContainerStyle = useAnimatedStyle(() => ({
    paddingBottom: Math.max(keyboardHeight.value - insets.bottom, 0),
  }));

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dy > 100 && modalHeightState === 'threeQuarter') {
          onClose();
        } else if (gestureState.dy < -100 && modalHeightState === 'threeQuarter') {
          setModalHeightState('full');
        }
      },
    })
  ).current;

  const handleDownloadMedia = async (uri: string) => {
  try {
    const { status } = await MediaLibrary.requestPermissionsAsync();

    if (status !== 'granted') {
      Alert.alert(
        'Permission Denied',
        'Permission to access storage is required to download media.'
      );
      return;
    }

    const filename =
      uri.split('/').pop()?.split('?')[0] ||
      `media_${Date.now()}.jpg`;

    const destination = new File(Paths.cache, filename);

    const downloadedFile = await File.downloadFileAsync(
      uri,
      destination
    );

    await MediaLibrary.saveToLibraryAsync(downloadedFile.uri);

    Alert.alert(
      'Success',
      'Media downloaded successfully to your gallery!'
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : 'Failed to download media.';

    Alert.alert('Download Error', message);
  }
};


  const updateCommentsState = (newComments: CommentItemData[]) => {
    commentsRef.current = newComments;
    setComments(newComments);
    onDataChangeRef.current?.(newComments);
  };

  const loadMoreDiscussions = async () => {
    const requestKey = discussionRequestKeyRef.current;
    const cursor = nextCursorRef.current;

    if (
      !visible ||
      !postId ||
      !requestKey ||
      !cursor ||
      !hasMoreRef.current ||
      loadingMoreRef.current
    ) {
      return;
    }

    loadingMoreRef.current = true;
    setIsLoadingMoreDiscussions(true);

    try {
      const page = await fetchPostDiscussions(postId, kind, { cursor });

      if (discussionRequestKeyRef.current !== requestKey) return;

      const mapped = page.discussions.map(item =>
        mapDiscussionDto(item, currentUserId)
      );
      const existingIds = new Set(commentsRef.current.map(item => item.id));
      const merged = [
        ...commentsRef.current,
        ...mapped.filter(item => !existingIds.has(item.id)),
      ];

      updateCommentsState(merged);
      setTotalCount(page.totalCount);
      nextCursorRef.current = page.nextCursor;
      hasMoreRef.current = page.hasMore;
    } catch (error) {
      if (discussionRequestKeyRef.current === requestKey) {
        const message = error instanceof Error
          ? error.message
          : 'Could not load more discussions.';
        Alert.alert('Discussion unavailable', message);
      }
    } finally {
      if (discussionRequestKeyRef.current === requestKey) {
        loadingMoreRef.current = false;
        setIsLoadingMoreDiscussions(false);
      }
    }
  };

  const handleSend = async () => {
    const text = inputText.trim();
    if (!text || isSavingDiscussion || !postId) return;

    setIsSavingDiscussion(true);
    try {
      if (editingItemId) {
        await updatePostDiscussion(postId, editingItemId, text);
        const updated = comments.map(item =>
          item.id === editingItemId ? { ...item, text } : item
        );
        updateCommentsState(updated);
        setEditingItemId(null);
      } else if (replyingToId) {
        const created = await createPostDiscussion(postId, kind, text, replyingToId);
        const reply = mapDiscussionDto(created, currentUserId);
        const updated = comments.map(item =>
          item.id === replyingToId
            ? {
                ...item,
                replies: [
                  ...item.replies,
                  {
                    id: reply.id,
                    author: reply.author,
                    authorId: reply.authorId,
                    avatar: reply.avatar,
                    text: reply.text,
                    timestamp: formatPostTimestamp(created.createdAt),
                  },
                ],
              }
            : item
        );
        updateCommentsState(updated);
        setReplyingToId(null);
      } else {
        const created = await createPostDiscussion(postId, kind, text);
        updateCommentsState([
          mapDiscussionDto(created, currentUserId),
          ...commentsRef.current,
        ]);
        setTotalCount(prev => prev + 1);
        onCountChangeRef.current?.(1);
      }

      setInputText('');
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : 'Could not save your discussion.';
      Alert.alert('Unable to save', message);
    } finally {
      setIsSavingDiscussion(false);
    }
  };

  const toggleRepliesExpansion = (id: string) => {
    setExpandedReplies(prev => ({ ...prev, [id]: !prev[id] }));
    setModalHeightState('full');
  };

  return (
    <Modal visible={visible} animationType="slide" transparent={true} onRequestClose={onClose}>
      <View style={styles.modalRootContainer}>
        <Animated.View style={[styles.keyboardAvoidingContainer, animatedContainerStyle]}>
          <View
            style={[
              styles.modalContentContainer,
              { height: modalHeightState === 'full' ? SCREEN_HEIGHT : SCREEN_HEIGHT * 0.75 },
            ]}
          >
            <View {...panResponder.panHandlers} style={styles.grabberContainer}>
              <View style={styles.grabberHandle} />
            </View>

            <View style={styles.modalHeader}>
              {modalHeightState === 'full' ? (
                <TouchableOpacity onPress={() => setModalHeightState('threeQuarter')}>
                  <Ionicons name="arrow-back" size={24} color="#333" />
                </TouchableOpacity>
              ) : null}
              <Text style={styles.modalTitle}>{title} ({totalCount})</Text>
              <TouchableOpacity onPress={onClose}>
                <Ionicons name="close" size={24} color="#333" />
              </TouchableOpacity>
            </View>

            <ScrollView
              ref={discussionScrollRef}
              style={styles.commentsList}
              onScroll={({ nativeEvent }) => {
                const { contentOffset, layoutMeasurement, contentSize } = nativeEvent;
                if (
                  contentOffset.y + layoutMeasurement.height >=
                  contentSize.height - 180
                ) {
                  void loadMoreDiscussions();
                }
              }}
              scrollEventThrottle={300}
            >
              {comments.map((item) => {
                const isExpanded = expandedReplies[item.id];
                return (
                  <View
                    key={item.id}
                    onLayout={event => {
                      if (targetDiscussionId === item.id && !parentDiscussionId) {
                        discussionScrollRef.current?.scrollTo({
                          y: Math.max(0, event.nativeEvent.layout.y - 24),
                          animated: true,
                        });
                      }
                    }}
                    style={[
                      styles.commentBlock,
                      targetDiscussionId === item.id && !parentDiscussionId && {
                        backgroundColor: '#e8f5e9',
                        borderWidth: 2,
                        borderColor: '#129A51',
                        borderRadius: 10,
                        padding: 8,
                      },
                    ]}
                  >
                    <View style={styles.commentRowContainer}>
                      <TouchableOpacity
                        style={styles.authorAvatarSmall}
                        onPress={() => item.authorId && navigation.navigate('UserProfile', { userId: item.authorId })}
                        disabled={!item.authorId}
                        accessibilityRole="button"
                        accessibilityLabel={`View ${item.author}'s student profile`}
                      >
                        <Text style={styles.avatarInitials}>
                          {item.author.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                        </Text>
                        {item.avatar ? (
                          <AuthenticatedImage
                            uri={item.avatar}
                            style={styles.discussionAvatarImage}
                            resizeMode="cover"
                            accessibilityLabel={`${item.author}'s profile photo`}
                          />
                        ) : null}
                      </TouchableOpacity>

                      <TouchableOpacity
                        onLongPress={() => {
                          setActiveItem(item);
                          setActionSheetVisible(true);
                        }}
                        style={styles.commentBubble}
                      >
                        <TouchableOpacity
                          onPress={() => item.authorId && navigation.navigate('UserProfile', { userId: item.authorId })}
                          disabled={!item.authorId}
                          accessibilityRole="button"
                          accessibilityLabel={`View ${item.author}'s student profile`}
                        >
                          <Text style={styles.commentAuthor}>{item.author}</Text>
                        </TouchableOpacity>
                        <Text style={styles.commentText}>{item.text}</Text>
                        {item.image ? (
                          <TouchableOpacity onPress={() => setViewingMediaUri(item.image || null)}>
                            <Image source={{ uri: item.image }} style={styles.commentImagePreview} />
                          </TouchableOpacity>
                        ) : null}
                      </TouchableOpacity>
                    </View>

                    {item.replies.length > 0 && (
                      <View style={styles.repliesContainer}>
                        <TouchableOpacity onPress={() => toggleRepliesExpansion(item.id)}>
                          <Text style={styles.toggleRepliesText}>
                            {isExpanded ? 'Hide replies' : `View ${item.replies.length} replies`}
                          </Text>
                        </TouchableOpacity>

                        {isExpanded && item.replies.map(reply => (
                          <View
                            key={reply.id}
                            onLayout={event => {
                              if (targetDiscussionId === reply.id) {
                                discussionScrollRef.current?.scrollTo({
                                  y: Math.max(0, event.nativeEvent.layout.y - 24),
                                  animated: true,
                                });
                              }
                            }}
                            style={[
                              styles.replyItem,
                              targetDiscussionId === reply.id && {
                                backgroundColor: '#e8f5e9',
                                borderWidth: 2,
                                borderColor: '#129A51',
                              },
                            ]}
                          >
                            <View style={styles.replyAuthorRow}>
                              <TouchableOpacity
                                style={styles.replyAvatar}
                                onPress={() => reply.authorId && navigation.navigate('UserProfile', { userId: reply.authorId })}
                                disabled={!reply.authorId}
                                accessibilityRole="button"
                                accessibilityLabel={`View ${reply.author}'s student profile`}
                              >
                                <Text style={styles.avatarInitials}>
                                  {reply.author.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                                </Text>
                                {reply.avatar ? (
                                  <AuthenticatedImage
                                    uri={reply.avatar}
                                    style={styles.replyAvatarImage}
                                    resizeMode="cover"
                                    accessibilityLabel={`${reply.author}'s profile photo`}
                                  />
                                ) : null}
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => reply.authorId && navigation.navigate('UserProfile', { userId: reply.authorId })}
                                disabled={!reply.authorId}
                                accessibilityRole="button"
                                accessibilityLabel={`View ${reply.author}'s student profile`}
                              >
                                <Text style={styles.replyAuthor}>{reply.author}</Text>
                              </TouchableOpacity>
                            </View>
                            <Text style={styles.replyText}>{reply.text}</Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                );
              })}

              {isLoadingMoreDiscussions ? (
                <View style={{ paddingVertical: 16, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color="#129A51" />
                  <Text style={{ marginTop: 6, color: '#666' }}>
                    Loading more…
                  </Text>
                </View>
              ) : null}
</ScrollView>

            <View style={[styles.inputBarContainer, { paddingBottom: Math.max(insets.bottom, 8) }]}>
              <TextInput
                style={styles.commentTextInput}
                placeholder={replyingToId ? "Write a reply..." : editingItemId ? "Edit..." : `Write a ${title.toLowerCase().slice(0, -1)}...`}
                placeholderTextColor="#888"
                value={inputText}
                onChangeText={setInputText}
                multiline
              />
              <TouchableOpacity
                onPress={handleSend}
                style={styles.sendBtn}
                disabled={isSavingDiscussion || isLoadingDiscussions}
              >
                <Ionicons name="send" size={18} color="#2e7d32" />
              </TouchableOpacity>
            </View>
          </View>
        </Animated.View>
      </View>

      {viewingMediaUri && (
        <Modal visible={true} transparent={true} animationType="fade" onRequestClose={() => setViewingMediaUri(null)}>
          <View style={styles.mediaViewerOverlay}>
            <View style={styles.mediaViewerHeader}>
              <TouchableOpacity onPress={() => setViewingMediaUri(null)} style={styles.viewerCloseBtn}>
                <Ionicons name="close" size={28} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => handleDownloadMedia(viewingMediaUri)} style={styles.viewerDownloadBtn}>
                <Ionicons name="download-outline" size={24} color="#fff" />
                <Text style={styles.viewerDownloadText}>Download</Text>
              </TouchableOpacity>
            </View>
            <Image source={{ uri: viewingMediaUri }} style={styles.fullscreenMedia} />
          </View>
        </Modal>
      )}

      <Modal visible={actionSheetVisible} transparent={true} animationType="fade" onRequestClose={() => setActionSheetVisible(false)}>
        <TouchableOpacity style={styles.actionSheetOverlay} activeOpacity={1} onPress={() => setActionSheetVisible(false)}>
          <View style={styles.actionSheetContent}>
            <View style={styles.grabberHandle} />
            {activeItem?.isAuthor ? (
              <>
                <TouchableOpacity
                  style={styles.actionRow}
                  onPress={() => {
                    setActionSheetVisible(false);
                    setEditingItemId(activeItem.id);
                    setInputText(activeItem.text);
                  }}
                >
                  <Ionicons name="pencil-outline" size={20} color="#333" />
                  <Text style={styles.actionText}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionRow}
                  onPress={() => {
                    setActionSheetVisible(false);
                    setReplyingToId(activeItem.id);
                  }}
                >
                  <Ionicons name="chatbubble-outline" size={20} color="#333" />
                  <Text style={styles.actionText}>Reply</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionRow}
                  onPress={async () => {
                    if (!activeItem || isSavingDiscussion) return;
                    setActionSheetVisible(false);
                    setIsSavingDiscussion(true);
                    try {
                      await deletePostDiscussion(postId, activeItem.id);
                      updateCommentsState(
                        commentsRef.current.filter(item => item.id !== activeItem.id)
                      );
                      setTotalCount(prev => Math.max(0, prev - 1));
                      onCountChangeRef.current?.(-1);
                      setActiveItem(null);
                    } catch (error) {
                      const message = error instanceof Error
                        ? error.message
                        : 'Could not delete this discussion.';
                      Alert.alert('Unable to delete', message);
                    } finally {
                      setIsSavingDiscussion(false);
                    }
                  }}
                >
                  <Ionicons name="trash-outline" size={20} color="#d32f2f" />
                  <Text style={[styles.actionText, { color: '#d32f2f' }]}>Delete</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  style={styles.actionRow}
                  onPress={() => {
                    setActionSheetVisible(false);
                    setReplyingToId(activeItem?.id || null);
                  }}
                >
                  <Ionicons name="chatbubble-outline" size={20} color="#333" />
                  <Text style={styles.actionText}>Reply</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionRow}
                  onPress={() => {
                    setActionSheetVisible(false);
                    if (activeItem) Clipboard.setString(activeItem.text);
                    Alert.alert("Copied", "Text copied to clipboard");
                  }}
                >
                  <Ionicons name="copy-outline" size={20} color="#333" />
                  <Text style={styles.actionText}>Copy</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </TouchableOpacity>
      </Modal>
    </Modal>
  );
}

// ==========================================
// 3. FULL POST DETAIL MODAL COMPONENT
// ==========================================
export function PostDetailModal({
  visible,
  onClose,
  post,
  comments,
  challenges,
  onOpenComments,
  onOpenChallenges,
  onShare,
  navigation,
}: {
  visible: boolean;
  onClose: () => void;
  post: Post | null;
  comments: CommentItemData[];
  challenges: CommentItemData[];
  onOpenComments: () => void;
  onOpenChallenges: () => void;
  onShare: () => void;
  navigation: any;
}) {
  if (!post) return null;

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <View style={styles.postDetailRoot}>
        <View style={styles.postDetailHeader}>
          <Text style={styles.postDetailHeaderTitle}>Post Details</Text>
          <TouchableOpacity onPress={onClose} style={styles.postDetailCloseBtn}>
            <Ionicons name="close" size={24} color="#1b5e20" />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.postDetailScroll}>
          <View style={styles.postHeaderRow}>
            <TouchableOpacity
              style={styles.authorAvatarPlaceholder}
              onPress={() => post.authorId && navigation.navigate('UserProfile', { userId: post.authorId })}
              disabled={!post.authorId}
              accessibilityRole="button"
            >
              <Text style={styles.avatarInitials}>
                {post.author.trim().split(/\s+/).map(n => n[0]).join('').slice(0, 2).toUpperCase()}
              </Text>
              {post.avatarUrl ? (
                <AuthenticatedImage uri={post.avatarUrl} style={styles.postAuthorAvatarImage} resizeMode="cover" />
              ) : null}
            </TouchableOpacity>
            <View style={styles.postHeaderTextContainer}>
              <TouchableOpacity
                onPress={() => post.authorId && navigation.navigate('UserProfile', { userId: post.authorId })}
                disabled={!post.authorId}
              >
                <Text style={styles.postAuthor}>{post.author}</Text>
              </TouchableOpacity>
              <View style={styles.postSubtitleRow}>
                {post.authorQuote ? (
                  <>
                    <Text
                      style={styles.postQuote}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                    >
                      {post.authorQuote}
                    </Text>
                    <Text style={styles.postSubtitle}> <Text style={styles.postSubtitleDot}>·</Text> </Text>
                  </>
                ) : null}
                <Text style={styles.postSubtitle} numberOfLines={1}>
                  {post.subtitle}
                </Text>
              </View>
            </View>
          </View>

          {post.text ? <PostBackgroundText text={post.text} backgroundStyle={post.backgroundStyle} detail /> : null}

          {post.mediaUri && (post.mediaType === 'video' ? (
            <Video source={{ uri: post.mediaUri }} style={styles.postDetailImage} resizeMode={ResizeMode.COVER} useNativeControls />
          ) : (
            <Image source={{ uri: post.mediaUri }} style={styles.postDetailImage} />
          ))}

          <View style={styles.postFooter}>
            <TouchableOpacity style={styles.footerActionButton} onPress={onOpenComments}>
              <Ionicons name="chatbubble-outline" size={18} color="#2e7d32" />
              <Text style={styles.footerActionLabel}>Comment</Text>
              {comments.length > 0 && <Text style={styles.badgeText}>{comments.length}</Text>}
            </TouchableOpacity>

            <TouchableOpacity style={styles.footerActionButton} onPress={onShare}>
              <Ionicons name="share-social-outline" size={18} color="#2e7d32" />
              <Text style={styles.footerActionLabel}>Share</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.footerActionButton} onPress={onOpenChallenges}>
              <Ionicons name="help-circle-outline" size={18} color="#2e7d32" />
              <Text style={styles.footerActionLabel}>Challenge</Text>
              {challenges.length > 0 && <Text style={styles.badgeText}>{challenges.length}</Text>}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

// ==========================================
// 4. MAIN HOMESCREEN COMPONENT (DEFAULT EXPORT)
// ==========================================
export default forwardRef<HomeScreenRef, { navigation: any; route: any }>(function HomeScreen({ navigation, route }, ref) {
  const { user } = useAuth();
  const [posts, setPosts] = useState<Post[]>([]);
  const [postComments, setPostComments] = useState<{ [postId: string]: CommentItemData[] }>({});
  const [postChallenges, setPostChallenges] = useState<{ [postId: string]: CommentItemData[] }>({});

  const [isCreateModalVisible, setIsCreateModalVisible] = useState(false);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [documentViewerSource, setDocumentViewerSource] = useState<{
    uri: string;
    name?: string;
    extension?: string;
    download?: { resourceId: string; courseUnit: string };
    } | null>(null);
  const [documentViewerVisible, setDocumentViewerVisible] = useState(false);
  const [activeModal, setActiveModal] = useState<{
    type: 'comments' | 'challenges';
    postId: string;
    targetDiscussionId?: string;
    parentDiscussionId?: string;
  } | null>(null);
  const [selectedPostDetail, setSelectedPostDetail] = useState<Post | null>(null);
  const [highlightedPostId, setHighlightedPostId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [isLoadingPosts, setIsLoadingPosts] = useState(true);
  const [isLoadingMorePosts, setIsLoadingMorePosts] = useState(false);
  const [feedError, setFeedError] = useState('');

  // Live Event modal state for slider
  const [selectedEventItem, setSelectedEventItem] = useState<EventItem | null>(null);
  const [eventModalVisible, setEventModalVisible] = useState(false);
  const [homeEvents, setHomeEvents] = useState<EventItem[]>([]);
  const [homeEventsLoading, setHomeEventsLoading] = useState(true);
  
  // Post Options Action Sheet
  const [postActionSheetVisible, setPostActionSheetVisible] = useState(false);
  const [selectedPostForAction, setSelectedPostForAction] = useState<Post | null>(null);

  // Active Unit State
  const [currentUnit, setCurrentUnit] = useState('');
  const [availableUnits, setAvailableUnits] = useState<string[]>([]);
  const [courseShareCode, setCourseShareCode] = useState('');
  const [isUnitPickerVisible, setIsUnitPickerVisible] = useState(false);
  const [isChangingUnit, setIsChangingUnit] = useState(false);
  const homeNavigation = useHomeNavigation<any>();
  const homeIsFocused = useHomeIsFocused();
  const wasHomeFocused = useRef(true);
  const [unitPeriods, setUnitPeriods] = useState<UnitPeriod[]>([]);
  const [viewingPeriodKey, setViewingPeriodKey] = useState('current');
  const [pickerView, setPickerView] = useState<'units' | 'years' | 'semesters'>('units');
  const [pickerYear, setPickerYear] = useState<string | null>(null);
  const [needsNewUnits, setNeedsNewUnits] = useState(false);
  const [semesterActive, setSemesterActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSearchQuery, setActiveSearchQuery] = useState('');

  const scrollViewRef = useRef<ScrollView>(null);
  const postsRequestId = useRef(0);
  const nextPostCursor = useRef<string | null>(null);
  const isLoadingMorePostsRef = useRef(false);
  const processedDiscussionRouteRef = useRef<string | null>(null);

  const loadPosts = useCallback(async (
    unit: string,
    clearBeforeLoad = false,
    search = ''
  ) => {
    const requestId = ++postsRequestId.current;
    if (clearBeforeLoad) {
      setPosts([]);
      nextPostCursor.current = null;
      isLoadingMorePostsRef.current = false;
      setIsLoadingMorePosts(false);
    }
    if (!unit) {
      setPosts([]);
      nextPostCursor.current = null;
      setIsLoadingPosts(false);
      setFeedError('Add a course unit to load its posts.');
      return;
    }

    setIsLoadingPosts(true);
    setFeedError('');
    try {
      const page = await fetchUnitPosts(unit, null, search);
      if (requestId !== postsRequestId.current) return;
      setPosts(page.posts.map(mapPostDto));
      nextPostCursor.current = page.nextCursor;
    } catch {
      if (requestId !== postsRequestId.current) return;
      setPosts([]);
      nextPostCursor.current = null;
      setFeedError('Could not load posts for this unit. Check your connection and try again.');
    } finally {
      if (requestId === postsRequestId.current) setIsLoadingPosts(false);
    }
  }, []);

  const loadMorePosts = useCallback(async () => {
    const cursor = nextPostCursor.current;
    if (!cursor || !currentUnit || isLoadingMorePostsRef.current) return;

    const requestId = postsRequestId.current;
    isLoadingMorePostsRef.current = true;
    setIsLoadingMorePosts(true);
    try {
      const page = await fetchUnitPosts(currentUnit, cursor, activeSearchQuery);
      if (requestId !== postsRequestId.current) return;
      setPosts((previous) => {
        const seen = new Set(previous.map((post) => post.id));
        return [...previous, ...page.posts.map(mapPostDto).filter((post) => !seen.has(post.id))];
      });
      nextPostCursor.current = page.nextCursor;
      setFeedError('');
    } catch {
      if (requestId === postsRequestId.current) {
        setFeedError('Could not load more posts. Check your connection and retry.');
      }
    } finally {
      isLoadingMorePostsRef.current = false;
      setIsLoadingMorePosts(false);
    }
  }, [currentUnit, activeSearchQuery]);

  // Shows the saved unit's semester; with no current units that is the latest previous semester.
  const applyAcademicProfile = useCallback(
    (
      profile: PeriodProfileLike & { activeUnit: string; shareCode: string },
      calendar: HomeCalendarInfo,
    ): string => {
      const periods = buildUnitPeriods(profile, calendar.semester);
      const { period, unit } = resolveActiveUnit(periods, profile.activeUnit || '');
      setUnitPeriods(periods);
      setViewingPeriodKey(period ? period.key : 'current');
      setAvailableUnits(period ? period.units : []);
      setCourseShareCode(profile.shareCode);
      setNeedsNewUnits(profileNeedsNewUnits(profile));
      setSemesterActive(calendar.active);
      return unit;
    },
    [],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (!currentUnit) {
        const { profile, calendar } = await loadUnitsSnapshot();
        const activeUnit = applyAcademicProfile(profile, calendar);
        setCurrentUnit(activeUnit);
        await loadPosts(activeUnit, true, activeSearchQuery);
      } else {
        await loadPosts(currentUnit, true, activeSearchQuery);
      }
    } catch {
      setFeedError('Could not load your course units. Check your connection and try again.');
    } finally {
      setRefreshing(false);
    }
  }, [currentUnit, loadPosts, activeSearchQuery]);

  useEffect(() => {
    let isMounted = true;
    loadUnitsSnapshot()
      .then(({ profile, calendar }) => {
        if (!isMounted) return;
        const activeUnit = applyAcademicProfile(profile, calendar);
        setCurrentUnit(activeUnit);
        void loadPosts(activeUnit, true);
      })
      .catch(() => {
        if (!isMounted) return;
        setIsLoadingPosts(false);
        setFeedError('Could not load your course units. Check your connection and try again.');
      });
    return () => {
      isMounted = false;
      postsRequestId.current += 1;
    };
  }, [loadPosts]);

  // Coming back to Home (for example after adding units in Settings) picks up the latest units.
  useEffect(() => {
    if (!homeIsFocused) {
      wasHomeFocused.current = false;
      return;
    }
    if (wasHomeFocused.current) return;
    wasHomeFocused.current = true;

    let alive = true;
    loadUnitsSnapshot()
      .then(({ profile, calendar }) => {
        if (!alive) return;
        const nextUnit = applyAcademicProfile(profile, calendar);
        if (nextUnit !== currentUnit) {
          setCurrentUnit(nextUnit);
          void loadPosts(nextUnit, true, '');
        }
      })
      .catch(() => undefined);

    return () => {
      alive = false;
    };
  }, [homeIsFocused]);

  // Closing the picker returns it to the unit list of the semester being viewed.
  useEffect(() => {
    if (isUnitPickerVisible) return;
    setPickerView('units');
    setPickerYear(null);
    const { period } = resolveActiveUnit(unitPeriods, currentUnit);
    if (period) {
      setViewingPeriodKey(period.key);
      setAvailableUnits(period.units);
    }
  }, [isUnitPickerVisible]);

  // Open a discussion notification only after the academic feed has initialized.
  useEffect(() => {
    const request = route?.params?.openDiscussion;
    if (!request || isLoadingPosts || !user?.id) return;

    const postId = typeof request.postId === 'string' ? request.postId : '';
    const discussionId = typeof request.discussionId === 'string' ? request.discussionId : '';
    const discussionKind = request.discussionKind;
    const parentDiscussionId =
      typeof request.parentDiscussionId === 'string'
        ? request.parentDiscussionId
        : undefined;

    if (
      !/^[a-f0-9]{24}$/i.test(postId) ||
      !/^[a-f0-9]{24}$/i.test(discussionId) ||
      (discussionKind !== 'comment' && discussionKind !== 'challenge') ||
      (parentDiscussionId && !/^[a-f0-9]{24}$/i.test(parentDiscussionId))
    ) {
      navigation.setParams({ openDiscussion: undefined });
      Alert.alert('Discussion unavailable', 'This notification link is invalid.');
      return;
    }

    const processingKey = `${postId}:${discussionId}:${discussionKind}:${parentDiscussionId || ''}`;
    if (processedDiscussionRouteRef.current === processingKey) return;

    processedDiscussionRouteRef.current = processingKey;
    navigation.setParams({ openDiscussion: undefined });

    void (async () => {
      try {
        const postDto = await fetchPostById(postId);
        const post = mapPostDto(postDto);

        setPosts(previous => [
          post,
          ...previous.filter(item => item.id !== post.id),
        ]);

        setActiveModal({
          type: discussionKind === 'challenge' ? 'challenges' : 'comments',
          postId,
          targetDiscussionId: discussionId,
          ...(parentDiscussionId ? { parentDiscussionId } : {}),
        });
        processedDiscussionRouteRef.current = null;
      } catch (error: any) {
        processedDiscussionRouteRef.current = null;
        Alert.alert(
          'Discussion unavailable',
          error?.response?.data?.message ||
            'This post may have been removed, or you may no longer have access to it.'
        );
      }
    })();
  }, [route?.params?.openDiscussion, isLoadingPosts, user?.id, navigation]);

  // Open a post that was shared through a Student Centre link.
  const sharedPostRouteRef = useRef<string | null>(null);
  useEffect(() => {
    const sharedPostId = (route?.params as any)?.postId;
    if (typeof sharedPostId !== 'string' || isLoadingPosts || !user?.id) return;

    navigation.setParams({ postId: undefined } as any);

    if (!/^[a-f0-9]{24}$/i.test(sharedPostId)) {
      Alert.alert('Post unavailable', 'This link is invalid.');
      return;
    }
    if (sharedPostRouteRef.current === sharedPostId) return;
    sharedPostRouteRef.current = sharedPostId;

    void (async () => {
      try {
        const post = mapPostDto(await fetchPostById(sharedPostId));
        setPosts(previous => [post, ...previous.filter(item => item.id !== post.id)]);
        setSelectedPostDetail(post);
      } catch (error: any) {
        Alert.alert(
          'Post unavailable',
          error?.response?.data?.message ||
            'This post may have been removed, or you may not have access to it.'
        );
      } finally {
        sharedPostRouteRef.current = null;
      }
    })();
  }, [(route?.params as any)?.postId, isLoadingPosts, user?.id, navigation]);

  // Home carousel shows accessible upcoming and ongoing events only.
  useEffect(() => {
    let active = true;

    const loadHomeEvents = async () => {
      setHomeEventsLoading(true);

      try {
        const uniqueUnits = [...new Set(availableUnits.filter((unit) => unit.trim()))];

        const [personalResults, unitResults] = await Promise.all([
          Promise.allSettled([fetchEvents('personal')]),
          Promise.allSettled(
            uniqueUnits.map((unit) => fetchEvents('unit', unit))
          ),
        ]);

        const uniqueEvents = new Map<string, EventDto>();

        personalResults.forEach((result) => {
          if (result.status !== 'fulfilled') return;
          result.value.forEach((event) => uniqueEvents.set(event._id, event));
        });

        unitResults.forEach((result) => {
          if (result.status !== 'fulfilled') return;
          result.value.forEach((event) => uniqueEvents.set(event._id, event));
        });

        const visibleEvents = [...uniqueEvents.values()]
          .filter((event) => event.status === 'active')
          .map((event) =>
            mapEventDtoToItem(
              event,
              event.scope === 'personal' && event.isOwner
                ? 'personal'
                : 'general'
            )
          )
          .filter((event) => event.status === 'View' || event.status === 'Ongoing')
          .sort((a, b) => (a.sortAt || 0) - (b.sortAt || 0));

        if (active) setHomeEvents(visibleEvents);
      } catch {
        if (active) setHomeEvents([]);
      } finally {
        if (active) setHomeEventsLoading(false);
      }
    };

    void loadHomeEvents();

    return () => {
      active = false;
    };
  }, [availableUnits]);

  const renderPeriodChoices = () => {
    const groups = groupPeriodsByYear(unitPeriods);

    if (pickerView === 'years') {
      return groups.map((group) => (
        <TouchableOpacity
          key={group.yearLabel}
          style={styles.unitPickerRow}
          onPress={() => {
            setPickerYear(group.yearLabel);
            setPickerView('semesters');
          }}
          accessibilityRole="button"
        >
          <Text
            style={[
              styles.unitPickerText,
              group.periods.some((period) => period.key === viewingPeriodKey) && styles.unitPickerTextActive,
            ]}
          >
            {group.yearLabel}
          </Text>
          <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
        </TouchableOpacity>
      ));
    }

    const group = groups.find((item) => item.yearLabel === pickerYear);
    return (group ? group.periods : []).map((period) => (
      <TouchableOpacity
        key={period.key}
        style={styles.unitPickerRow}
        onPress={() => {
          setViewingPeriodKey(period.key);
          setAvailableUnits(period.units);
          setPickerView('units');
        }}
        accessibilityRole="button"
      >
        <Text style={[styles.unitPickerText, period.key === viewingPeriodKey && styles.unitPickerTextActive]}>
          {semesterLabel(period)}
        </Text>
        {period.key === viewingPeriodKey ? (
          <Ionicons name="checkmark-circle" size={20} color={colors.primaryDark} />
        ) : (
          <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
        )}
      </TouchableOpacity>
    ));
  };

  const handleChangeUnit = async (unit: string) => {
    if (isChangingUnit || unit === currentUnit) {
      setIsUnitPickerVisible(false);
      return;
    }
    setIsChangingUnit(true);
    try {
      const profile = await updateActiveUnit(unit);
      setCurrentUnit(profile.activeUnit);
      setIsUnitPickerVisible(false);
      setSearchQuery('');
      setActiveSearchQuery('');
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      await loadPosts(profile.activeUnit, true, '');
    } catch {
      Alert.alert('Unable to change course', 'Please check your connection and try again.');
    } finally {
      setIsChangingUnit(false);
    }
  };

  const shareCourseSetup = async () => {
    if (!courseShareCode) return;
    try {
      await Share.share({ message: `Use my Student Centre course setup code: ${courseShareCode}` });
    } catch {
      Alert.alert('Unable to share code', 'Please try again.');
    }
  };

  const scrollToTop = useCallback(() => {
    scrollViewRef.current?.scrollTo({ y: 0, animated: true });
  }, []);

  // Exposing refresh and scroll functions to parent navigator via ref
  useImperativeHandle(ref, () => ({
    triggerRefresh: () => {
      scrollToTop();
      onRefresh();
    },
    scrollToTop,
  }));

  useEffect(() => {
    const parseAndNavigateUrl = (url: string) => {
      const match = url.match(/\/posts\/([a-zA-Z0-9_-]+)/);
      if (match && match[1]) {
        const postId = match[1];
        setHighlightedPostId(postId);
        setTimeout(() => setHighlightedPostId(null), 3000);
      }
    };

    const handleDeepLink = (event: { url: string }) => {
      parseAndNavigateUrl(event.url);
    };

    Linking.getInitialURL().then((url) => {
      if (url) {
        parseAndNavigateUrl(url);
      }
    });

    const subscription = Linking.addEventListener('url', handleDeepLink);
    return () => {
      subscription.remove();
    };
  }, []);

  const handleCreateOrUpdatePost = async (
    text: string,
    mediaUri?: string,
    backgroundStyle?: string,
    documentUri?: string,
    documentFileName?: string,
    removeDocument = false
  ): Promise<void> => {
    if (editingPost) {
      const updatedPost = await updateUnitPost(
        editingPost.id,
        editingPost.courseUnit,
        text,
        mediaUri,
        Boolean(editingPost.mediaUri && !mediaUri),
        backgroundStyle,
        documentUri,
        documentFileName,
        removeDocument
      );
      setPosts((previous) => previous.map((post) => post.id === updatedPost.id ? {
        ...post,
        text: updatedPost.text,
        backgroundStyle: updatedPost.backgroundStyle || undefined,
        mediaUri: updatedPost.mediaUri || undefined,
        mediaType: updatedPost.mediaType,
        documentUri: updatedPost.documentUri || undefined,
        documentFileName: updatedPost.documentFileName || undefined,
        documentExtension: updatedPost.documentExtension || undefined,
        subtitle: formatPostTimestamp(updatedPost.updatedAt),
      } : post));
    } else {
      const createdPost = await createUnitPost(
        currentUnit, text, mediaUri, backgroundStyle, documentUri, documentFileName
      );
      const newPost: Post = {
        id: createdPost.id,
        authorId: createdPost.author.id,
        courseUnit: createdPost.courseUnit,
        author: createdPost.author.displayName || user?.displayName || 'You',
        avatarUrl: createdPost.author.avatarUrl || '',
        authorQuote: createdPost.author.quote || '',
        subtitle: formatPostTimestamp(createdPost.createdAt),
        text: createdPost.text,
        backgroundStyle: createdPost.backgroundStyle || undefined,
        mediaUri: createdPost.mediaUri || undefined,
        mediaType: createdPost.mediaType,
        documentUri: createdPost.documentUri || undefined,
        documentFileName: createdPost.documentFileName || undefined,
        documentExtension: createdPost.documentExtension || undefined,
        commentsCount: createdPost.commentsCount,
        challengesCount: createdPost.challengesCount,
      };
      setPosts((previous) => [newPost, ...previous]);
      setPostComments((previous) => ({ ...previous, [newPost.id]: [] }));
      setPostChallenges((previous) => ({ ...previous, [newPost.id]: [] }));
    }
  };

  const handleDeletePost = (postId: string) => {
    Alert.alert('Delete post', 'Are you sure you want to delete this post?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteUnitPost(postId);
            setPosts((previous) => previous.filter((post) => post.id !== postId));
          } catch (error: any) {
            Alert.alert('Unable to delete post', error?.response?.data?.message || 'Please try again.');
          }
        },
      },
    ]);
  };

  const handleShare = async (postId: string, author: string) => {
    try {
      const shareBase = (process.env.EXPO_PUBLIC_API_URL || 'https://student-centre-api.brilliant-blaise-stephen.workers.dev').replace(/\/$/, '');
      const shareUrl = `${shareBase}/p/${postId}`;
      await Share.share({
        message: `Check out this post by ${author} on Student Centre:\n${shareUrl}`,
        title: `Students Centre - ${author}'s Post`,
      });
    } catch (error: any) {
      Alert.alert('Error', error.message);
    }
  };

  const handleSearchSubmit = () => {
    Keyboard.dismiss();
    const submittedSearch = searchQuery.trim();
    setActiveSearchQuery(submittedSearch);
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    void loadPosts(currentUnit, true, submittedSearch);
  };

  return (
    <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
      <View style={styles.container}>
        {/* Sticky Active Unit and Search Bar Section */}
        <View style={styles.unitSearchContainer}>
          <TouchableOpacity
            style={styles.activeUnitButton}
            onPress={() => availableUnits.length > 0 && setIsUnitPickerVisible(true)}
            disabled={availableUnits.length === 0}
            accessibilityRole="button"
            accessibilityLabel={availableUnits.length > 0 ? `Change active course. Current course: ${currentUnit}` : `Active course: ${currentUnit}`}
          >
            <Text style={styles.activeUnitText} numberOfLines={1}>{currentUnit || 'Course units'}</Text>
            <Ionicons name="chevron-down" size={18} color={colors.primaryDark} />
          </TouchableOpacity>
          <View style={styles.searchBarWrapper}>
            <TextInput
              style={styles.unitSearchInput}
              placeholder={`Search ${currentUnit}`}
              placeholderTextColor="#777"
              value={searchQuery}
              onChangeText={setSearchQuery}
              onSubmitEditing={handleSearchSubmit}
              returnKeyType="search"
            />
            <TouchableOpacity onPress={handleSearchSubmit} style={styles.searchIconBtn}>
              <Ionicons name="search" size={20} color="#555" />
            </TouchableOpacity>
          </View>
        </View>

        <Modal
          visible={isUnitPickerVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setIsUnitPickerVisible(false)}
        >
          <TouchableWithoutFeedback onPress={() => setIsUnitPickerVisible(false)}>
            <View style={styles.unitPickerOverlay}>
              <TouchableWithoutFeedback>
                <View style={styles.unitPickerCard}>
                  <Text style={styles.unitPickerTitle}>
                    {pickerView === 'years'
                      ? 'Choose a year of study'
                      : pickerView === 'semesters'
                        ? pickerYear || 'Choose a semester'
                        : 'Choose a course unit'}
                  </Text>
                  {pickerView !== 'units' ? (
                    <TouchableOpacity
                      style={styles.shareCourseCodeButton}
                      onPress={() => setPickerView(pickerView === 'semesters' ? 'years' : 'units')}
                      accessibilityRole="button"
                    >
                      <Ionicons name="arrow-back" size={18} color={colors.primaryDark} />
                      <Text style={styles.unitPickerCancelText}>Back</Text>
                    </TouchableOpacity>
                  ) : null}
                  {isChangingUnit ? <Text style={styles.unitPickerStatus}>Saving your choice…</Text> : null}
                  <ScrollView style={styles.unitPickerList}>
                    {pickerView !== 'units' ? renderPeriodChoices() : null}
                    {(pickerView === 'units' ? availableUnits : []).map((unit) => (
                      <TouchableOpacity
                        key={unit}
                        style={styles.unitPickerRow}
                        onPress={() => handleChangeUnit(unit)}
                        disabled={isChangingUnit}
                        accessibilityRole="button"
                        accessibilityState={{ selected: unit === currentUnit, disabled: isChangingUnit }}
                      >
                        <Text style={[styles.unitPickerText, unit === currentUnit && styles.unitPickerTextActive]}>{unit}</Text>
                        {unit === currentUnit ? <Ionicons name="checkmark-circle" size={20} color={colors.primaryDark} /> : null}
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                  {courseShareCode ? (
                    <TouchableOpacity style={styles.shareCourseCodeButton} onPress={shareCourseSetup}>
                      <Ionicons name="share-social-outline" size={18} color={colors.primaryDark} />
                      <Text style={styles.unitPickerCancelText}>Share course setup code</Text>
                    </TouchableOpacity>
                  ) : null}
                  {pickerView === 'units' && unitPeriods.some((period) => !period.isCurrent) ? (
                    <TouchableOpacity
                      style={styles.shareCourseCodeButton}
                      onPress={() => setPickerView('years')}
                      accessibilityRole="button"
                    >
                      <Ionicons name="albums-outline" size={18} color={colors.primaryDark} />
                      <Text style={styles.unitPickerCancelText}>More Units</Text>
                    </TouchableOpacity>
                  ) : null}
                  {pickerView === 'units' && needsNewUnits ? (
                    <TouchableOpacity
                      style={styles.shareCourseCodeButton}
                      onPress={() => {
                        setIsUnitPickerVisible(false);
                        homeNavigation.navigate('Settings');
                      }}
                      accessibilityRole="button"
                    >
                      <Ionicons name="add-circle-outline" size={18} color={colors.primaryDark} />
                      <Text style={styles.unitPickerCancelText}>
                        {semesterActive ? 'Add This Semester’s Units' : 'Add Next Semester’s Units'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity style={styles.unitPickerCancel} onPress={() => setIsUnitPickerVisible(false)} disabled={isChangingUnit}>
                    <Text style={styles.unitPickerCancelText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </TouchableWithoutFeedback>
            </View>
          </TouchableWithoutFeedback>
        </Modal>

        {/* Main Posts Feed with ScrollView containing Events Slider */}
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={250}
          onScroll={({ nativeEvent }) => {
            const distanceToBottom = nativeEvent.contentSize.height - (
              nativeEvent.contentOffset.y + nativeEvent.layoutMeasurement.height
            );
            if (distanceToBottom < 450) void loadMorePosts();
          }}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#2e7d32" />
          }
        >
          {/* Top Events Slider placed inside scrolling content */}
          <View style={styles.storiesContainer}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storiesScroll}>
              {homeEvents.map((event) => (
                <TouchableOpacity
                  key={event.id}
                  activeOpacity={0.9}
                  style={styles.storyCard}
                  onPress={() => {
                    setSelectedEventItem(event);
                    setEventModalVisible(true);
                  }}
                >
                  {event.thumbnail ? (
                    <Image source={{ uri: event.thumbnail }} style={styles.storyBgImage} />
                  ) : (
                    <View style={[styles.storyBgImage, { backgroundColor: '#2e7d32', justifyContent: 'center', alignItems: 'center', padding: 8 }]}>
                      <Text style={styles.storyTextBanner}>{event.title}</Text>
                    </View>
                  )}
                  <View style={styles.storyOverlayQuarter}>
                    <Text style={styles.storyTextBanner} numberOfLines={2}>{event.title}</Text>
                  </View>
                </TouchableOpacity>
              ))}

              {!homeEventsLoading && homeEvents.length === 0 ? (
                <TouchableOpacity
                  activeOpacity={0.85}
                  style={[styles.storyCard, { backgroundColor: '#2e7d32' }]}
                  onPress={() => navigation.navigate('LiveEventsTab', { openCreateEvent: true })}
                  accessibilityRole="button"
                  accessibilityLabel="Create a new event"
                >
                  <View style={[styles.storyBgImage, { backgroundColor: '#2e7d32' }]} />
                  <View style={styles.storyOverlayHalf}>
                    <Ionicons name="add-circle-outline" size={30} color="#fff" />
                    <Text style={styles.storyTextBanner}>New Event</Text>
                  </View>
                </TouchableOpacity>
              ) : null}

              {homeEventsLoading && homeEvents.length === 0 ? (
                <View style={[styles.storyCard, { justifyContent: 'center', alignItems: 'center', backgroundColor: '#e8f5e9' }]}>
                  <ActivityIndicator size="small" color={colors.primary} />
                </View>
              ) : null}
            </ScrollView>
          </View>

          {isLoadingPosts && posts.length === 0 ? (
            <View style={styles.feedStatus}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.feedStatusText}>Loading posts for {currentUnit || 'your course'}…</Text>
            </View>
          ) : null}

          {!isLoadingPosts && feedError ? (
            <View style={styles.feedStatus}>
              <Text style={styles.feedStatusText}>{feedError}</Text>
              <TouchableOpacity onPress={onRefresh} accessibilityRole="button">
                <Text style={styles.feedRetryText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {!isLoadingPosts && !feedError && posts.length === 0 ? (
            <View style={styles.feedStatus}>
              <Ionicons name="chatbubbles-outline" size={34} color={colors.textSecondary} />
              <Text style={styles.feedEmptyTitle}>
                {activeSearchQuery
                  ? `No matching posts found`
                  : `No posts in ${currentUnit} yet`}
              </Text>
              <Text style={styles.feedStatusText}>
                {activeSearchQuery
                  ? 'Try another search term.'
                  : 'Be the first to share something with this course unit.'}
              </Text>
            </View>
          ) : null}

          {posts.map((post) => {
            const isHighlighted = highlightedPostId === post.id;
            const currentComments = postComments[post.id] || [];
            const currentChallenges = postChallenges[post.id] || [];
            const isCurrentUser = post.authorId === user?.id;

            return (
              <TouchableOpacity
                key={post.id}
                activeOpacity={0.95}
                onPress={() => setSelectedPostDetail(post)}
                style={[
                  styles.postCard, 
                  isHighlighted && styles.highlightedPostCard
                ]}
              >
                <View style={styles.postHeaderRow}>
                  <TouchableOpacity
                    style={styles.authorAvatarPlaceholder}
                    onPress={(e) => {
                      e.stopPropagation();
                      if (post.authorId) navigation.navigate('UserProfile', { userId: post.authorId });
                    }}
                    disabled={!post.authorId}
                  >
                    <Text style={styles.avatarInitials}>
                      {post.author.trim().split(/\s+/).map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                    </Text>
                    {post.avatarUrl ? (
                      <AuthenticatedImage uri={post.avatarUrl} style={styles.postAuthorAvatarImage} resizeMode="cover" />
                    ) : null}
                  </TouchableOpacity>
                  <View style={styles.postHeaderTextContainer}>
                    <TouchableOpacity
                      onPress={(e) => {
                        e.stopPropagation();
                        if (post.authorId) navigation.navigate('UserProfile', { userId: post.authorId });
                      }}
                      disabled={!post.authorId}
                    >
                      <Text style={styles.postAuthor}>{post.author}</Text>
                    </TouchableOpacity>
                    <View style={styles.postSubtitleRow}>
                {post.authorQuote ? (
                  <>
                    <Text
                      style={styles.postQuote}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                    >
                      {post.authorQuote}
                    </Text>
                    <Text style={styles.postSubtitle}> <Text style={styles.postSubtitleDot}>·</Text> </Text>
                  </>
                ) : null}
                <Text style={styles.postSubtitle} numberOfLines={1}>
                  {post.subtitle}
                </Text>
              </View>
                  </View>
                  {isCurrentUser && (
                    <TouchableOpacity
                      style={styles.postOptionsBtn}
                      onPress={(e) => {
                        e.stopPropagation();
                        setSelectedPostForAction(post);
                        setPostActionSheetVisible(true);
                      }}
                    >
                      <Ionicons name="ellipsis-horizontal" size={20} color="#555" />
                    </TouchableOpacity>
                  )}
                </View>

                {post.text ? (
                  <PostBackgroundText
                    text={post.text}
                    backgroundStyle={post.backgroundStyle}
                    hasDocument={Boolean(post.documentUri)}
                    onOpenDocument={() => {
                      if (!post.documentUri) return;
                      setDocumentViewerSource({
                        uri: post.documentUri,
                        name: post.documentFileName,
                        extension: post.documentExtension,
                        download: {
                          resourceId: `post-document:${post.id}`,
                          courseUnit: currentUnit,
                        },
                      });
                      setDocumentViewerVisible(true);
                    }}
                  />
                ) : post.documentUri ? (
                  <TouchableOpacity
                    style={styles.openDocumentButtonStandalone}
                    onPress={() => {
                      setDocumentViewerSource({
                        uri: post.documentUri!,
                        name: post.documentFileName,
                        extension: post.documentExtension,
                        download: {
                          resourceId: `post-document:${post.id}`,
                          courseUnit: currentUnit,
                        },
                      });
                      setDocumentViewerVisible(true);
                    }}
                  >
                    <Ionicons name="document-text-outline" size={17} color="#fff" />
                    <Text style={styles.openDocumentButtonText}>Open Document</Text>
                  </TouchableOpacity>
                ) : null}
                
                {post.mediaUri && (post.mediaType === 'video' ? (
                  <Video source={{ uri: post.mediaUri }} style={styles.postImage} resizeMode={ResizeMode.COVER} useNativeControls />
                ) : (
                  <Image source={{ uri: post.mediaUri }} style={styles.postImage} />
                ))}

                <View style={styles.postFooter}>
                  <TouchableOpacity
                    style={styles.footerActionButton}
                    onPress={(e) => {
                      e.stopPropagation();
                      setActiveModal({ type: 'comments', postId: post.id });
                    }}
                  >
                    <Ionicons name="chatbubble-outline" size={18} color="#2e7d32" />
                    <Text style={styles.footerActionLabel}>Comment</Text>
                    {post.commentsCount > 0 && (
                      <Text style={styles.badgeText}>{post.commentsCount}</Text>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.footerActionButton}
                    onPress={(e) => {
                      e.stopPropagation();
                      handleShare(post.id, post.author);
                    }}
                  >
                    <Ionicons name="share-social-outline" size={18} color="#2e7d32" />
                    <Text style={styles.footerActionLabel}>Share</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.footerActionButton}
                    onPress={(e) => {
                      e.stopPropagation();
                      setActiveModal({ type: 'challenges', postId: post.id });
                    }}
                  >
                    <Ionicons name="help-circle-outline" size={18} color="#2e7d32" />
                    <Text style={styles.footerActionLabel}>Challenge</Text>
                    {post.challengesCount > 0 && (
                      <Text style={styles.badgeText}>{post.challengesCount}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>
            );
          })}
          {isLoadingMorePosts ? (
            <View style={styles.feedLoadingMore}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.feedStatusText}>Loading more posts…</Text>
            </View>
          ) : null}
        </ScrollView>

        <TouchableOpacity
          style={styles.floatingCreateBtn}
          onPress={() => {
            setEditingPost(null);
            setIsCreateModalVisible(true);
          }}
        >
          <Ionicons name="add" size={28} color="#fff" />
        </TouchableOpacity>

        {isCreateModalVisible && (
          <View style={styles.absoluteModalContainer}>
            <CreatePostScreen
              onClose={() => {
                setIsCreateModalVisible(false);
                setEditingPost(null);
              }}
              onSubmit={handleCreateOrUpdatePost}
              onPreviewDocument={(uri, name, extension) => {
                setDocumentViewerSource({
                  uri,
                  name,
                  extension,
                              });
                setDocumentViewerVisible(true);
              }}
              initialText={editingPost?.text || ''}
              initialMediaUri={editingPost?.mediaUri || ''}
              initialBackgroundStyle={editingPost?.backgroundStyle || ''}
              initialDocumentUri={editingPost?.documentUri || ''}
              initialDocumentFileName={editingPost?.documentFileName || ''}
              initialDocumentExtension={editingPost?.documentExtension || ''}
              isEditing={!!editingPost}
            />
          </View>
        )}

        {activeModal && (
          <CommentsModal
            visible={true}
            onClose={() => setActiveModal(null)}
            title={activeModal.type === 'comments' ? 'Comments' : 'Challenges'}
            postId={activeModal.postId}
            kind={activeModal.type === 'comments' ? 'comment' : 'challenge'}
            currentUserId={user?.id || ''}
            navigation={navigation}
            targetDiscussionId={activeModal.targetDiscussionId}
            parentDiscussionId={activeModal.parentDiscussionId}
            initialData={activeModal.type === 'comments' ? postComments[activeModal.postId] : postChallenges[activeModal.postId]}
            onDataChange={(updated) => {
              const postId = activeModal.postId;
              if (activeModal.type === 'comments') {
                setPostComments(prev => ({ ...prev, [postId]: updated }));
              } else {
                setPostChallenges(prev => ({ ...prev, [postId]: updated }));
              }
            }}
            onCountChange={(delta) => {
              const postId = activeModal.postId;
              if (activeModal.type === 'comments') {
                setPosts(prev => prev.map(p =>
                  p.id === postId
                    ? { ...p, commentsCount: Math.max(0, (p.commentsCount || 0) + delta) }
                    : p
                ));
              } else {
                setPosts(prev => prev.map(p =>
                  p.id === postId
                    ? { ...p, challengesCount: Math.max(0, (p.challengesCount || 0) + delta) }
                    : p
                ));
              }
            }}
          />
        )}

        <PostDetailModal
          navigation={navigation}
          visible={!!selectedPostDetail}
          onClose={() => setSelectedPostDetail(null)}
          post={selectedPostDetail}
          comments={selectedPostDetail ? postComments[selectedPostDetail.id] || [] : []}
          challenges={selectedPostDetail ? postChallenges[selectedPostDetail.id] || [] : []}
          onOpenComments={() => {
            if (selectedPostDetail) {
              const postId = selectedPostDetail.id;
              setSelectedPostDetail(null);
              setActiveModal({ type: 'comments', postId });
            }
          }}
          onOpenChallenges={() => {
            if (selectedPostDetail) {
              const postId = selectedPostDetail.id;
              setSelectedPostDetail(null);
              setActiveModal({ type: 'challenges', postId });
            }
          }}
          onShare={() => {
            if (selectedPostDetail) {
              handleShare(selectedPostDetail.id, selectedPostDetail.author);
            }
          }}
        />

        <DocumentViewer
          visible={documentViewerVisible}
          sourceUri={documentViewerSource?.uri || ''}
          fileName={documentViewerSource?.name}
          extension={documentViewerSource?.extension}
          onClose={() => {
            setDocumentViewerVisible(false);
            setDocumentViewerSource(null);
          }}
          onDownload={
            documentViewerSource?.download && user?.id
              ? async () => {
                  if (!user?.id || !documentViewerSource?.download) return;

                  const source = documentViewerSource;
                  const download = source.download;
                  if (!download) return;
                  const extension = (source.extension || '').toLowerCase();
                  const mimeType =
                    extension === 'pdf'
                      ? 'application/pdf'
                      : extension === 'docx'
                        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                        : 'text/plain';

                  await savePostDocumentOffline(
                    user.id,
                    {
                      resourceId: download.resourceId,
                      title: source.name || 'Document',
                      courseUnit: download.courseUnit,
                      fileName: source.name || `document.${extension || 'pdf'}`,
                      mimeType,
                      fileSize: 0,
                      type: 'document',
                    },
                    source.uri
                  );

                  return `${source.name || 'Document'} downloaded successfully`;
                }
              : undefined
          }
        />

        <EventDetailModal
          visible={eventModalVisible}
          onClose={() => setEventModalVisible(false)}
          selectedEvent={selectedEventItem}
          navigation={navigation}
        />

        <Modal visible={postActionSheetVisible} transparent={true} animationType="fade" onRequestClose={() => setPostActionSheetVisible(false)}>
          <TouchableOpacity style={styles.actionSheetOverlay} activeOpacity={1} onPress={() => setPostActionSheetVisible(false)}>
            <View style={styles.actionSheetContent}>
              <View style={styles.grabberHandle} />
              <TouchableOpacity
                style={styles.actionRow}
                onPress={() => {
                  setPostActionSheetVisible(false);
                  if (selectedPostForAction) {
                    setEditingPost(selectedPostForAction);
                    setIsCreateModalVisible(true);
                  }
                }}
              >
                <Ionicons name="pencil-outline" size={20} color="#333" />
                <Text style={styles.actionText}>Edit Post</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.actionRow}
                onPress={() => {
                  setPostActionSheetVisible(false);
                  if (selectedPostForAction) {
                    handleDeletePost(selectedPostForAction.id);
                  }
                }}
              >
                <Ionicons name="trash-outline" size={20} color="#d32f2f" />
                <Text style={[styles.actionText, { color: '#d32f2f' }]}>Delete Post</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </Modal>
      </View>
    </TouchableWithoutFeedback>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#e8f5e9',
  },
  headerBarContainer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
    backgroundColor: '#e8f5e9',
  },
  headerLogoText: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#1b5e20',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#c8e6c9',
    backgroundColor: '#e8f5e9',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#1b5e20',
  },
  createPostHeader: {
    justifyContent: 'center',
  },
  createPostActions: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 0,
    gap: 12,
    borderBottomWidth: 2, borderBottomColor: colors.border, 
    backgroundColor: '#e8f5e9',
  },
  createPostActionButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  discardActionButton: {
    backgroundColor: '#ffffff',
  },
  submitActionButton: {
    backgroundColor: '#129957',
  },
  discardActionText: {
    color: '#526456',
    fontSize: 16,
    fontWeight: 'bold',
  },
  addButton: {
    backgroundColor: '#2e7d32',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 4,
  },
  addButtonText: {
    color: '#fff',
    fontWeight: 'bold',
  },
  discardButtonText: {
    color: '#d32f2f',
    fontWeight: '800',
    fontSize: 14,
  },
  storiesContainer: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#c8e6c9',
  },
  storiesScroll: {
    paddingHorizontal: 16,
  },
  storyCard: {
    width: 110,
    height: 135,
    borderRadius: 12,
    backgroundColor: '#111',
    marginRight: 12,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    elevation: 2,
  },
  storyBgImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
    position: 'absolute',
  },
  storyOverlayQuarter: {
    height: '25%',
    width: '100%',
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  storyOverlayHalf: {
    position: 'absolute',
    bottom: 0,
    height: '50%',
    width: '100%',
    backgroundColor: 'rgba(0,0,0,0.48)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  storyTextBanner: {
    color: '#fff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  unitSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    height: 64,
    backgroundColor: '#d8f3dc',
    borderBottomWidth: 1,
    borderBottomColor: '#c8e6c9',
    zIndex: 10,
  },
  activeUnitText: {
    fontSize: 19,
    fontWeight: 'bold',
    color: '#1b5e20',
  },
  activeUnitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '45%',
  },
  feedStatus: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 36,
    gap: 10,
  },
  feedStatusText: {
    color: colors.textSecondary,
    fontSize: 15,
    textAlign: 'center',
  },
  feedEmptyTitle: {
    color: colors.textPrimary,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  feedRetryText: {
    color: colors.primaryDark,
    fontSize: 15,
    fontWeight: '700',
  },
  feedLoadingMore: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 18,
    gap: 8,
  },
  unitPickerOverlay: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    backgroundColor: 'rgba(0,0,0,0.42)',
  },
  unitPickerCard: {
    maxHeight: '75%',
    padding: 18,
    borderRadius: 16,
    backgroundColor: colors.background,
  },
  unitPickerTitle: { color: colors.textPrimary, fontSize: 19, fontWeight: '700', marginBottom: 10 },
  unitPickerStatus: { color: colors.textSecondary, marginBottom: 8 },
  unitPickerList: { flexShrink: 1 },
  unitPickerRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 10 },
  unitPickerText: { flex: 1, color: colors.textPrimary, fontSize: 15 },
  unitPickerTextActive: { color: colors.primaryDark, fontWeight: '700' },
  shareCourseCodeButton: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 8, padding: 10, marginTop: 8 },
  unitPickerCancel: { alignSelf: 'flex-end', padding: 10, marginTop: 4 },
  unitPickerCancelText: { color: colors.primaryDark, fontWeight: '700' },
  searchBarWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f2f4f3',
    borderRadius: 22,
    paddingHorizontal: 12,
    height: 42,
    marginLeft: 16,
  },
  searchIconBtn: {
    padding: 4,
  },
  unitSearchInput: {
    flex: 1,
    fontSize: 15,
    color: '#333',
    padding: 0,
  },
  scrollContent: {
    padding: 0,
    paddingBottom: 80,
  },
  createPostScrollContent: {
    flexGrow: 1,
    paddingBottom: 0,
  },
  createPostTextContent: {
    flex: 1,
  },
  initialTextInput: {
    flex: 1,
    minHeight: 150,
    textAlignVertical: 'top',
    fontSize: 16,
    color: '#333',
    padding: 14,
  },
  composerTextPreview: {
    flex: 1,
    minHeight: 220,
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: '#fff',
  },
  backgroundPaletteLabel: {
    fontSize: 13,
    color: '#555',
    fontWeight: '600',
    marginTop: 'auto',
    marginBottom: 7,
    paddingHorizontal: 4,
  },
  backgroundPaletteScroll: {
    height: 50,
    flexGrow: 0,
    flexShrink: 0,
  },
  backgroundPalette: {
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingBottom: 8,
    gap: 10,
  },
  backgroundSwatch: {
    width: 34,
    height: 34,
    borderRadius: 17,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
    padding: 2,
  },
  backgroundSwatchSelected: {
    borderColor: '#129A51',
  },
  backgroundSwatchFill: {
    flex: 1,
    borderRadius: 14,
  },
  noBackgroundSwatch: {
    backgroundColor: '#f1f1f1',
    alignItems: 'center',
    justifyContent: 'center',
  },

  previewContainer: {
    marginBottom: 16,
  },
  mediaPreviewWrapper: {
    height: 180,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#d0e1d4',
    marginBottom: 12,
    position: 'relative',
  },
  mediaPreview: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  removeMedia: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: '#fff',
    borderRadius: 14,
  },
  captionInput: {
    minHeight: 80,
    textAlignVertical: 'top',
    fontSize: 15,
    color: '#333',
    backgroundColor: '#fff',
    padding: 10,
    borderRadius: 8,
  },
  mediaPickerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 28,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#c8e6c9',
    backgroundColor: '#e8f5e9',
  },
  mediaPickerOption: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  mediaPickerText: {
    marginLeft: 10,
    fontSize: 15,
    color: '#2e7d32',
    fontWeight: '600',
  },
  modalRootContainer: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  keyboardAvoidingContainer: {
    width: '100%',
  },
  modalContentContainer: {
    backgroundColor: '#e8f5e9',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: 'hidden',
    width: '100%',
  },
  grabberContainer: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  grabberHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#a5d6a7',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#c8e6c9',
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#1b5e20',
  },
  commentsList: {
    flex: 1,
    padding: 16,
  },
  commentBlock: {
    marginBottom: 14,
  },
  commentRowContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  authorAvatarSmall: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#2e7d32',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
    marginTop: 2,
    overflow: 'hidden',
  },
  discussionAvatarImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  avatarInitials: {
    color: '#fff',
    fontSize: 10,
    fontWeight: 'bold',
  },
  commentBubble: {
    backgroundColor: '#c8e6c9',
    padding: 12,
    borderRadius: 12,
    maxWidth: '78%',
  },
  commentAuthor: {
    fontWeight: 'bold',
    fontSize: 13,
    color: '#1b5e20',
    marginBottom: 2,
  },
  commentText: {
    fontSize: 14,
    color: '#333',
  },
  commentImagePreview: {
    width: 200,
    height: 140,
    borderRadius: 8,
    marginTop: 8,
    resizeMode: 'cover',
  },
  repliesContainer: {
    marginLeft: 36,
    marginTop: 6,
    borderLeftWidth: 2,
    borderLeftColor: '#a5d6a7',
    paddingLeft: 10,
  },
  toggleRepliesText: {
    fontSize: 12,
    color: '#2e7d32',
    fontWeight: '600',
    marginVertical: 4,
  },
  replyItem: {
    backgroundColor: '#d0e1d4',
    padding: 8,
    borderRadius: 8,
    marginTop: 4,
  },
  replyAuthorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  replyAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#2e7d32',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 7,
    overflow: 'hidden',
  },
  replyAvatarImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  replyAuthor: {
    fontSize: 11,
    fontWeight: 'bold',
    color: '#1b5e20',
  },
  replyText: {
    fontSize: 13,
    color: '#333',
  },
  inputMediaPreviewContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 6,
    backgroundColor: '#d0e1d4',
  },
  inputMediaThumb: {
    width: 40,
    height: 40,
    borderRadius: 4,
    marginRight: 10,
  },
  inputBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#c8e6c9',
    backgroundColor: '#e8f5e9',
  },
  inputIconBtn: {
    padding: 6,
  },
  commentTextInput: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    maxHeight: 100,
    fontSize: 14,
    marginHorizontal: 8,
  },
  sendBtn: {
    padding: 8,
  },
  mediaViewerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.9)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  mediaViewerHeader: {
    position: 'absolute',
    top: 40,
    left: 20,
    right: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 10,
  },
  viewerCloseBtn: {
    padding: 8,
  },
  viewerDownloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  viewerDownloadText: {
    color: '#fff',
    marginLeft: 6,
    fontWeight: 'bold',
  },
  fullscreenMedia: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT * 0.7,
    resizeMode: 'contain',
  },
  actionSheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  actionSheetContent: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 20,
    paddingBottom: 32,
    paddingTop: 10,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 0.5,
    borderBottomColor: '#eee',
  },
  actionText: {
    fontSize: 16,
    marginLeft: 14,
    color: '#333',
    fontWeight: '500',
  },
  postCard: {
    backgroundColor: '#e8f5e9',
    borderRadius: 0,
    paddingHorizontal: 0,
    paddingVertical: 16,
    marginBottom: 0,
    borderBottomWidth: 8,
    borderBottomColor: '#d0e1d4',
  },
  highlightedPostCard: {
    backgroundColor: '#d0e1d4',
  },
  postHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
    paddingHorizontal: 16,
  },
  authorAvatarPlaceholder: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#c8e6c9',
    marginRight: 10,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  postAuthorAvatarImage: {
    position: 'absolute',
    width: '100%',
    height: '100%',
    borderRadius: 20,
  },
  postHeaderTextContainer: {
    flex: 1,
  },
  postAuthor: {
    fontWeight: 'bold',
    fontSize: 15,
    color: '#1b5e20',
  },
  postSubtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },
  postQuote: {
    maxWidth: '75%',
    flexShrink: 1,
    fontSize: 13,
    color: '#555',
  },
  postSubtitle: {
    fontSize: 13,
    color: '#555',
    flexShrink: 0,
  },
  postSubtitleDot: {
    fontWeight: '900',
  },
  postOptionsBtn: {
    padding: 4,
  },
  postText: {
    fontSize: 15,
    lineHeight: 24,
    color: '#333',
    marginBottom: 16,
    paddingHorizontal: 16,
    includeFontPadding: true,
  },
  postTextOverflow: {
    fontSize: 16,
    lineHeight: 25,
    includeFontPadding: true,
  },
  postBackgroundPreview: {
    height: 350,
    marginBottom: 16,
    paddingHorizontal: 24,
    paddingVertical: 28,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  postBackgroundWithDocument: {
    paddingBottom: 76,
  },
  openDocumentButtonOnBackground: {
    position: 'absolute',
    bottom: 18,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: colors.primary,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  postBackgroundDetail: {
    height: 280,
    marginBottom: 16,
    marginHorizontal: 0,
    paddingHorizontal: 24,
    paddingVertical: 28,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  composerDocumentPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  composerDocumentName: {
    flex: 1,
    color: colors.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  documentToast: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    color: colors.primary,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  openDocumentButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    gap: 7,
    backgroundColor: colors.primary,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
    marginTop: 12,
  },
  openDocumentButtonStandalone: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 7,
    backgroundColor: colors.primary,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  openDocumentButtonText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
  },
  postBackgroundText: {
    width: '100%',
    textAlign: 'center',
    fontWeight: '600',
    includeFontPadding: true,
    flexShrink: 1,
  },
  postImage: {
    width: '100%',
    height: 425,
    marginBottom: 12,
    resizeMode: 'cover',
  },
  postFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    paddingTop: 8,
    borderTopWidth: 0.5,
    borderTopColor: '#c8e6c9',
  },
  footerActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#d0e1d4',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
  },
  footerActionLabel: {
    marginLeft: 6,
    fontSize: 13,
    fontWeight: '600',
    color: '#1b5e20',
  },
  badgeText: {
    marginLeft: 4,
    fontSize: 12,
    fontWeight: 'bold',
    color: '#1b5e20',
  },
  floatingCreateBtn: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#2e7d32',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    zIndex: 50,
  },
  absoluteModalContainer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 100,
    backgroundColor: '#fff',
  },
  postDetailRoot: {
    flex: 1,
    backgroundColor: '#e8f5e9',
  },
  postDetailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#c8e6c9',
    backgroundColor: '#e8f5e9',
    marginTop: Platform.OS === 'ios' ? 40 : 10,
  },
  postDetailHeaderTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#1b5e20',
  },
  postDetailCloseBtn: {
    padding: 4,
  },
  postDetailScroll: {
    paddingVertical: 16,
    paddingBottom: 40,
  },
  postDetailText: {
    fontSize: 16,
    color: '#333',
    marginBottom: 14,
    paddingHorizontal: 16,
  },
  postDetailImage: {
    width: '100%',
    height: 380,
    marginBottom: 14,
    resizeMode: 'cover',
  },
});
