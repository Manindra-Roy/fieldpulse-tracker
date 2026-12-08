import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { apiRequest, saveToken } from '../services/api';
import { flushOfflineLocationQueue } from '../services/locationTask';
import { getQueuedLocationCount } from '../services/offlineQueue';
import { getOemBatteryProfile } from '../services/batteryOptimization';
import {
  ALLOW_SERVER_URL_OVERRIDE,
  getApiBaseUrl,
  setServerUrlOverride,
  API_BASE_URL,
} from '../config/env';
import { connectMobileSocket, disconnectMobileSocket } from '../services/socket';
import BatteryWarningModal from '../components/BatteryWarningModal';
import { fetchAppUpdateStatus } from '../components/AppUpdateModal';
import { COLORS, RADIUS, SHADOW, getInitials } from '../theme/tokens';

function SettingsRow({ icon, iconBg, iconColor, title, subtitle, right, onPress, isLast }) {
  const Container = onPress ? TouchableOpacity : View;
  return (
    <Container
      style={[styles.row, !isLast && styles.rowBorder]}
      onPress={onPress}
      activeOpacity={0.65}
    >
      <View style={[styles.rowIconWrap, { backgroundColor: iconBg || COLORS.surfaceMuted }]}>
        <Ionicons name={icon} size={18} color={iconColor || COLORS.ink} />
      </View>
      <View style={styles.rowTextWrap}>
        <Text style={styles.rowTitle}>{title}</Text>
        {subtitle ? (
          <Text style={styles.rowSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? (
        <View style={styles.rowRight}>{right}</View>
      ) : onPress ? (
        <Ionicons name="chevron-forward" size={17} color={COLORS.inkSubtle} />
      ) : null}
    </Container>
  );
}

export default function ProfileScreen({ navigation }) {
  const { user, logout, updateUser, reconnectSocket, walkieAutoPlay, setWalkieAutoPlay } = useAuth();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, 24);
  const [refreshing, setRefreshing] = useState(false);
  const [offlineCount, setOfflineCount] = useState(0);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [serverUrl, setServerUrl] = useState(API_BASE_URL);
  const [showBatteryModal, setShowBatteryModal] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  // Edit Profile Modal
  const [editOpen, setEditOpen] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarSheetOpen, setAvatarSheetOpen] = useState(false);

  // Change Password Modal
  const [pwdOpen, setPwdOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  // Server URL Modal
  const [serverOpen, setServerOpen] = useState(false);
  const [serverInput, setServerInput] = useState('');
  const [savingServer, setSavingServer] = useState(false);

  const batteryProfile = getOemBatteryProfile();
  const appVersion = Constants.expoConfig?.version || '1.0.0';

  const loadDiagnostics = useCallback(async () => {
    setOfflineCount(getQueuedLocationCount(user?.id));
    const url = await getApiBaseUrl();
    setServerUrl(url);
  }, [user?.id]);

  const refreshProfile = useCallback(async () => {
    setRefreshing(true);
    try {
      const data = await apiRequest('/api/auth/me');
      if (data?.user) {
        await updateUser(data.user);
      }
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        logout({ skipServerLogout: true });
        return;
      }
      // Keep cached user when offline
    } finally {
      await loadDiagnostics();
      setRefreshing(false);
    }
  }, [loadDiagnostics, updateUser, logout]);

  useFocusEffect(
    useCallback(() => {
      loadDiagnostics();
    }, [loadDiagnostics])
  );

  function openEditModal() {
    setNameInput(user?.name || '');
    setPhoneInput(user?.phone || '');
    setEditOpen(true);
  }

  async function compressAndUploadAvatar(rawUri) {
    setUploadingAvatar(true);
    try {
      const processed = await ImageManipulator.manipulateAsync(
        rawUri,
        [{ resize: { width: 512 } }],
        { compress: 0.72, format: ImageManipulator.SaveFormat.JPEG }
      );

      const formData = new FormData();
      formData.append('avatar', {
        uri: processed.uri,
        name: `avatar_${user?.id || 'user'}.jpg`,
        type: 'image/jpeg',
      });

      const data = await apiRequest('/api/auth/avatar', {
        method: 'POST',
        body: formData,
        timeoutMs: 30000,
      });

      if (data?.user) {
        await updateUser(data.user);
      }
      Alert.alert('Photo Updated', 'Your profile picture is now visible across the app and live dashboard.');
    } catch (err) {
      Alert.alert('Upload Failed', err.message || 'Could not upload profile photo. Please retry.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function pickAvatarFromCamera() {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Camera Required', 'Allow camera access to take a profile photo.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        cameraType: ImagePicker.CameraType.front,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (!res.canceled && res.assets?.[0]?.uri) {
        await compressAndUploadAvatar(res.assets[0].uri);
      }
    } catch (err) {
      Alert.alert('Camera Error', err.message || 'Unable to open camera.');
    }
  }

  async function pickAvatarFromGallery() {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Photos Permission Required', 'Allow photo library access to pick a profile picture.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (!res.canceled && res.assets?.[0]?.uri) {
        await compressAndUploadAvatar(res.assets[0].uri);
      }
    } catch (err) {
      Alert.alert('Gallery Error', err.message || 'Unable to open photo library.');
    }
  }

  async function handleRemoveAvatar() {
    setUploadingAvatar(true);
    try {
      const data = await apiRequest('/api/auth/avatar', { method: 'DELETE' });
      if (data?.user) {
        await updateUser(data.user);
      }
    } catch (err) {
      Alert.alert('Remove Failed', err.message || 'Could not remove profile photo.');
    } finally {
      setUploadingAvatar(false);
    }
  }

  function promptAvatarPicker() {
    if (uploadingAvatar) return;
    setAvatarSheetOpen(true);
  }

  async function handleSaveProfile() {
    const trimmedName = nameInput.trim();
    if (trimmedName.length < 2) {
      Alert.alert('Invalid Name', 'Please enter your full name (at least 2 characters).');
      return;
    }
    setSavingProfile(true);
    try {
      const data = await apiRequest('/api/auth/profile', {
        method: 'PATCH',
        body: { name: trimmedName, phone: phoneInput.trim() },
      });
      if (data?.user) {
        await updateUser(data.user);
      }
      setEditOpen(false);
      Alert.alert('Profile Updated', 'Your contact details have been saved.');
    } catch (err) {
      Alert.alert('Update Failed', err.message || 'Could not update profile.');
    } finally {
      setSavingProfile(false);
    }
  }

  function openPasswordModal() {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPwdOpen(true);
  }

  async function handleChangePassword() {
    if (!currentPassword || !newPassword) {
      Alert.alert('Missing Fields', 'Enter your current and new password.');
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert('Too Short', 'New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('Mismatch', 'New password and confirmation do not match.');
      return;
    }
    setSavingPwd(true);
    try {
      const res = await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      if (res?.token) {
        await saveToken(res.token);
        reconnectSocket();
      }
      setPwdOpen(false);
      Alert.alert(
        'Password Changed',
        res?.message || 'Your password has been updated securely.'
      );
    } catch (err) {
      Alert.alert('Password Update Failed', err.message || 'Could not change password.');
    } finally {
      setSavingPwd(false);
    }
  }

  async function handleSyncOfflineQueue() {
    setSyncingQueue(true);
    try {
      const res = await flushOfflineLocationQueue({ drainAll: true });
      const remaining = getQueuedLocationCount(user?.id);
      setOfflineCount(remaining);
      const uploaded = res?.flushed || 0;
      if (uploaded > 0) {
        Alert.alert(
          'Sync Complete',
          `Uploaded ${uploaded} buffered GPS point${uploaded === 1 ? '' : 's'}.`
        );
      } else if (remaining === 0) {
        Alert.alert('All Caught Up', 'No offline GPS points pending upload.');
      } else {
        Alert.alert('Sync Deferred', 'Still unable to reach server. Points remain safely stored.');
      }
    } finally {
      setSyncingQueue(false);
    }
  }

  async function handleCheckForUpdates() {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const status = await fetchAppUpdateStatus();
      if (status?.updateAvailable) {
        const notes = status.releaseNotes ? `\n\n${status.releaseNotes}` : '';
        const rawUrl = typeof status.downloadUrl === 'string' ? status.downloadUrl.trim() : '';
        const url = /^https:\/\//i.test(rawUrl) ? rawUrl : 'https://track.jgmindustries.in/download';
        Alert.alert(
          status.mandatory ? 'Update Required' : 'App Update Available',
          `A newer version (v${status.latestVersion}) is available. You are on v${appVersion}.${notes}`,
          [
            ...(status.mandatory ? [] : [{ text: 'Later', style: 'cancel' }]),
            {
              text: 'Download Update',
              onPress: () => {
                Linking.openURL(url).catch(() => {
                  Alert.alert(
                    'Unable to Open Link',
                    `Open ${url} in Chrome to download the latest APK.`
                  );
                });
              },
            },
          ],
          { cancelable: !status.mandatory }
        );
      } else {
        Alert.alert('Up to Date', `You are running the latest version (v${appVersion}).`);
      }
    } catch (err) {
      Alert.alert(
        'Update Check Failed',
        err?.message || 'Could not reach server. Check your internet connection and try again.'
      );
    } finally {
      setCheckingUpdate(false);
    }
  }

  function openServerModal() {
    setServerInput(serverUrl);
    setServerOpen(true);
  }

  async function handleSaveServer() {
    const trimmed = serverInput.trim();
    if (trimmed && !/^https?:\/\//i.test(trimmed)) {
      Alert.alert('Invalid URL', 'Server URL must start with http:// or https://');
      return;
    }
    setSavingServer(true);
    try {
      const next = await setServerUrlOverride(trimmed);
      setServerUrl(next);
      setServerOpen(false);
      reconnectSocket();
      Alert.alert(
        'Server Updated',
        `API endpoint set to ${next}. Sign out and back in if switching environments.`
      );
    } catch (err) {
      Alert.alert('Save Failed', err.message || 'Could not save server URL.');
    } finally {
      setSavingServer(false);
    }
  }

  async function handleResetServer() {
    setSavingServer(true);
    try {
      const next = await setServerUrlOverride('');
      setServerUrl(next);
      setServerInput(next);
      reconnectSocket();
      setServerOpen(false);
    } finally {
      setSavingServer(false);
    }
  }

  const reportingContact = user?.role === 'guider' ? user?.adminContact : user?.guider;
  const reportingRoleLabel =
    user?.role === 'guider' ? 'Operations Admin' : 'Assigned Team Guider';

  function handleCallGuider() {
    const phone = reportingContact?.phone;
    if (!phone) {
      Alert.alert(
        'No Phone Number',
        `Your ${user?.role === 'guider' ? 'operations admin' : 'reporting guider'} has no phone number on file.`
      );
      return;
    }
    const sanitized = phone.replace(/[^+\d]/g, '');
    Linking.openURL(`tel:${sanitized}`).catch(() => {
      Alert.alert('Dialer Unavailable', `Please dial ${phone} manually.`);
    });
  }

  function confirmSignOut() {
    const queued = getQueuedLocationCount(user?.id);
    const message =
      queued > 0
        ? `You have ${queued} unsynced GPS point${queued === 1 ? '' : 's'}. We will attempt to upload them before signing out (any remaining points stay queued for your account). Continue?`
        : 'Sign out of JGM FieldForce on this device?';
    Alert.alert('Sign Out', message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: () => logout() },
    ]);
  }

  const roleLabel =
    user?.role === 'admin'
      ? 'Operations Admin'
      : user?.role === 'guider'
        ? 'Team Guider'
        : 'Field Agent';

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 14 }]}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refreshProfile} />}
    >
      <StatusBar style="dark" backgroundColor={COLORS.canvas} />

      {/* Clean Editorial Top Bar */}
      <View style={styles.pageTopRow}>
        <Text style={styles.pageTitle}>Profile</Text>
        <TouchableOpacity style={styles.editPillBtn} onPress={openEditModal} activeOpacity={0.75}>
          <Ionicons name="create-outline" size={15} color={COLORS.ink} />
          <Text style={styles.editPillText}>Edit</Text>
        </TouchableOpacity>
      </View>

      {/* Apple / Revolut Centered Profile Identity */}
      <View style={styles.profileCenter}>
        <TouchableOpacity
          style={styles.avatarRing}
          onPress={promptAvatarPicker}
          disabled={uploadingAvatar}
          activeOpacity={0.85}
        >
          <View style={styles.avatarInner}>
            {user?.avatarUrl ? (
              <Image source={{ uri: user.avatarUrl }} style={styles.avatarImg} />
            ) : (
              <Text style={styles.avatarText}>{getInitials(user?.name)}</Text>
            )}
            {uploadingAvatar && (
              <View style={styles.avatarLoadingOverlay}>
                <ActivityIndicator size="small" color={COLORS.white} />
              </View>
            )}
          </View>
          <View style={styles.avatarCamBadge}>
            <Ionicons name="camera" size={13} color={COLORS.white} />
          </View>
        </TouchableOpacity>

        <Text style={styles.heroName} numberOfLines={1}>
          {user?.name || 'Field Agent'}
        </Text>
        <View style={styles.badgeRow}>
          <View style={styles.rolePill}>
            <Text style={styles.rolePillText}>{roleLabel}</Text>
          </View>
          {user?.employeeCode ? (
            <View style={styles.codePill}>
              <Text style={styles.codePillText}>{user.employeeCode}</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.contactLine} numberOfLines={1}>
          {user?.phone || user?.email || '—'}
        </Text>
      </View>

      {/* Reporting Line Card */}
      <Text style={styles.sectionHeader}>REPORTING LINE</Text>
      <View style={styles.card}>
        {reportingContact ? (
          <View style={styles.guiderWrap}>
            <View style={styles.guiderTop}>
              <View style={styles.guiderAvatar}>
                {reportingContact.avatarUrl ? (
                  <Image source={{ uri: reportingContact.avatarUrl }} style={styles.guiderAvatarImg} />
                ) : (
                  <Text style={styles.guiderAvatarText}>{getInitials(reportingContact.name)}</Text>
                )}
              </View>
              <View style={styles.guiderInfo}>
                <Text style={styles.guiderName}>{reportingContact.name}</Text>
                <Text style={styles.guiderRole}>{reportingRoleLabel}</Text>
                <Text style={styles.guiderContact} numberOfLines={1}>
                  {reportingContact.phone || reportingContact.email}
                </Text>
              </View>
            </View>
            <View style={styles.guiderActions}>
              <TouchableOpacity
                style={[styles.guiderActionBtn, styles.guiderCallBtn]}
                onPress={handleCallGuider}
                activeOpacity={0.75}
              >
                <Ionicons name="call" size={15} color={COLORS.emerald} />
                <Text style={styles.guiderCallText}>
                  {user?.role === 'guider' ? 'Call Admin' : 'Call Guider'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.guiderActionBtn, styles.guiderChatBtn]}
                onPress={() => navigation.navigate('Chat')}
                activeOpacity={0.75}
              >
                <Ionicons name="chatbubble-ellipses" size={15} color={COLORS.white} />
                <Text style={styles.guiderChatText}>Radio & Chat</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.unassignedRow}>
            <Ionicons name="shield-checkmark-outline" size={20} color={COLORS.inkMuted} />
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>Direct Command Reporting</Text>
              <Text style={styles.rowSubtitle}>
                No individual team guider assigned to this account.
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* Account & Security */}
      <Text style={styles.sectionHeader}>ACCOUNT & SECURITY</Text>
      <View style={styles.card}>
        <SettingsRow
          icon="camera-outline"
          iconBg={COLORS.emeraldSoft}
          iconColor={COLORS.emerald}
          title={user?.avatarUrl ? 'Update Profile Picture' : 'Upload Profile Picture'}
          subtitle={
            user?.avatarUrl
              ? 'Change or remove your field ID photo'
              : 'Add a clear photo for quick identification'
          }
          onPress={promptAvatarPicker}
        />
        <SettingsRow
          icon="person-outline"
          iconBg={COLORS.amberSoft}
          iconColor={COLORS.amber}
          title="Edit Profile Details"
          subtitle="Update display name & mobile number"
          onPress={openEditModal}
        />
        <SettingsRow
          icon="lock-closed-outline"
          iconBg={COLORS.cobaltSoft}
          iconColor={COLORS.cobalt}
          title="Change Password"
          subtitle="Update your account sign-in credentials"
          onPress={openPasswordModal}
          isLast
        />
      </View>

      {/* Field Operations & Device Health */}
      <Text style={styles.sectionHeader}>FIELD OPERATIONS & DEVICE</Text>
      <View style={styles.card}>
        <SettingsRow
          icon="radio-outline"
          iconBg={COLORS.emeraldSoft}
          iconColor={COLORS.emerald}
          title="Walkie-Talkie Auto-Play"
          subtitle={
            walkieAutoPlay
              ? 'Incoming team voice plays automatically'
              : 'Muted — tap clips in Chat to listen'
          }
          right={
            <Switch
              value={walkieAutoPlay}
              onValueChange={setWalkieAutoPlay}
              trackColor={{ false: '#CBD5E1', true: '#6EE7B7' }}
              thumbColor={walkieAutoPlay ? COLORS.emerald : '#F8FAFC'}
            />
          }
        />

        <SettingsRow
          icon="cloud-upload-outline"
          iconBg={offlineCount > 0 ? COLORS.amberSoft : COLORS.surfaceMuted}
          iconColor={offlineCount > 0 ? COLORS.amber : COLORS.inkSecondary}
          title="Offline GPS Queue"
          subtitle={
            offlineCount > 0
              ? `${offlineCount} buffered coordinate${offlineCount === 1 ? '' : 's'} awaiting upload`
              : 'All shift telemetry synced to server'
          }
          right={
            <TouchableOpacity
              style={[styles.inlinePillBtn, syncingQueue && { opacity: 0.6 }]}
              onPress={handleSyncOfflineQueue}
              disabled={syncingQueue}
            >
              {syncingQueue ? (
                <ActivityIndicator size="small" color={COLORS.ink} />
              ) : (
                <Text style={styles.inlinePillText}>Sync</Text>
              )}
            </TouchableOpacity>
          }
        />

        <SettingsRow
          icon="battery-charging-outline"
          iconBg={COLORS.amberSoft}
          iconColor={COLORS.amber}
          title="Android Battery Safeguard"
          subtitle={`${batteryProfile.brand} background GPS reliability`}
          onPress={() => setShowBatteryModal(true)}
        />

        <SettingsRow
          icon="cloud-download-outline"
          iconBg="#ECFDF5"
          iconColor={COLORS.emerald}
          title="Check for Updates"
          subtitle={checkingUpdate ? 'Checking latest release...' : `Current version v${appVersion}`}
          onPress={checkingUpdate ? undefined : handleCheckForUpdates}
          right={
            checkingUpdate ? (
              <ActivityIndicator size="small" color={COLORS.emerald} />
            ) : undefined
          }
          isLast={!ALLOW_SERVER_URL_OVERRIDE}
        />

        {ALLOW_SERVER_URL_OVERRIDE && (
          <SettingsRow
            icon="server-outline"
            iconBg={COLORS.surfaceMuted}
            iconColor={COLORS.inkSecondary}
            title="Server Endpoint"
            subtitle={serverUrl}
            onPress={openServerModal}
            isLast
          />
        )}
      </View>

      {/* Sign Out */}
      <TouchableOpacity style={styles.signOutBtn} onPress={confirmSignOut} activeOpacity={0.75}>
        <Ionicons name="log-out-outline" size={18} color={COLORS.danger} />
        <Text style={styles.signOutText}>Sign Out of JGM FieldForce</Text>
      </TouchableOpacity>

      <Text style={styles.footerText}>
        JGM Industries FieldForce · v{appVersion}
      </Text>
      <TouchableOpacity
        style={styles.architectBtn}
        onPress={() => Linking.openURL('https://manindra.in').catch(() => {})}
        activeOpacity={0.7}
      >
        <Text style={styles.architectText}>
          Architected by <Text style={styles.architectLink}>manindra.in</Text>
        </Text>
      </TouchableOpacity>

      {/* Battery Safeguard Modal */}
      <BatteryWarningModal
        visible={showBatteryModal}
        onClose={() => setShowBatteryModal(false)}
      />

      {/* Edit Profile Modal */}
      <Modal visible={editOpen} transparent animationType="slide" onRequestClose={() => setEditOpen(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit Profile</Text>
              <TouchableOpacity onPress={() => setEditOpen(false)} style={styles.modalCloseBtn}>
                <Ionicons name="close" size={20} color={COLORS.inkSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>Full Name</Text>
            <TextInput
              value={nameInput}
              onChangeText={setNameInput}
              placeholder="Your full name"
              placeholderTextColor={COLORS.inkSubtle}
              style={styles.input}
            />

            <Text style={styles.inputLabel}>Mobile Number</Text>
            <TextInput
              value={phoneInput}
              onChangeText={setPhoneInput}
              placeholder="+91-98XXXXXXXX"
              placeholderTextColor={COLORS.inkSubtle}
              keyboardType="phone-pad"
              style={styles.input}
            />

            <TouchableOpacity
              style={[styles.primaryModalBtn, savingProfile && { opacity: 0.65 }]}
              onPress={handleSaveProfile}
              disabled={savingProfile}
            >
              {savingProfile ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <Text style={styles.primaryModalBtnText}>Save Changes</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Change Password Modal */}
      <Modal visible={pwdOpen} transparent animationType="slide" onRequestClose={() => setPwdOpen(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Change Password</Text>
              <TouchableOpacity onPress={() => setPwdOpen(false)} style={styles.modalCloseBtn}>
                <Ionicons name="close" size={20} color={COLORS.inkSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>Current Password</Text>
            <TextInput
              value={currentPassword}
              onChangeText={setCurrentPassword}
              secureTextEntry
              placeholder="Enter current password"
              placeholderTextColor={COLORS.inkSubtle}
              style={styles.input}
            />

            <Text style={styles.inputLabel}>New Password</Text>
            <TextInput
              value={newPassword}
              onChangeText={setNewPassword}
              secureTextEntry
              placeholder="Minimum 8 characters"
              placeholderTextColor={COLORS.inkSubtle}
              style={styles.input}
            />

            <Text style={styles.inputLabel}>Confirm New Password</Text>
            <TextInput
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry
              placeholder="Re-enter new password"
              placeholderTextColor={COLORS.inkSubtle}
              style={styles.input}
            />

            <TouchableOpacity
              style={[styles.primaryModalBtn, savingPwd && { opacity: 0.65 }]}
              onPress={handleChangePassword}
              disabled={savingPwd}
            >
              {savingPwd ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <Text style={styles.primaryModalBtnText}>Update Password</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Server URL Modal */}
      <Modal visible={serverOpen} transparent animationType="slide" onRequestClose={() => setServerOpen(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Server Endpoint</Text>
              <TouchableOpacity onPress={() => setServerOpen(false)} style={styles.modalCloseBtn}>
                <Ionicons name="close" size={20} color={COLORS.inkSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalHint}>
              Point the field app to your production domain or local LAN test server.
            </Text>

            <Text style={styles.inputLabel}>API Base URL</Text>
            <TextInput
              value={serverInput}
              onChangeText={setServerInput}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://track.jgmindustries.in"
              placeholderTextColor={COLORS.inkSubtle}
              style={styles.input}
            />

            <View style={styles.modalBtnRow}>
              <TouchableOpacity
                style={styles.secondaryModalBtn}
                onPress={handleResetServer}
                disabled={savingServer}
              >
                <Text style={styles.secondaryModalBtnText}>Reset Default</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryModalBtn, { flex: 1, marginTop: 0 }, savingServer && { opacity: 0.65 }]}
                onPress={handleSaveServer}
                disabled={savingServer}
              >
                {savingServer ? (
                  <ActivityIndicator color={COLORS.white} />
                ) : (
                  <Text style={styles.primaryModalBtnText}>Save Endpoint</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Profile Picture Action Sheet */}
      <Modal
        visible={avatarSheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setAvatarSheetOpen(false)}
      >
        <TouchableOpacity
          activeOpacity={1}
          style={styles.modalBackdrop}
          onPress={() => setAvatarSheetOpen(false)}
        >
          <View style={styles.modalSheet} onStartShouldSetResponder={() => true}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Profile Picture</Text>
              <TouchableOpacity
                onPress={() => setAvatarSheetOpen(false)}
                style={styles.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color={COLORS.inkSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalHint}>
              Upload a clear headshot so your guider and control room can identify you instantly.
            </Text>

            <TouchableOpacity
              style={styles.avatarSheetBtn}
              activeOpacity={0.75}
              onPress={() => {
                setAvatarSheetOpen(false);
                setTimeout(pickAvatarFromCamera, 180);
              }}
            >
              <View style={[styles.rowIconWrap, { backgroundColor: COLORS.amberSoft }]}>
                <Ionicons name="camera-outline" size={19} color={COLORS.amberDark} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>Take Photo</Text>
                <Text style={styles.rowSubtitle}>Capture using front camera</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={COLORS.inkSubtle} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.avatarSheetBtn}
              activeOpacity={0.75}
              onPress={() => {
                setAvatarSheetOpen(false);
                setTimeout(pickAvatarFromGallery, 180);
              }}
            >
              <View style={[styles.rowIconWrap, { backgroundColor: COLORS.infoSoft }]}>
                <Ionicons name="images-outline" size={19} color={COLORS.info} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>Choose from Gallery</Text>
                <Text style={styles.rowSubtitle}>Pick an existing photo from your phone</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={COLORS.inkSubtle} />
            </TouchableOpacity>

            {user?.avatarUrl ? (
              <TouchableOpacity
                style={[styles.avatarSheetBtn, { borderColor: '#FECACA', backgroundColor: '#FEF2F2' }]}
                activeOpacity={0.75}
                onPress={() => {
                  setAvatarSheetOpen(false);
                  handleRemoveAvatar();
                }}
              >
                <View style={[styles.rowIconWrap, { backgroundColor: '#FEE2E2' }]}>
                  <Ionicons name="trash-outline" size={19} color={COLORS.danger} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: COLORS.danger }]}>Remove Photo</Text>
                  <Text style={styles.rowSubtitle}>Switch back to initials badge</Text>
                </View>
              </TouchableOpacity>
            ) : null}
          </View>
        </TouchableOpacity>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.canvas },
  content: { paddingHorizontal: 18, paddingBottom: 116 },

  pageTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: COLORS.ink,
    letterSpacing: -0.6,
  },
  editPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 13,
    paddingVertical: 7,
    ...SHADOW.subtle,
  },
  editPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.ink,
  },
  profileCenter: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  avatarRing: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: COLORS.white,
    padding: 3,
    justifyContent: 'center',
    alignItems: 'center',
    ...SHADOW.card,
  },
  avatarInner: {
    width: '100%',
    height: '100%',
    borderRadius: 43,
    backgroundColor: COLORS.chrome,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  avatarLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10, 15, 28, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCamBadge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: COLORS.chrome,
    borderWidth: 2.5,
    borderColor: COLORS.canvas,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: COLORS.white,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  heroName: {
    marginTop: 14,
    color: COLORS.ink,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 7,
    marginTop: 7,
  },
  rolePill: {
    backgroundColor: COLORS.cobaltSoft,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 3.5,
  },
  rolePillText: {
    color: COLORS.cobalt,
    fontSize: 11.5,
    fontWeight: '700',
  },
  codePill: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  codePillText: {
    color: COLORS.inkSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  contactLine: {
    marginTop: 6,
    fontSize: 13,
    fontWeight: '500',
    color: COLORS.inkMuted,
  },

  sectionHeader: {
    marginTop: 22,
    marginBottom: 8,
    marginLeft: 4,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: COLORS.inkMuted,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
    ...SHADOW.card,
  },

  guiderWrap: { padding: 15 },
  guiderTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  guiderAvatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  guiderAvatarImg: {
    width: '100%',
    height: '100%',
  },
  guiderAvatarText: {
    color: COLORS.chrome,
    fontWeight: '800',
    fontSize: 15,
  },
  guiderInfo: { flex: 1 },
  guiderName: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.ink,
  },
  guiderRole: {
    fontSize: 12,
    color: COLORS.inkMuted,
    marginTop: 1,
  },
  guiderContact: {
    fontSize: 12,
    color: COLORS.inkSecondary,
    marginTop: 2,
  },
  guiderActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  guiderActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  guiderCallBtn: {
    backgroundColor: COLORS.emeraldSoft,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  guiderCallText: {
    color: COLORS.emerald,
    fontSize: 13,
    fontWeight: '700',
  },
  guiderChatBtn: {
    backgroundColor: COLORS.chrome,
  },
  guiderChatText: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: '700',
  },
  unassignedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 14,
    gap: 12,
  },
  rowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  rowIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTextWrap: { flex: 1 },
  rowTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.ink,
  },
  rowSubtitle: {
    fontSize: 12,
    color: COLORS.inkMuted,
    marginTop: 2,
  },
  rowRight: { marginLeft: 8 },
  inlinePillBtn: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minWidth: 54,
    alignItems: 'center',
  },
  inlinePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.ink,
  },

  signOutBtn: {
    marginTop: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: RADIUS.lg,
    paddingVertical: 14,
  },
  signOutText: {
    color: COLORS.danger,
    fontSize: 14,
    fontWeight: '700',
  },
  footerText: {
    marginTop: 16,
    textAlign: 'center',
    fontSize: 11,
    color: COLORS.inkSubtle,
  },
  architectBtn: {
    marginTop: 5,
    alignItems: 'center',
    paddingVertical: 2,
  },
  architectText: {
    fontSize: 11,
    color: COLORS.inkSubtle,
  },
  architectLink: {
    fontWeight: '700',
    color: COLORS.inkSecondary,
  },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(11, 19, 32, 0.58)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 30,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.ink,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalHint: {
    fontSize: 12,
    color: COLORS.inkMuted,
    lineHeight: 18,
    marginBottom: 8,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.inkSecondary,
    marginTop: 10,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.canvas,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: COLORS.ink,
  },
  primaryModalBtn: {
    marginTop: 18,
    backgroundColor: COLORS.chrome,
    borderRadius: RADIUS.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryModalBtnText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: '700',
  },
  modalBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  secondaryModalBtn: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryModalBtnText: {
    color: COLORS.inkSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  avatarSheetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    marginTop: 10,
  },
});
