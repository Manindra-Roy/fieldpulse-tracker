import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';
import * as SecureStore from 'expo-secure-store';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../services/api';
import { acquireFastPosition, startReliableForegroundWatch } from '../services/locationFix';
import { haversineMeters } from '../utils/geo';
import ProximityRadar from '../components/ProximityRadar';
import { COLORS, RADIUS, SHADOW } from '../theme/tokens';

const MAX_CHECKIN_DISTANCE_M = 100;
const PENDING_PICKER_PURPOSE_KEY = 'jgm_pending_picker_purpose';
const CATEGORY_PRESETS = ['Dealer', 'Retailer', 'Contractor', 'Distributor'];
const OUTCOME_PRESETS = ['Order Taken', 'Interested', 'Follow-Up', 'Not Available'];

export default function CheckInScreen({ route, navigation }) {
  const { subscribePinEvents, appSettings } = useAuth();
  const requireOutcomeForm = Boolean(appSettings?.requireVisitOutcomeForm);
  const routePin = route?.params?.pin;
  const [pin, setPin] = useState(routePin || null);
  const [gpsRetryNonce, setGpsRetryNonce] = useState(0);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [capturedUri, setCapturedUri] = useState(null);
  const [currentLoc, setCurrentLoc] = useState(null);
  const [distanceMeters, setDistanceMeters] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const isMountedRef = useRef(true);
  const cameraRef = useRef(null);
  const currentLocRef = useRef(null);
  const gpsErrorRef = useRef('');
  currentLocRef.current = currentLoc;
  gpsErrorRef.current = gpsError;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Check-Out form fields
  const [leadName, setLeadName] = useState('');
  const [leadPhone, setLeadPhone] = useState('');
  const [category, setCategory] = useState('Dealer');
  const [outcome, setOutcome] = useState('Interested');
  const [materialsGiven, setMaterialsGiven] = useState('');
  const [remarks, setRemarks] = useState('');

  // Reset screen state on different pin, or sync status updates when re-opening same pin
  const prevPinIdRef = useRef(routePin?._id || null);
  useEffect(() => {
    if (!routePin?._id) return;
    setPin(routePin);
    if (prevPinIdRef.current !== routePin._id) {
      prevPinIdRef.current = routePin._id;
      setCapturedUri(null);
      setDistanceMeters(null);
      setLeadName('');
      setLeadPhone('');
      setCategory('Dealer');
      setOutcome('Interested');
      setMaterialsGiven('');
      setRemarks('');
    }
  }, [routePin?._id, routePin?.status, routePin?.updatedAt]);

  // Recover photo ONLY if Android killed RN Activity while Check-In native live camera was open for this pin
  useEffect(() => {
    (async () => {
      try {
        const rawPurpose = await SecureStore.getItemAsync(PENDING_PICKER_PURPOSE_KEY).catch(() => null);
        if (!rawPurpose) return;
        let parsed = null;
        try {
          parsed = JSON.parse(rawPurpose);
        } catch {
          parsed = { purpose: rawPurpose, pinId: null };
        }
        if (parsed?.purpose !== 'checkin_camera') return;
        if (parsed.pinId && parsed.pinId !== routePin?._id) return;
        await SecureStore.deleteItemAsync(PENDING_PICKER_PURPOSE_KEY).catch(() => {});
        const pending = await ImagePicker.getPendingResultAsync?.();
        const first = Array.isArray(pending) ? pending[0] : pending;
        const uri = first && !first.canceled ? first.assets?.[0]?.uri : null;
        if (uri && isMountedRef.current) {
          await compressAndStorePhoto(uri);
        }
      } catch {
        // ignore recovery errors
      }
    })();
  }, [routePin?._id]);

  // Subscribe to real-time pin updates (avoids stale latestPinEvent reverting arrived -> assigned)
  useEffect(() => {
    if (!pin?._id) return undefined;
    return subscribePinEvents((evt) => {
      if (evt?.pin?._id === pin._id) {
        setPin(evt.pin);
      }
    });
  }, [subscribePinEvents, pin?._id]);

  // Auto-restart GPS watcher ONLY if GPS wasn't locked or errored when returning to foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && (!currentLocRef.current || gpsErrorRef.current)) {
        setGpsRetryNonce((n) => n + 1);
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!pin || pin.status !== 'assigned' || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) {
      return undefined;
    }
    setGpsError('');
    return startReliableForegroundWatch({
      timeInterval: 3000,
      allowStaleSeed: true,
      promptIfNeeded: true,
      onLocation: (coords) => {
        if (!isMountedRef.current) return;
        setGpsError('');
        setCurrentLoc(coords);
        const dist = Math.round(
          haversineMeters(coords.latitude, coords.longitude, pin.lat, pin.lng)
        );
        setDistanceMeters(dist);
      },
      onError: (msg) => {
        if (!isMountedRef.current) return;
        setGpsError(msg || 'Unable to start GPS watcher. Check Location Services.');
      },
    });
  }, [pin?.status, pin?.lat, pin?.lng, gpsRetryNonce]);

  async function compressAndStorePhoto(rawUri) {
    // Compress photo via expo-image-manipulator per AGENTS.md Rule 5 (width: 1024, compress: 0.65)
    const compressed = await ImageManipulator.manipulateAsync(
      rawUri,
      [{ resize: { width: 1024 } }],
      { compress: 0.65, format: ImageManipulator.SaveFormat.JPEG }
    );
    setCapturedUri(compressed.uri);
  }

  function showPermissionSettingsAlert() {
    Alert.alert(
      'Camera Permission Required',
      'Allow Camera access for JGM ONE in Android Settings to capture live check-in photos.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open Settings', onPress: () => Linking.openSettings() },
      ]
    );
  }

  // Primary: Native Android live camera (no gallery) — reliable across all Android OEMs
  async function openNativeLiveCamera() {
    if (capturing) return;
    setCapturing(true);
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        if (!perm.canAskAgain) {
          showPermissionSettingsAlert();
        } else {
          Alert.alert('Camera Required', 'Live camera permission is required for check-in proof.');
        }
        return;
      }

      let result;
      try {
        await SecureStore.setItemAsync(
          PENDING_PICKER_PURPOSE_KEY,
          JSON.stringify({ purpose: 'checkin_camera', pinId: pin?._id || null })
        ).catch(() => {});
        result = await ImagePicker.launchCameraAsync({
          mediaTypes: ['images'],
          cameraType: ImagePicker.CameraType.back,
          allowsEditing: false,
          quality: 0.85,
        });
      } catch (camErr) {
        await SecureStore.deleteItemAsync(PENDING_PICKER_PURPOSE_KEY).catch(() => {});
        console.warn('[CheckIn] Native camera fallback to in-app camera:', camErr.message);
        await openInAppCamera();
        return;
      } finally {
        await SecureStore.deleteItemAsync(PENDING_PICKER_PURPOSE_KEY).catch(() => {});
      }

      if (result.canceled || !result.assets?.[0]?.uri) {
        return;
      }

      await compressAndStorePhoto(result.assets[0].uri);
    } catch (err) {
      Alert.alert('Photo Error', err.message || 'Could not process captured photo. Please retry.');
    } finally {
      setCapturing(false);
    }
  }

  // Fallback: Full-screen Modal in-app CameraView with onCameraReady & error handling
  async function openInAppCamera() {
    if (!cameraPermission?.granted) {
      const perm = await requestCameraPermission();
      if (!perm.granted) {
        if (!perm.canAskAgain) {
          showPermissionSettingsAlert();
        } else {
          Alert.alert('Camera Required', 'Live camera permission is required for check-in proof.');
        }
        return;
      }
    }
    setCameraReady(false);
    setCameraOpen(true);
  }

  async function handleTakeInAppPhoto() {
    if (!cameraRef.current || !cameraReady || capturing) return;
    setCapturing(true);
    try {
      const raw = await cameraRef.current.takePictureAsync({
        quality: 0.8,
        skipProcessing: false,
      });
      if (!raw?.uri) {
        throw new Error('No image returned from camera');
      }
      await compressAndStorePhoto(raw.uri);
      setCameraOpen(false);
    } catch (err) {
      Alert.alert('Camera Error', err.message || 'Could not capture photo. Try Native Camera.');
    } finally {
      setCapturing(false);
    }
  }

  async function handleCheckIn() {
    if (submittingRef.current) return;
    if (!capturedUri) {
      Alert.alert('Photo Required', 'Take a live camera photo at the location before checking in.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      let locToUse = currentLoc;
      let distToUse = distanceMeters;

      // Refresh once if no fix yet or fix is older than 60s
      if (!locToUse || (locToUse.timestamp && Date.now() - locToUse.timestamp > 60000)) {
        try {
          const fresh = await acquireFastPosition({ maxCacheAgeMs: 60000, promptIfNeeded: true });
          if (fresh?.coords) {
            locToUse = { ...fresh.coords, timestamp: fresh.timestamp || Date.now() };
            distToUse = Math.round(
              haversineMeters(locToUse.latitude, locToUse.longitude, pin.lat, pin.lng)
            );
            setCurrentLoc(locToUse);
            setDistanceMeters(distToUse);
          }
        } catch {
          // fall back to existing locToUse if available
        }
      }

      if (!locToUse) {
        Alert.alert('Waiting for GPS', 'Please wait for a GPS lock or move near an open area.');
        return;
      }
      if (distToUse === null || distToUse > MAX_CHECKIN_DISTANCE_M) {
        Alert.alert(
          'Too Far From Pin',
          `You are currently ${distToUse ?? '?'}m away. Move within ${MAX_CHECKIN_DISTANCE_M}m of the pin to check in.`
        );
        return;
      }

      const formData = new FormData();
      formData.append('lat', String(locToUse.latitude));
      formData.append('lng', String(locToUse.longitude));
      formData.append('accuracy', String(locToUse.accuracy ?? 15));
      formData.append('photo', {
        uri: capturedUri,
        name: `checkin_${pin._id}.jpg`,
        type: 'image/jpeg',
      });

      const res = await apiRequest(`/api/pins/${pin._id}/check-in`, {
        method: 'POST',
        body: formData,
      });
      if (!isMountedRef.current) return;
      setPin(res.pin);
      if (res.autoCompleted || res.pin?.status === 'completed') {
        Alert.alert(
          'Visit Verified & Completed',
          `Location & live photo verified at ${res.distanceMeters}m from pin.`,
          [{ text: 'OK', onPress: () => isMountedRef.current && navigation.goBack() }]
        );
      } else {
        Alert.alert('Geo-Verified Check-In', `Checked in at ${res.distanceMeters}m from pin!`);
      }
    } catch (err) {
      if (isMountedRef.current) {
        Alert.alert('Check-In Blocked', err.message || 'Could not complete check-in');
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setSubmitting(false);
    }
  }

  async function handleCheckOut() {
    if (submittingRef.current) return;
    if (!leadName.trim() || !outcome.trim()) {
      Alert.alert('Required Fields', 'Enter Lead/Shop Contact Name and Visit Outcome.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await apiRequest(`/api/pins/${pin._id}/check-out`, {
        method: 'POST',
        body: {
          lat: currentLoc?.latitude,
          lng: currentLoc?.longitude,
          accuracy: currentLoc?.accuracy,
          leadName: leadName.trim(),
          leadPhone: leadPhone.trim(),
          category: category.trim(),
          outcome: outcome.trim(),
          materialsGiven: materialsGiven.trim(),
          remarks: remarks.trim(),
        },
      });
      if (!isMountedRef.current) return;
      setPin(res.pin);
      Alert.alert('Visit Completed', 'Check-out saved and visit counter updated.', [
        { text: 'OK', onPress: () => isMountedRef.current && navigation.goBack() },
      ]);
    } catch (err) {
      if (isMountedRef.current) {
        Alert.alert('Check-Out Failed', err.message || 'Could not complete visit');
      }
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setSubmitting(false);
    }
  }

  if (!pin) {
    return (
      <View style={[styles.container, { alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
        <Text style={styles.pinTitle}>Pin not found</Text>
        <TouchableOpacity style={[styles.secondaryBtn, { marginTop: 14, paddingHorizontal: 20 }]} onPress={() => navigation.goBack()}>
          <Text style={styles.secondaryBtnText}>Back to Pins</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const withinFence = distanceMeters !== null && distanceMeters <= MAX_CHECKIN_DISTANCE_M;
  const acquiringGps = !gpsError && distanceMeters === null;

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={84}
    >
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <StatusBar style="dark" backgroundColor={COLORS.surface} />
        {/* 2-Step Check-In Progress Stepper (shown only when Visit Outcome Form is enabled or pin is already arrived) */}
        {pin.status !== 'cancelled' && (requireOutcomeForm || pin.status === 'arrived') && (
          <View style={styles.stepper}>
            <View style={styles.stepItem}>
              <View
                style={[
                  styles.stepCircle,
                  pin.status !== 'assigned' ? styles.stepCircleDone : styles.stepCircleActive,
                ]}
              >
                {pin.status !== 'assigned' ? (
                  <Ionicons name="checkmark" size={13} color={COLORS.white} />
                ) : (
                  <Text style={styles.stepNumActive}>1</Text>
                )}
              </View>
              <Text style={styles.stepLabel}>Photo &amp; GPS</Text>
            </View>
            <View
              style={[
                styles.stepLine,
                pin.status !== 'assigned' && styles.stepLineDone,
              ]}
            />
            <View style={styles.stepItem}>
              <View
                style={[
                  styles.stepCircle,
                  pin.status === 'completed'
                    ? styles.stepCircleDone
                    : pin.status === 'arrived'
                      ? styles.stepCircleActive
                      : styles.stepCircleIdle,
                ]}
              >
                {pin.status === 'completed' ? (
                  <Ionicons name="checkmark" size={13} color={COLORS.white} />
                ) : (
                  <Text
                    style={
                      pin.status === 'arrived' ? styles.stepNumActive : styles.stepNumIdle
                    }
                  >
                    2
                  </Text>
                )}
              </View>
              <Text style={styles.stepLabel}>Visit Outcome</Text>
            </View>
          </View>
        )}

        {pin.status === 'assigned' && (
          <ProximityRadar
            title={pin.title}
            address={pin.address}
            distanceMeters={distanceMeters}
            maxDistance={MAX_CHECKIN_DISTANCE_M}
            gpsError={gpsError}
          />
        )}

        {pin.status === 'completed' || pin.status === 'cancelled' ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              {pin.status === 'completed' ? 'Visit Completed' : 'Pin Cancelled'}
            </Text>
            <Text style={styles.pinSub}>
              {pin.status === 'completed'
                ? pin.leadName
                  ? `Completed visit for ${pin.leadName} (${pin.outcome || 'Recorded'}).`
                  : `Location & live camera photo verified (${pin.outcome || 'Verified'}).`
                : pin.remarks || 'This pin assignment was cancelled by your Guider.'}
            </Text>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => navigation.goBack()}>
              <Text style={styles.secondaryBtnText}>Back to Field Pins</Text>
            </TouchableOpacity>
          </View>
        ) : pin.status === 'assigned' ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              {requireOutcomeForm
                ? 'Step 1 · Live Camera Proof (No Gallery)'
                : 'Live Camera Proof (No Gallery)'}
            </Text>
            {capturedUri ? (
              <Image source={{ uri: capturedUri }} style={styles.preview} />
            ) : (
              <View style={styles.placeholder}>
                <Ionicons name="camera-outline" size={28} color={COLORS.inkSubtle} />
                <Text style={styles.placeholderText}>No live check-in photo captured yet</Text>
              </View>
            )}

            <TouchableOpacity
              style={[styles.secondaryBtn, capturing && styles.disabledBtn]}
              disabled={capturing}
              onPress={openNativeLiveCamera}
            >
              {capturing ? (
                <ActivityIndicator color={COLORS.ink} />
              ) : (
                <>
                  <Ionicons name="camera" size={17} color={COLORS.ink} />
                  <Text style={styles.secondaryBtnText}>
                    {capturedUri ? 'Retake Live Camera Photo' : 'Open Live Camera'}
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.fallbackCamLink}
              disabled={capturing}
              onPress={openInAppCamera}
            >
              <Text style={styles.fallbackCamText}>Use In-App Camera Viewfinder</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.primaryBtn,
                (!withinFence || !capturedUri || submitting) && styles.disabledBtn,
              ]}
              disabled={!withinFence || !capturedUri || submitting}
              onPress={handleCheckIn}
            >
              {submitting ? (
                <ActivityIndicator color={COLORS.white} />
              ) : (
                <>
                  <Ionicons name="shield-checkmark" size={17} color="#F59E0B" />
                  <Text style={styles.primaryBtnText}>
                    {requireOutcomeForm
                      ? 'Verify Location & Check-In'
                      : 'Verify Location & Complete Visit'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Step 2: Visit Outcome & Check-Out</Text>

            <Text style={styles.label}>Lead / Shop Contact Name *</Text>
            <TextInput
              style={styles.input}
              value={leadName}
              onChangeText={setLeadName}
              placeholder="e.g., Ramesh Gupta"
            />

            <Text style={styles.label}>Contact Phone</Text>
            <TextInput
              style={styles.input}
              value={leadPhone}
              onChangeText={setLeadPhone}
              placeholder="+91-98..."
              keyboardType="phone-pad"
            />

            <Text style={styles.label}>Category</Text>
            <View style={styles.chipRow}>
              {CATEGORY_PRESETS.map((opt) => {
                const selected = category.trim().toLowerCase() === opt.toLowerCase();
                return (
                  <TouchableOpacity
                    key={opt}
                    style={[styles.presetChip, selected && styles.presetChipActive]}
                    onPress={() => setCategory(opt)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.presetChipText, selected && styles.presetChipTextActive]}>
                      {opt}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TextInput style={styles.input} value={category} onChangeText={setCategory} />

            <Text style={styles.label}>Visit Outcome *</Text>
            <View style={styles.chipRow}>
              {OUTCOME_PRESETS.map((opt) => {
                const selected = outcome.trim().toLowerCase() === opt.toLowerCase();
                return (
                  <TouchableOpacity
                    key={opt}
                    style={[styles.presetChip, selected && styles.presetChipActive]}
                    onPress={() => setOutcome(opt)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.presetChipText, selected && styles.presetChipTextActive]}>
                      {opt}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TextInput
              style={styles.input}
              value={outcome}
              onChangeText={setOutcome}
              placeholder="Order Taken / Interested / Follow-Up / Closed"
            />

            <Text style={styles.label}>Marketing Materials Given</Text>
            <TextInput
              style={styles.input}
              value={materialsGiven}
              onChangeText={setMaterialsGiven}
              placeholder="Brochures, Sample Kit, Rate Card"
            />

            <Text style={styles.label}>Remarks</Text>
            <TextInput
              style={[styles.input, { height: 72, textAlignVertical: 'top' }]}
              value={remarks}
              onChangeText={setRemarks}
              multiline
              placeholder="Additional dealer feedback..."
            />

            <TouchableOpacity
              style={[styles.primaryBtn, submitting && styles.disabledBtn]}
              disabled={submitting}
              onPress={handleCheckOut}
            >
              {submitting ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.primaryBtnText}>Complete Visit & Check-Out</Text>
              )}
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* Hardened Full-Screen In-App Camera Modal Fallback */}
      <Modal
        visible={cameraOpen}
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => {
          if (!capturing) setCameraOpen(false);
        }}
      >
        <View style={styles.cameraContainer}>
          <CameraView
            ref={cameraRef}
            style={styles.camera}
            facing="back"
            mode="picture"
            onCameraReady={() => setCameraReady(true)}
            onMountError={(e) => {
              setCameraOpen(false);
              Alert.alert(
                'Camera Hardware Unavailable',
                e?.message || 'Camera could not start. Close other apps using the camera and retry.'
              );
            }}
          />
          {!cameraReady && (
            <View style={styles.cameraLoadingOverlay}>
              <ActivityIndicator size="large" color="#ffffff" />
              <Text style={styles.cameraLoadingText}>Starting camera...</Text>
            </View>
          )}
          <View style={styles.cameraBar}>
            <TouchableOpacity
              style={[styles.cancelCamBtn, capturing && { opacity: 0.4 }]}
              disabled={capturing}
              onPress={() => setCameraOpen(false)}
            >
              <Text style={styles.cancelCamText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.shutterBtn, (!cameraReady || capturing) && { opacity: 0.45 }]}
              disabled={!cameraReady || capturing}
              onPress={handleTakeInAppPhoto}
            >
              {capturing ? (
                <ActivityIndicator color="#0f172a" />
              ) : (
                <View style={styles.shutterInner} />
              )}
            </TouchableOpacity>
            <View style={{ width: 64 }} />
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.canvas },
  content: { padding: 16, paddingBottom: 112 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOW.card,
  },
  pinTitle: { fontSize: 17, fontWeight: '800', color: COLORS.ink },
  pinSub: { fontSize: 13, color: COLORS.inkMuted, marginTop: 4 },
  distanceBanner: {
    marginTop: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  distanceText: { fontSize: 13, fontWeight: '700' },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: COLORS.ink, marginBottom: 12 },
  preview: { width: '100%', height: 220, borderRadius: RADIUS.md, marginBottom: 12 },
  placeholder: {
    height: 150,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.canvas,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 12,
  },
  placeholderText: { color: COLORS.inkMuted, fontSize: 12, fontWeight: '600' },
  label: { fontSize: 12, fontWeight: '700', color: COLORS.inkSecondary, marginTop: 10, marginBottom: 5 },
  input: {
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.md,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
    color: COLORS.ink,
    backgroundColor: COLORS.canvas,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.md,
    paddingVertical: 13,
    marginBottom: 8,
  },
  secondaryBtnText: { color: COLORS.ink, fontWeight: '700', fontSize: 14 },
  fallbackCamLink: {
    alignItems: 'center',
    paddingVertical: 6,
    marginBottom: 4,
  },
  fallbackCamText: {
    color: COLORS.amber,
    fontSize: 12,
    fontWeight: '700',
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.chrome,
    borderRadius: RADIUS.md,
    paddingVertical: 14,
    marginTop: 10,
  },
  disabledBtn: { opacity: 0.45 },
  primaryBtnText: { color: COLORS.white, fontWeight: '800', fontSize: 14 },
  cameraContainer: { flex: 1, backgroundColor: '#000000' },
  camera: { flex: 1 },
  cameraLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  cameraLoadingText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  cameraBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 28,
    backgroundColor: COLORS.chrome,
  },
  cancelCamBtn: { width: 64 },
  cancelCamText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  shutterBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 4,
    borderColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#ffffff',
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 16,
    paddingVertical: 11,
    marginBottom: 12,
  },
  stepItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  stepCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleActive: { backgroundColor: COLORS.chrome },
  stepCircleDone: { backgroundColor: COLORS.emerald },
  stepCircleIdle: { backgroundColor: COLORS.surfaceMuted, borderWidth: 1, borderColor: COLORS.borderStrong },
  stepNumActive: { color: '#F59E0B', fontSize: 12, fontWeight: '800' },
  stepNumIdle: { color: COLORS.inkMuted, fontSize: 12, fontWeight: '700' },
  stepLabel: { fontSize: 12, fontWeight: '700', color: COLORS.ink },
  stepLine: {
    flex: 1,
    height: 2,
    backgroundColor: COLORS.borderStrong,
    marginHorizontal: 10,
    borderRadius: 1,
  },
  stepLineDone: { backgroundColor: COLORS.emerald },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    marginBottom: 8,
  },
  presetChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.canvas,
  },
  presetChipActive: {
    backgroundColor: COLORS.chrome,
    borderColor: COLORS.chrome,
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.inkSecondary,
  },
  presetChipTextActive: {
    color: '#F59E0B',
    fontWeight: '700',
  },
});
