import { NativeModules, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { API_BASE_URL } from './api';

export interface ReleaseInfo {
  versionCode: number;
  versionName: string;
  notes: string;
  mandatory: boolean;
  fileSize: number;
  downloadUrl: string;
  publishedAt: string | null;
}

export interface InstalledVersion {
  versionCode: number;
  versionName: string;
  packageName: string;
}

interface AppUpdaterNative {
  getInstalledVersion(): Promise<InstalledVersion>;
  canInstall(): Promise<boolean>;
  openInstallSettings(): Promise<boolean>;
  inspectApk(path: string): Promise<{
    packageName: string;
    versionCode: number;
    versionName: string;
    sameSigner: boolean;
  }>;
  install(path: string): Promise<boolean>;
}

const native: AppUpdaterNative | undefined =
  Platform.OS === 'android'
    ? (NativeModules.AppUpdater as AppUpdaterNative | undefined)
    : undefined;

// 'store' builds (uploaded to app stores) must not update themselves.
export function isUpdaterAvailable(): boolean {
  return !!native && process.env.EXPO_PUBLIC_DISTRIBUTION !== 'store';
}

const UPDATE_DIR = (FileSystem.cacheDirectory ?? '') + 'updates/';

function updateFilePath(versionCode: number): string {
  return UPDATE_DIR + 'StudentCentre-' + versionCode + '.apk';
}

export async function getInstalledVersion(): Promise<InstalledVersion> {
  return native!.getInstalledVersion();
}

export async function fetchLatestRelease(): Promise<ReleaseInfo | null> {
  const res = await fetch(API_BASE_URL + '/app-release/latest', {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error('Update check failed (' + res.status + ').');
  const data = await res.json();
  return data && data.release ? (data.release as ReleaseInfo) : null;
}

export async function discardUpdateFiles(): Promise<void> {
  try {
    await FileSystem.deleteAsync(UPDATE_DIR, { idempotent: true });
  } catch {
    // Nothing to clean up.
  }
}

export async function verifyUpdate(path: string, release: ReleaseInfo): Promise<void> {
  const installed = await getInstalledVersion();
  const apk = await native!.inspectApk(path);
  if (apk.packageName !== installed.packageName) {
    throw new Error('This file is not the Student Centre app.');
  }
  if (apk.versionCode !== release.versionCode) {
    throw new Error('The update file does not match the announced version. Please try again later.');
  }
  if (!apk.sameSigner) {
    throw new Error('This update is signed differently and cannot be installed over your app.');
  }
}

export async function findDownloadedUpdate(release: ReleaseInfo): Promise<string | null> {
  const path = updateFilePath(release.versionCode);
  const info = await FileSystem.getInfoAsync(path);
  if (!info.exists) return null;
  if (release.fileSize > 0 && info.size !== release.fileSize) {
    await FileSystem.deleteAsync(path, { idempotent: true });
    return null;
  }
  return path;
}

export async function downloadUpdate(
  release: ReleaseInfo,
  onProgress: (fraction: number) => void
): Promise<string> {
  await discardUpdateFiles();
  await FileSystem.makeDirectoryAsync(UPDATE_DIR, { intermediates: true });

  const target = updateFilePath(release.versionCode);
  const task = FileSystem.createDownloadResumable(release.downloadUrl, target, {}, (p) => {
    const total = p.totalBytesExpectedToWrite > 0 ? p.totalBytesExpectedToWrite : release.fileSize;
    if (total > 0) onProgress(Math.min(1, p.totalBytesWritten / total));
  });

  const result = await task.downloadAsync();
  if (!result || result.status !== 200) {
    await discardUpdateFiles();
    throw new Error('The download did not finish. Please try again.');
  }

  try {
    await verifyUpdate(target, release);
  } catch (error) {
    await discardUpdateFiles();
    throw error;
  }
  return target;
}

export async function canInstall(): Promise<boolean> {
  return native!.canInstall();
}

export async function openInstallSettings(): Promise<void> {
  await native!.openInstallSettings();
}

export async function installApk(path: string): Promise<void> {
  await native!.install(path);
}
