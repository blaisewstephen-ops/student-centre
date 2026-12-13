import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import * as NavigationBar from 'expo-navigation-bar';
import Pdf from 'react-native-pdf';
import { unzipSync, strFromU8 } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getMediaUrl, getAuthTokenForMedia, SERVER_BASE_URL } from '../../services/api';
import { colors } from '../../theme/colors';

type DocumentViewerProps = {
  visible: boolean;
  sourceUri: string;
  fileName?: string | null;
  extension?: string | null;
  mimeType?: string | null;
  onClose: () => void;
  onDownload?: () => Promise<string | void> | string | void;
  downloadUnavailableMessage?: string;
};

function decodeDocumentTitle(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export default function DocumentViewer({
  visible,
  sourceUri,
  fileName,
  extension,
  mimeType,
  onClose,
  onDownload,
  downloadUnavailableMessage,
}: DocumentViewerProps) {
  const insets = useSafeAreaInsets();
  const [documentBarsHidden, setDocumentBarsHidden] = useState(false);
  const documentTouchStart = useRef<{ x: number; y: number } | null>(null);
  const [documentTitle, setDocumentTitle] = useState('');
  const [documentKind, setDocumentKind] = useState<'pdf' | 'docx' | 'txt' | null>(null);
  const [documentUri, setDocumentUri] = useState<string | null>(null);
  const [documentText, setDocumentText] = useState('');
  const [documentParagraphs, setDocumentParagraphs] = useState<
    Array<{ text: string; heading: boolean }>
  >([]);
  const [documentLoading, setDocumentLoading] = useState(false);
  const [documentProgress, setDocumentProgress] = useState(0);
  const [documentError, setDocumentError] = useState('');
  const [documentPage, setDocumentPage] = useState(1);
  const [documentPageCount, setDocumentPageCount] = useState(0);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState('');
  const downloadNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (downloadNoticeTimer.current) {
        clearTimeout(downloadNoticeTimer.current);
      }
    };
  }, []);

  const handleDownloadPress = async () => {
    if (downloadUnavailableMessage) {
      setDownloadNotice(downloadUnavailableMessage);
      if (downloadNoticeTimer.current) {
        clearTimeout(downloadNoticeTimer.current);
      }
      downloadNoticeTimer.current = setTimeout(() => {
        setDownloadNotice('');
        downloadNoticeTimer.current = null;
      }, 3000);
      return;
    }

    if (!onDownload || downloadBusy) return;

    setDownloadBusy(true);
    try {
      const successMessage = await onDownload();
      if (typeof successMessage === 'string' && successMessage) {
        setDownloadNotice(successMessage);
        if (downloadNoticeTimer.current) {
          clearTimeout(downloadNoticeTimer.current);
        }
        downloadNoticeTimer.current = setTimeout(() => {
          setDownloadNotice('');
          downloadNoticeTimer.current = null;
        }, 3000);
      }
    } catch (error) {
      console.warn('[DocumentViewer] Save to Downloads failed:', error);
      Alert.alert(
        'Download failed',
        error instanceof Error ? error.message : 'The document could not be saved.'
      );
    } finally {
      setDownloadBusy(false);
    }
  };

  const toggleDocumentSystemBars = async () => {
    const hide = !documentBarsHidden;
    setDocumentBarsHidden(hide);
    try {
      await NavigationBar.setVisibilityAsync(hide ? 'hidden' : 'visible');
    } catch (error) {
      console.warn('[DocumentViewer] Could not toggle navigation bar:', error);
    }
  };

  const handleDocumentTouchStart = (event: any) => {
    const { pageX, pageY } = event.nativeEvent;
    documentTouchStart.current = { x: pageX, y: pageY };
  };

  const handleDocumentTouchEnd = (event: any) => {
    const start = documentTouchStart.current;
    documentTouchStart.current = null;
    if (!start) return;

    const { pageX, pageY } = event.nativeEvent;
    const moved = Math.abs(pageX - start.x) + Math.abs(pageY - start.y);
    if (moved < 12 && visible) {
      void toggleDocumentSystemBars();
    }
  };

  const closeDocumentViewer = () => {
    setDocumentBarsHidden(false);
    void NavigationBar.setVisibilityAsync('visible').catch(() => {});

    onClose();
    setDocumentUri(null);
    setDocumentText('');
    setDocumentParagraphs([]);
    setDocumentError('');
    setDocumentProgress(0);
    setDocumentPage(1);
    setDocumentPageCount(0);
  };

  const openDocumentAttachment = async (
    sourceUri: string,
    metadata: {
      name?: string | null;
      mimeType?: string | null;
      extension?: string | null;
    } = {}
  ) => {
    const fallbackName =
      sourceUri.split('/').pop()?.split('?')[0] || 'Document';
    const rawTitle = metadata.name || fallbackName;
    const title = decodeDocumentTitle(rawTitle).trim() || 'Document';
    const filenameExtension = (
      metadata.extension || title.split('.').pop() || ''
    ).replace(/^\./, '').toLowerCase();

    const mimeType = (metadata.mimeType || '')
      .split(';')[0].trim().toLowerCase();

    const mimeKind: Record<string, 'pdf' | 'docx' | 'txt'> = {
      'application/pdf': 'pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
      'text/plain': 'txt',
    };

    const extensionKind: Record<string, 'pdf' | 'docx' | 'txt'> = {
      pdf: 'pdf',
      docx: 'docx',
      txt: 'txt',
    };

    const kind = extensionKind[filenameExtension] || mimeKind[mimeType] || null;

    setDocumentTitle(title);
    setDocumentKind(kind);
    setDocumentUri(null);
    setDocumentText('');
    setDocumentParagraphs([]);
    setDocumentError('');
    setDocumentProgress(0);
    setDocumentPage(1);
    setDocumentPageCount(0);

    if (!kind) {
      setDocumentError('This document format is not supported. Please use PDF, DOCX, or TXT.');
      return;
    }

    setDocumentLoading(true);

    try {
      const isLocal = /^(file|content):\/\//i.test(sourceUri);
      let localUri = sourceUri;

      if (!isLocal) {
        const remoteUrl = getMediaUrl(sourceUri);
        if (!remoteUrl || !/^https?:\/\//i.test(remoteUrl)) {
          throw new Error('The document address is invalid.');
        }

        if (!FileSystem.cacheDirectory) {
          throw new Error('The device document cache is unavailable.');
        }

        const safeName = title.replace(/[^a-zA-Z0-9._-]/g, '_');
        const cacheName = safeName.toLowerCase().endsWith(`.${kind}`)
          ? safeName
          : `${safeName}.${kind}`;
        const destination =
          `${FileSystem.cacheDirectory}chat-document-${Date.now()}-${cacheName}`;

        // Only send app credentials to our own backend.
        // External storage providers (for example, Cloudinary) must not
        // receive the app's bearer token.
        const remoteOrigin = new URL(remoteUrl).origin;
        const backendOrigin = new URL(SERVER_BASE_URL).origin;

        console.info('[DocumentViewer] Published document target:', {
          origin: remoteOrigin,
          path: new URL(remoteUrl).pathname,
          backendOrigin,
          sameBackendOrigin: remoteOrigin === backendOrigin,
        });

        const token =
          remoteOrigin === backendOrigin
            ? await getAuthTokenForMedia()
            : null;

        const download = FileSystem.createDownloadResumable(
          remoteUrl,
          destination,
          {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          },
          (progress) => {
            if (progress.totalBytesExpectedToWrite > 0) {
              setDocumentProgress(
                Math.min(
                  100,
                  Math.round(
                    (progress.totalBytesWritten /
                      progress.totalBytesExpectedToWrite) * 100
                  )
                )
              );
            }
          }
        );

        const result = await download.downloadAsync();

        if (!result) {
          throw new Error('The download did not return a response.');
        }

        const responseHeaders = result.headers || {};
        const contentType = Object.entries(responseHeaders).find(
          ([key]) => key.toLowerCase() === 'content-type'
        )?.[1]?.split(';')[0].trim().toLowerCase() || 'unknown';

        if (result.status < 200 || result.status >= 300) {
          throw new Error(
            `Document download failed with HTTP ${result.status} (content-type: ${contentType}).`
          );
        }

        if (!result.uri) {
          throw new Error(
            `Document download returned no local file (HTTP ${result.status}).`
          );
        }

        if (
          kind === 'pdf' &&
          (contentType.includes('text/html') ||
            contentType.includes('application/json') ||
            contentType.includes('text/plain'))
        ) {
          throw new Error(
            `Expected a PDF but received ${contentType} (HTTP ${result.status}).`
          );
        }

        console.info('[DocumentViewer] Download completed:', {
          kind,
          status: result.status,
          contentType,
          hasLocalUri: Boolean(result.uri),
        });

        localUri = result.uri;
        setDocumentProgress(100);
      }

      if (kind === 'pdf') {
        setDocumentUri(localUri);
        return;
      }

      if (kind === 'txt') {
        const text = await FileSystem.readAsStringAsync(localUri, {
          encoding: FileSystem.EncodingType.UTF8,
        });

        if (!text.trim()) {
          throw new Error('This text document is empty.');
        }

        setDocumentText(text);
        return;
      }

      // DOCX is a ZIP archive containing Word document XML.
      const base64 = await FileSystem.readAsStringAsync(localUri, {
        encoding: FileSystem.EncodingType.Base64,
      });

      const alphabet =
        'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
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
        if (typeof node === 'string' || typeof node === 'number') {
          return String(node);
        }
        if (Array.isArray(node)) {
          return node.map(collectText).join('');
        }
        if (!node || typeof node !== 'object') return '';

        const textContainerKeys = new Set([
          'w:p',
          'w:r',
          'w:hyperlink',
          'w:smartTag',
          'w:sdt',
          'w:sdtContent',
          'w:ins',
          'w:customXml',
          'w:txbxContent',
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
            if (key === 'w:tab') return '\\t';
            if (key === 'w:br' || key === 'w:cr') return '\\n';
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

      setDocumentParagraphs(paragraphs);
    } catch (error: any) {
      console.error('[DocumentViewer] Failed to open document:', {
        name: error?.name,
        message: error?.message,
        error,
        kind,
      });
      setDocumentError(
        'The document could not be opened. It may be damaged or unavailable. Please try again.'
      );
    } finally {
      setDocumentLoading(false);
    }
  };

  useEffect(() => {
    if (!visible || !sourceUri) return;
    void openDocumentAttachment(sourceUri, {
      name: fileName,
      extension,
      mimeType,
    });
  }, [visible, sourceUri, fileName, extension, mimeType]);

  return (
    <>
      {/* In-App Document Viewer */}
      <Modal
        visible={visible}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={closeDocumentViewer}
      >
        <StatusBar hidden={documentBarsHidden} />
        <View
          style={styles.documentViewerContainer}
          onTouchStart={handleDocumentTouchStart}
          onTouchEnd={handleDocumentTouchEnd}
        >
          <View
            style={[
              styles.documentViewerHeader,
              { paddingTop: Math.max(insets.top, 8) },
            ]}
          >
            <TouchableOpacity
              style={styles.documentViewerClose}
              onPress={closeDocumentViewer}
              accessibilityRole="button"
              accessibilityLabel="Close document"
            >
              <Ionicons name="close" size={25} color={colors.textPrimary} />
            </TouchableOpacity>

            <View style={styles.documentViewerTitleContainer}>
              <Text style={styles.documentViewerTitle} numberOfLines={1}>
                {documentTitle}
              </Text>
              <Text style={styles.documentViewerSubtitle}>
                {documentKind ? documentKind.toUpperCase() : 'DOCUMENT'}
              </Text>
            </View>

            {(onDownload || downloadUnavailableMessage) ? (
              <TouchableOpacity
                style={styles.documentViewerDownload}
                onPress={() => void handleDownloadPress()}
                disabled={downloadBusy}
                accessibilityRole="button"
                accessibilityLabel="Download document"
              >
                {downloadBusy ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons name="download-outline" size={18} color={colors.primary} />
                )}
                <Text style={styles.documentViewerDownloadText}>
                  {downloadBusy ? 'Saving' : 'Download'}
                </Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.documentViewerHeaderSpacer} />
            )}
          </View>

          {downloadNotice ? (
            <Text
              style={[
                styles.documentViewerDownloadNotice,
                { bottom: insets.bottom + 8 },
              ]}
            >
              {downloadNotice}
            </Text>
          ) : null}

          {documentLoading ? (
            <View style={styles.documentViewerCenter}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={styles.documentViewerStatus}>
                Preparing document...
              </Text>
              {documentProgress > 0 && (
                <Text style={styles.documentViewerProgress}>
                  {documentProgress}% downloaded
                </Text>
              )}
            </View>
          ) : documentError ? (
            <View style={styles.documentViewerCenter}>
              <Ionicons
                name="document-text-outline"
                size={48}
                color={colors.textSecondary}
              />
              <Text style={styles.documentViewerErrorTitle}>
                Unable to open document
              </Text>
              <Text style={styles.documentViewerError}>
                {documentError}
              </Text>
              <TouchableOpacity
                style={styles.documentViewerRetry}
                onPress={() => {
                  if (sourceUri) {
                    void openDocumentAttachment(sourceUri, {
                      name: fileName || documentTitle,
                      extension: extension || documentKind || undefined,
                      mimeType,
                    });
                  } else {
                    closeDocumentViewer();
                  }
                }}
              >
                <Text style={styles.documentViewerRetryText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : documentKind === 'pdf' && documentUri ? (
            <View style={styles.documentPdfContainer}>
              <Pdf
                source={{ uri: documentUri, cache: false }}
                style={styles.documentPdf}
                trustAllCerts={false}
                fitPolicy={0}
                minScale={1}
                maxScale={4}
                enableDoubleTapZoom
                enableAntialiasing
                onLoadComplete={(numberOfPages: number) => {
                  setDocumentPageCount(numberOfPages);
                  setDocumentPage(1);
                  if (numberOfPages <= 0) {
                    setDocumentError('This PDF contains no readable pages.');
                  }
                }}
                onPageChanged={(page: number, numberOfPages: number) => {
                  setDocumentPage(page);
                  setDocumentPageCount(numberOfPages);
                }}
                onError={(error: any) => {
                  console.error('[DocumentViewer] PDF rendering failed:', {
                    message: error?.message,
                    error,
                    localUri: documentUri,
                  });
                  setDocumentError(
                    'This PDF could not be read. It may be damaged or unavailable.'
                  );
                }}
              />
              {documentPageCount > 0 && (
                <View
                  pointerEvents="none"
                  style={[
                    styles.documentPageCounter,
                    { bottom: Math.max(insets.bottom, 12) },
                  ]}
                >
                  <Text style={styles.documentPageCounterText}>
                    Page {documentPage} of {documentPageCount}
                  </Text>
                </View>
              )}
            </View>
          ) : documentKind === 'docx' ? (
            <ScrollView
              style={styles.documentContent}
              contentContainerStyle={styles.documentContentInner}
            >
              {documentParagraphs.map((paragraph, index) => (
                <Text
                  key={`docx-paragraph-${index}`}
                  style={
                    paragraph.heading
                      ? styles.documentHeading
                      : styles.documentParagraph
                  }
                >
                  {paragraph.text}
                </Text>
              ))}
            </ScrollView>
          ) : documentKind === 'txt' ? (
            <ScrollView
              style={styles.documentContent}
              contentContainerStyle={styles.documentContentInner}
            >
              <Text style={styles.documentPlainText}>
                {documentText}
              </Text>
            </ScrollView>
          ) : (
            <View style={styles.documentViewerCenter}>
              <Text style={styles.documentViewerError}>
                No document content is available.
              </Text>
            </View>
          )}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
documentViewerContainer: {
    flex: 1,
    backgroundColor: colors.background,
  },
documentViewerHeader: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.surfaceLight,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
documentViewerClose: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 21,
  },
documentViewerTitleContainer: {
    flex: 1,
    minWidth: 0,
    marginLeft: 8,
  },
documentViewerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
  },
documentViewerSubtitle: {
    marginTop: 2,
    fontSize: 10,
    color: colors.textSecondary,
    letterSpacing: 0.7,
  },
documentViewerHeaderSpacer: {
    width: 12,
  },
documentViewerDownload: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
documentViewerDownloadText: {
    color: colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
documentViewerDownloadNotice: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 20,
    elevation: 4,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '700',
    color: colors.primary,
  },
documentViewerCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
documentViewerStatus: {
    marginTop: 14,
    fontSize: 15,
    color: colors.textPrimary,
  },
documentViewerProgress: {
    marginTop: 8,
    fontSize: 13,
    color: colors.textSecondary,
  },
documentViewerErrorTitle: {
    marginTop: 16,
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
  },
documentViewerError: {
    marginTop: 10,
    fontSize: 14,
    lineHeight: 21,
    color: colors.textSecondary,
    textAlign: 'center',
  },
documentViewerRetry: {
    marginTop: 20,
    paddingHorizontal: 26,
    paddingVertical: 11,
    borderRadius: 9,
    backgroundColor: colors.primary,
  },
documentViewerRetryText: {
    color: colors.white,
    fontWeight: '700',
  },
documentPdfContainer: {
    flex: 1,
    backgroundColor: colors.background,
  },
documentPageCounter: {
    position: 'absolute',
    alignSelf: 'center',
  },
documentPageCounterText: {
    color: colors.primary,
    fontSize: 16,
    fontWeight: '700',
  },
documentPdf: {
    flex: 1,
    width: '100%',
    backgroundColor: colors.background,
  },
documentContent: {
    flex: 1,
  },
documentContentInner: {
    paddingHorizontal: 20,
    paddingVertical: 22,
  },
documentHeading: {
    marginTop: 12,
    marginBottom: 9,
    fontSize: 19,
    lineHeight: 27,
    fontWeight: '700',
    color: colors.textPrimary,
  },
documentParagraph: {
    marginBottom: 12,
    fontSize: 15,
    lineHeight: 24,
    color: colors.textPrimary,
  },
documentPlainText: {
    fontSize: 15,
    lineHeight: 24,
    color: colors.textPrimary,
  },
});
