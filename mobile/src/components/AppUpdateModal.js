import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { IS_PLAYSTORE_BUILD } from '../config/env';
import {
  canDirectInstallPackages,
  completePlayFlexibleUpdate,
  fetchAppUpdateStatus,
  formatBytes,
  formatTransferSpeed,
  getInstalledAppInfo,
  installLocalApk,
  normalizeServerUpdatePayload,
  openDirectInstallPermissionSettings,
  openPlayStoreListing,
  runPlayStoreUpdate,
  snoozeUpdate,
  startDirectApkUpdate,
  subscribeManualUpdateModal,
} from '../services/updateService';
import { COLORS, RADIUS } from '../theme/tokens';

export { getInstalledAppInfo, fetchAppUpdateStatus };

const CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000;

export default function AppUpdateModal() {
  const { user, subscribeUpdateEvents } = useAuth();
  const userId = user?.id || null;

  const [updateInfo, setUpdateInfo] = useState(null);
  const [dismissedVersionCode, setDismissedVersionCode] = useState(0);
  const [stage, setStage] = useState('idle'); // idle | downloading | verifying | permission_needed | error
  const [progress, setProgress] = useState({ downloadedBytes: 0, totalBytes: 0, percent: 0, speedBps: 0 });
  const [errorText, setErrorText] = useState('');
  const [pendingApkPath, setPendingApkPath] = useState(null);
  const [flexibleReady, setFlexibleReady] = useState(false);

  const lastCheckTsRef = useRef(0);
  const checkingRef = useRef(false);
  const downloadControllerRef = useRef(null);
  const playListenerCleanupRef = useRef(null);
  const pendingApkPathRef = useRef(null);
  pendingApkPathRef.current = pendingApkPath;

  const resetActionState = useCallback(() => {
    setStage('idle');
    setErrorText('');
    setProgress({ downloadedBytes: 0, totalBytes: 0, percent: 0, speedBps: 0 });
  }, []);

  const runCheck = useCallback(
    async ({ force = false, ignoreSnooze = false } = {}) => {
      if (Platform.OS !== 'android' || checkingRef.current) return;
      const now = Date.now();
      if (!force && now - lastCheckTsRef.current < CHECK_COOLDOWN_MS) return;

      checkingRef.current = true;
      try {
        const status = await fetchAppUpdateStatus({ userId, ignoreSnooze });
        lastCheckTsRef.current = Date.now();
        if (status.playUpdate?.installStatus === 11) {
          setFlexibleReady(true);
        }
        if (status.updateAvailable && (!status.snoozed || ignoreSnooze)) {
          setUpdateInfo(status);
          if (ignoreSnooze) {
            setDismissedVersionCode(0);
          }
        } else if (!status.updateAvailable) {
          setUpdateInfo(null);
        }
      } catch {
        // Non-fatal when offline or server unreachable
      } finally {
        checkingRef.current = false;
      }
    },
    [userId]
  );

  // Initial check + 6h resume check + auto-resume pending direct APK install after permission grant
  useEffect(() => {
    runCheck({ force: true });
    const sub = AppState.addEventListener('change', async (nextState) => {
      if (nextState !== 'active') return;
      if (!IS_PLAYSTORE_BUILD && pendingApkPathRef.current) {
        try {
          const allowed = await canDirectInstallPackages();
          if (allowed) {
            const pathToInstall = pendingApkPathRef.current;
            setPendingApkPath(null);
            setStage('idle');
            await installLocalApk(pathToInstall);
            return;
          }
        } catch (err) {
          setStage('error');
          setErrorText(err?.message || 'Could not launch installer.');
        }
      }
      runCheck({ force: false });
    });
    return () => sub.remove();
  }, [runCheck]);

  // Listen to real-time socket update broadcasts from Admin
  useEffect(() => {
    if (!subscribeUpdateEvents) return undefined;
    return subscribeUpdateEvents((payload) => {
      if (Platform.OS !== 'android' || !payload) return;
      const installed = getInstalledAppInfo();
      const normalized = normalizeServerUpdatePayload(payload, installed);
      const hasNewer =
        normalized.latestVersionCode > 0 &&
        installed.versionCode > 0 &&
        (normalized.mandatory || normalized.latestVersionCode > installed.versionCode);
      if (hasNewer) {
        setDismissedVersionCode(0);
        setUpdateInfo({
          ...normalized,
          updateAvailable: true,
          snoozed: false,
          effectiveVersionCode: normalized.latestVersionCode,
        });
      }
    });
  }, [subscribeUpdateEvents]);

  // Listen to manual update modal requests from ProfileScreen
  useEffect(() => {
    return subscribeManualUpdateModal((status) => {
      if (status?.updateAvailable) {
        resetActionState();
        setDismissedVersionCode(0);
        setUpdateInfo(status);
      } else {
        runCheck({ force: true, ignoreSnooze: true });
      }
    });
  }, [resetActionState, runCheck]);

  useEffect(() => {
    return () => {
      downloadControllerRef.current?.cancel?.();
      playListenerCleanupRef.current?.();
    };
  }, []);

  const targetCode = updateInfo?.effectiveVersionCode || updateInfo?.latestVersionCode || 0;
  const visible = Boolean(
    updateInfo?.updateAvailable &&
      (updateInfo.mandatory || targetCode !== dismissedVersionCode)
  );

  async function handleSnooze() {
    if (!updateInfo || updateInfo.mandatory) return;
    if (stage === 'downloading') {
      await downloadControllerRef.current?.cancel?.();
      downloadControllerRef.current = null;
    }
    resetActionState();
    await snoozeUpdate(targetCode, 24);
    setDismissedVersionCode(targetCode);
  }

  async function handleStartUpdate() {
    if (!updateInfo || stage === 'downloading' || stage === 'verifying') return;
    setErrorText('');

    if (IS_PLAYSTORE_BUILD) {
      try {
        setStage('downloading');
        playListenerCleanupRef.current?.();
        const res = await runPlayStoreUpdate({
          mandatory: Boolean(updateInfo.mandatory),
          playStoreUrl: updateInfo.playStoreUrl,
          onProgress: (evt) => {
            setProgress({
              downloadedBytes: Number(evt?.bytesDownloaded || 0),
              totalBytes: Number(evt?.totalBytes || 0),
              percent: Number(evt?.percent || 0),
              speedBps: 0,
            });
            if (evt?.downloaded) {
              setFlexibleReady(true);
              setStage('idle');
              setDismissedVersionCode(targetCode);
            }
          },
        });
        playListenerCleanupRef.current = res?.cleanupListener || null;
        if (res?.openedStore || res?.outcome === 'canceled') {
          resetActionState();
        }
      } catch (err) {
        setStage('error');
        setErrorText(err?.message || 'Unable to start Google Play update.');
      }
      return;
    }

    // Direct APK channel: in-app download + SHA-256 check + PackageInstaller
    const ctrl = startDirectApkUpdate({
      downloadUrl: updateInfo.downloadUrl,
      versionCode: targetCode,
      expectedSha256: updateInfo.apkSha256,
      onStage: (nextStage) => {
        if (nextStage === 'downloading' || nextStage === 'verifying') {
          setStage(nextStage);
        }
      },
      onProgress: (prog) => setProgress(prog),
    });
    downloadControllerRef.current = ctrl;

    try {
      const outcome = await ctrl.promise;
      downloadControllerRef.current = null;
      if (outcome?.needsInstallPermission) {
        setPendingApkPath(outcome.localPath);
        setStage('permission_needed');
        return;
      }
      if (outcome?.fallbackBrowser) {
        resetActionState();
        Linking.openURL(updateInfo.downloadUrl).catch(() => {
          Alert.alert('Download Link', `Open ${updateInfo.downloadUrl} in Chrome to install.`);
        });
        return;
      }
      resetActionState();
    } catch (err) {
      downloadControllerRef.current = null;
      if (String(err?.message || '').toLowerCase().includes('canceled')) {
        resetActionState();
        return;
      }
      setStage('error');
      setErrorText(err?.message || 'Update download failed. Please check your connection.');
    }
  }

  async function handleCancelDownload() {
    await downloadControllerRef.current?.cancel?.();
    downloadControllerRef.current = null;
    resetActionState();
  }

  async function handleOpenInstallSettings() {
    try {
      await openDirectInstallPermissionSettings();
    } catch (err) {
      setErrorText(err?.message || 'Could not open Android install permission settings.');
    }
  }

  function handleFallbackLink() {
    if (IS_PLAYSTORE_BUILD) {
      openPlayStoreListing(updateInfo?.playStoreUrl).catch(() => {});
      return;
    }
    const url = updateInfo?.downloadUrl || 'https://track.jgmindustries.in/download';
    Linking.openURL(url).catch(() => {
      Alert.alert('Unable to Open Link', `Open ${url} in Chrome to install.`);
    });
  }

  const highlights = Array.isArray(updateInfo?.highlights) ? updateInfo.highlights : [];
  const totalBytesDisplay = progress.totalBytes || updateInfo?.apkSizeBytes || 0;

  return (
    <>
      {IS_PLAYSTORE_BUILD && flexibleReady && (
        <TouchableOpacity
          style={styles.flexibleBanner}
          onPress={() => completePlayFlexibleUpdate().catch(() => {})}
          activeOpacity={0.88}
        >
          <Ionicons name="checkmark-circle" size={18} color={COLORS.white} />
          <Text style={styles.flexibleBannerText}>
            Update downloaded · Tap to restart &amp; install
          </Text>
          <Ionicons name="arrow-forward" size={16} color={COLORS.white} />
        </TouchableOpacity>
      )}

      {visible && updateInfo ? (
        <Modal
          visible={visible}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!updateInfo.mandatory && stage !== 'verifying') {
              handleSnooze();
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

              <View style={styles.badgeRow}>
                <View
                  style={[
                    styles.priorityBadge,
                    updateInfo.mandatory && styles.priorityBadgeMandatory,
                  ]}
                >
                  <Text
                    style={[
                      styles.priorityBadgeText,
                      updateInfo.mandatory && styles.priorityBadgeTextMandatory,
                    ]}
                  >
                    {updateInfo.mandatory
                      ? 'MANDATORY'
                      : updateInfo.priority === 'recommended'
                        ? 'RECOMMENDED'
                        : 'NEW UPDATE'}
                  </Text>
                </View>
                <View style={styles.channelBadge}>
                  <Text style={styles.channelBadgeText}>
                    {IS_PLAYSTORE_BUILD ? 'Google Play' : 'Direct Release'}
                  </Text>
                </View>
              </View>

              <Text style={styles.title}>
                {updateInfo.mandatory ? 'Update Required' : 'Update Available'}
              </Text>
              <Text style={styles.versionBadge}>
                v{updateInfo.installed?.version} → v{updateInfo.latestVersion}
                {!IS_PLAYSTORE_BUILD && updateInfo.apkSizeBytes
                  ? ` · ${formatBytes(updateInfo.apkSizeBytes)}`
                  : ''}
              </Text>

              {highlights.length > 0 && stage === 'idle' && (
                <ScrollView style={styles.notesScroll} nestedScrollEnabled>
                  <Text style={styles.notesHeading}>What&apos;s New</Text>
                  {highlights.slice(0, 6).map((item, idx) => (
                    <View key={`${idx}-${item.slice(0, 12)}`} style={styles.highlightRow}>
                      <Ionicons name="checkmark-circle" size={14} color={COLORS.emerald} />
                      <Text style={styles.highlightText}>{item}</Text>
                    </View>
                  ))}
                </ScrollView>
              )}

              {stage === 'downloading' && (
                <View style={styles.progressWrap}>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${progress.percent}%` }]} />
                  </View>
                  <View style={styles.progressMetaRow}>
                    <Text style={styles.progressMetaText}>
                      {progress.percent}%
                      {totalBytesDisplay > 0
                        ? ` · ${formatBytes(progress.downloadedBytes)} / ${formatBytes(totalBytesDisplay)}`
                        : ''}
                    </Text>
                    {progress.speedBps > 0 ? (
                      <Text style={styles.progressMetaText}>
                        {formatTransferSpeed(progress.speedBps)}
                      </Text>
                    ) : null}
                  </View>
                </View>
              )}

              {stage === 'verifying' && (
                <View style={styles.verifyingBox}>
                  <ActivityIndicator color={COLORS.emerald} />
                  <Text style={styles.verifyingText}>
                    Verifying package integrity (SHA-256)...
                  </Text>
                </View>
              )}

              {stage === 'permission_needed' && !IS_PLAYSTORE_BUILD && (
                <View style={styles.permBox}>
                  <Text style={styles.permTitle}>One-Time Permission Required</Text>
                  <Text style={styles.permText}>
                    Enable &quot;Allow from this source&quot; for JGM ONE in Android Settings, then
                    press Back to start installing automatically.
                  </Text>
                </View>
              )}

              {stage === 'error' && errorText ? (
                <View style={styles.errorBox}>
                  <Ionicons name="alert-circle" size={16} color={COLORS.danger} />
                  <Text style={styles.errorBoxText}>{errorText}</Text>
                </View>
              ) : null}

              {stage === 'idle' && (
                <TouchableOpacity
                  style={[styles.primaryBtn, updateInfo.mandatory && styles.primaryBtnRequired]}
                  onPress={handleStartUpdate}
                  activeOpacity={0.85}
                >
                  <Ionicons
                    name={IS_PLAYSTORE_BUILD ? 'logo-google-playstore' : 'download-outline'}
                    size={18}
                    color={COLORS.white}
                  />
                  <Text style={styles.primaryBtnText}>
                    {IS_PLAYSTORE_BUILD ? 'Update on Google Play' : 'Download & Install'}
                  </Text>
                </TouchableOpacity>
              )}

              {stage === 'downloading' && !updateInfo.mandatory && !IS_PLAYSTORE_BUILD && (
                <TouchableOpacity
                  style={styles.laterBtn}
                  onPress={handleCancelDownload}
                  activeOpacity={0.7}
                >
                  <Text style={styles.laterBtnText}>Cancel Download</Text>
                </TouchableOpacity>
              )}

              {stage === 'permission_needed' && !IS_PLAYSTORE_BUILD && (
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={handleOpenInstallSettings}
                  activeOpacity={0.85}
                >
                  <Ionicons name="settings-outline" size={18} color={COLORS.white} />
                  <Text style={styles.primaryBtnText}>Open Permission Settings</Text>
                </TouchableOpacity>
              )}

              {stage === 'error' && (
                <>
                  <TouchableOpacity
                    style={[styles.primaryBtn, updateInfo.mandatory && styles.primaryBtnRequired]}
                    onPress={handleStartUpdate}
                    activeOpacity={0.85}
                  >
                    <Ionicons name="refresh" size={18} color={COLORS.white} />
                    <Text style={styles.primaryBtnText}>Retry Update</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.fallbackLinkBtn}
                    onPress={handleFallbackLink}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.fallbackLinkText}>
                      {IS_PLAYSTORE_BUILD ? 'Open Google Play Store' : 'Download in Browser'}
                    </Text>
                  </TouchableOpacity>
                </>
              )}

              {!updateInfo.mandatory && stage !== 'downloading' && stage !== 'verifying' && (
                <TouchableOpacity
                  style={styles.laterBtn}
                  onPress={handleSnooze}
                  activeOpacity={0.7}
                >
                  <Text style={styles.laterBtnText}>Remind Me in 24h</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  flexibleBanner: {
    position: 'absolute',
    bottom: 92,
    left: 16,
    right: 16,
    zIndex: 200,
    backgroundColor: COLORS.emerald,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    elevation: 6,
  },
  flexibleBannerText: {
    flex: 1,
    color: COLORS.white,
    fontSize: 12.5,
    fontWeight: '700',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 22,
  },
  card: {
    width: '100%',
    maxWidth: 368,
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
    marginBottom: 12,
  },
  iconWrapRequired: {
    backgroundColor: '#FEF2F2',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  priorityBadge: {
    backgroundColor: '#ECFDF5',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  priorityBadgeMandatory: {
    backgroundColor: '#FEF2F2',
  },
  priorityBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: COLORS.emerald,
    letterSpacing: 0.6,
  },
  priorityBadgeTextMandatory: {
    color: COLORS.danger,
  },
  channelBadge: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  channelBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.inkSecondary,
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
  notesScroll: {
    marginTop: 14,
    maxHeight: 140,
    width: '100%',
    backgroundColor: COLORS.canvas,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  notesHeading: {
    fontSize: 11,
    fontWeight: '800',
    color: COLORS.inkMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  highlightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    marginBottom: 6,
  },
  highlightText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: COLORS.inkSecondary,
  },
  progressWrap: {
    width: '100%',
    marginTop: 16,
  },
  progressTrack: {
    width: '100%',
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.surfaceMuted,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
    backgroundColor: COLORS.emerald,
  },
  progressMetaRow: {
    marginTop: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  progressMetaText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.inkSecondary,
    fontVariant: ['tabular-nums'],
  },
  verifyingBox: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#ECFDF5',
    borderRadius: 12,
    padding: 12,
    width: '100%',
  },
  verifyingText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.emerald,
  },
  permBox: {
    marginTop: 14,
    width: '100%',
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  permTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 4,
  },
  permText: {
    fontSize: 12,
    lineHeight: 17,
    color: '#78350F',
  },
  errorBox: {
    marginTop: 14,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorBoxText: {
    flex: 1,
    fontSize: 12,
    color: COLORS.danger,
    fontWeight: '600',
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
  fallbackLinkBtn: {
    marginTop: 10,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  fallbackLinkText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.emerald,
    textDecorationLine: 'underline',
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
