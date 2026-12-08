import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { apiRequest } from '../services/api';
import { COLORS, RADIUS } from '../theme/tokens';

const CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000; // Re-check at most once every 6 hours on resume

export function getInstalledAppInfo() {
  const version = Constants.nativeAppVersion || Constants.expoConfig?.version || '1.0.0';
  const nativeBuild = Number(Constants.nativeBuildVersion);
  const configCode = Number(Constants.expoConfig?.android?.versionCode);
  const versionCode =
    Number.isFinite(nativeBuild) && nativeBuild > 0
      ? Math.floor(nativeBuild)
      : Number.isFinite(configCode) && configCode > 0
        ? Math.floor(configCode)
        : 0;
  return { version, versionCode };
}

export async function fetchAppUpdateStatus() {
  if (Platform.OS !== 'android') {
    return { updateAvailable: false, mandatory: false };
  }
  const installed = getInstalledAppInfo();
  const data = await apiRequest('/api/app/version', { timeoutMs: 8000 });
  const latestCode = Number(data?.latestVersionCode || 0);
  const minCode = Number(data?.minVersionCode || 0);

  if (!Number.isFinite(latestCode) || latestCode <= 0 || installed.versionCode <= 0) {
    return { updateAvailable: false, mandatory: false, installed, remote: data };
  }

  const mandatory = Number.isFinite(minCode) && minCode > 0 && installed.versionCode < minCode;
  const updateAvailable = mandatory || latestCode > installed.versionCode;

  const rawDownloadUrl = typeof data?.downloadUrl === 'string' ? data.downloadUrl.trim() : '';
  const safeDownloadUrl = /^https:\/\//i.test(rawDownloadUrl)
    ? rawDownloadUrl
    : 'https://track.jgmindustries.in/download';

  return {
    updateAvailable,
    mandatory,
    installed,
    latestVersion: data?.latestVersion || '',
    latestVersionCode: latestCode,
    minVersionCode: minCode,
    releaseNotes: data?.releaseNotes || '',
    downloadUrl: safeDownloadUrl,
  };
}

export default function AppUpdateModal() {
  const [updateInfo, setUpdateInfo] = useState(null);
  const [dismissedVersionCode, setDismissedVersionCode] = useState(0);
  const lastCheckTsRef = useRef(0);
  const checkingRef = useRef(false);

  const runCheck = useCallback(async ({ force = false } = {}) => {
    if (Platform.OS !== 'android' || checkingRef.current) return;
    const now = Date.now();
    if (!force && now - lastCheckTsRef.current < CHECK_COOLDOWN_MS) return;

    checkingRef.current = true;
    try {
      const status = await fetchAppUpdateStatus();
      lastCheckTsRef.current = Date.now();
      if (status.updateAvailable) {
        setUpdateInfo(status);
      } else {
        setUpdateInfo(null);
      }
    } catch {
      // Non-fatal when offline or server unreachable
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    runCheck({ force: true });
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        runCheck({ force: false });
      }
    });
    return () => sub.remove();
  }, [runCheck]);

  const visible = Boolean(
    updateInfo?.updateAvailable &&
      (updateInfo.mandatory || updateInfo.latestVersionCode !== dismissedVersionCode)
  );

  if (!visible || !updateInfo) return null;

  function handleDownload() {
    const rawUrl = typeof updateInfo.downloadUrl === 'string' ? updateInfo.downloadUrl.trim() : '';
    const url = /^https:\/\//i.test(rawUrl) ? rawUrl : 'https://track.jgmindustries.in/download';
    Linking.openURL(url).catch(() => {
      Alert.alert(
        'Unable to Open Link',
        `Open ${url} in Chrome to download and install the latest APK.`
      );
    });
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!updateInfo.mandatory) {
          setDismissedVersionCode(updateInfo.latestVersionCode);
        }
      }}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={[styles.iconWrap, updateInfo.mandatory && styles.iconWrapRequired]}>
            <Ionicons
              name={updateInfo.mandatory ? 'shield-checkmark-outline' : 'cloud-download-outline'}
              size={28}
              color={updateInfo.mandatory ? COLORS.danger : COLORS.emerald}
            />
          </View>

          <Text style={styles.title}>
            {updateInfo.mandatory ? 'Update Required' : 'App Update Available'}
          </Text>
          <Text style={styles.versionBadge}>
            v{updateInfo.installed?.version} → v{updateInfo.latestVersion}
          </Text>

          {updateInfo.releaseNotes ? (
            <Text style={styles.notes}>{updateInfo.releaseNotes}</Text>
          ) : null}

          <Text style={styles.hint}>
            Tap Download below, then open the downloaded jgm-agent.apk to update without losing your
            login or shift data.
          </Text>

          <TouchableOpacity
            style={[styles.primaryBtn, updateInfo.mandatory && styles.primaryBtnRequired]}
            onPress={handleDownload}
            activeOpacity={0.85}
          >
            <Ionicons name="download-outline" size={18} color={COLORS.white} />
            <Text style={styles.primaryBtnText}>Download Update</Text>
          </TouchableOpacity>

          {!updateInfo.mandatory && (
            <TouchableOpacity
              style={styles.laterBtn}
              onPress={() => setDismissedVersionCode(updateInfo.latestVersionCode)}
              activeOpacity={0.7}
            >
              <Text style={styles.laterBtnText}>Remind Me Later</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl || 24,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  iconWrapRequired: {
    backgroundColor: '#FEF2F2',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.ink,
    textAlign: 'center',
  },
  versionBadge: {
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: COLORS.surfaceMuted,
    color: COLORS.inkSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  notes: {
    marginTop: 12,
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.inkSecondary,
    textAlign: 'center',
  },
  hint: {
    marginTop: 10,
    fontSize: 11.5,
    lineHeight: 16,
    color: COLORS.inkMuted,
    textAlign: 'center',
  },
  primaryBtn: {
    marginTop: 18,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.emerald,
    borderRadius: 14,
    paddingVertical: 13,
  },
  primaryBtnRequired: {
    backgroundColor: COLORS.danger,
  },
  primaryBtnText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: '800',
  },
  laterBtn: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  laterBtnText: {
    color: COLORS.inkMuted,
    fontSize: 13,
    fontWeight: '600',
  },
});
