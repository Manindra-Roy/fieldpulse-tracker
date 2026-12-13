import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Easing,
  Image,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Battery from 'expo-battery';
import * as SecureStore from 'expo-secure-store';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { useLiveVoice } from '../context/LiveVoiceContext';
import { apiRequest } from '../services/api';
import { acquireFastPosition } from '../services/locationFix';
import {
  flushOfflineLocationQueue,
  hasBackgroundLocationPermission,
  isBackgroundTrackingActive,
  requestLocationPermissions,
  startBackgroundTracking,
  stopBackgroundTracking,
} from '../services/locationTask';
import { getQueuedLocationCount } from '../services/offlineQueue';
import { getOemBatteryProfile } from '../services/batteryOptimization';
import BatteryWarningModal from '../components/BatteryWarningModal';
import LocationDisclosureModal from '../components/LocationDisclosureModal';
import SlideToShift from '../components/SlideToShift';
import { PulsingDot, ScalePressable } from '../components/SmoothUI';
import { formatTimeIST, getTodayIST } from '../utils/formatters';
import { buildGoogleMapsNavUrl } from '../utils/geo';
import { COLORS, RADIUS, SHADOW, getInitials } from '../theme/tokens';

const BATTERY_ACK_KEY = 'jgm_battery_warning_ack_v1';
const CACHED_SHIFT_KEY = 'jgm_cached_shift_today';

const BRAND_GREEN = '#16A34A';
const BRAND_GREEN_DARK = '#15803D';
const BRAND_GREEN_SOFT = '#F0FDF4';
const BRAND_GREEN_BORDER = '#BBF7D0';
const TERRACOTTA = '#C2571A';
const TERRACOTTA_SOFT = '#FFF7ED';

function getTimeGreeting() {
  const hr = new Date().getHours();
  if (hr < 12) return 'Good morning';
  if (hr < 17) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Animated 3-bar mini voice equalizer for the Bento Voice tile.
 */
function BentoVoiceBars({ active }) {
  const b1 = useRef(new Animated.Value(0.35)).current;
  const b2 = useRef(new Animated.Value(0.8)).current;
  const b3 = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    if (!active) {
      b1.setValue(0.35);
      b2.setValue(0.55);
      b3.setValue(0.35);
      return undefined;
    }
    const wave = (val, dur, lo, hi) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(val, { toValue: hi, duration: dur, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(val, { toValue: lo, duration: dur, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ])
      );
    const anims = [wave(b1, 360, 0.25, 1), wave(b2, 280, 0.35, 1), wave(b3, 410, 0.25, 0.95)];
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [active, b1, b2, b3]);

  return (
    <View style={styles.eqRow}>
      {[b1, b2, b3].map((v, i) => (
        <Animated.View
          key={i}
          style={[
            styles.eqBar,
            {
              backgroundColor: active ? BRAND_GREEN : '#9CA3AF',
              transform: [{ scaleY: v }],
            },
          ]}
        />
      ))}
    </View>
  );
}

/**
 * Pure React Native circular progress ring (JGM Brand Green Activity Ring).
 */
function VisitProgressRing({ completed = 0, total = 0, size = 86, strokeWidth = 8 }) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, completed / total)) : completed > 0 ? 1 : 0;
  const deg = ratio * 360;
  const rightDeg = Math.min(180, deg);
  const leftDeg = Math.max(0, deg - 180);
  const half = size / 2;
  const activeColor = ratio >= 1 && total > 0 ? BRAND_GREEN : '#22C55E';

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: half,
          borderWidth: strokeWidth,
          borderColor: '#ECF3EB',
        }}
      />
      <View style={{ position: 'absolute', width: half, height: size, right: 0, overflow: 'hidden' }}>
        <View
          style={{
            width: size,
            height: size,
            marginLeft: -half,
            borderRadius: half,
            borderWidth: strokeWidth,
            borderColor: 'transparent',
            borderTopColor: rightDeg > 0 ? activeColor : 'transparent',
            borderRightColor: rightDeg > 0 ? activeColor : 'transparent',
            transform: [{ rotate: `${-135 + rightDeg}deg` }],
          }}
        />
      </View>
      {leftDeg > 0 && (
        <View style={{ position: 'absolute', width: half, height: size, left: 0, overflow: 'hidden' }}>
          <View
            style={{
              width: size,
              height: size,
              borderRadius: half,
              borderWidth: strokeWidth,
              borderColor: 'transparent',
              borderBottomColor: activeColor,
              borderLeftColor: activeColor,
              transform: [{ rotate: `${-135 + leftDeg}deg` }],
            }}
          />
        </View>
      )}
      <View style={{ alignItems: 'center' }}>
        <Text style={styles.ringPct}>
          {total > 0 ? `${Math.round(ratio * 100)}%` : `${completed}`}
        </Text>
        <Text style={styles.ringCaption}>{total > 0 ? 'VISITS' : 'DONE'}</Text>
      </View>
    </View>
  );
}

/**
 * Animated live shift journey bar showing Punch-In -> Live Pulse -> Punch-Out.
 */
function ShiftJourneyStrip({ punchedIn, completedShift, punchInTime, punchOutTime, trackingActive }) {
  const pulsePos = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!punchedIn) {
      pulsePos.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulsePos, {
          toValue: 1,
          duration: 2400,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulsePos, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [punchedIn, pulsePos]);

  const shimmerX = pulsePos.interpolate({ inputRange: [0, 1], outputRange: [-40, 120] });
  const shimmerOp = pulsePos.interpolate({ inputRange: [0, 0.2, 0.8, 1], outputRange: [0, 1, 1, 0] });

  return (
    <View style={styles.journeyWrap}>
      <View style={styles.journeyNode}>
        <View style={[styles.journeyDot, (punchedIn || completedShift) && styles.journeyDotActive]} />
        <Text style={styles.journeyLabel}>START</Text>
        <Text style={styles.journeyTime}>{formatTimeIST(punchInTime)}</Text>
      </View>

      <View style={styles.journeyCenter}>
        <View style={styles.journeyTrack}>
          <View
            style={[
              styles.journeyFill,
              {
                width: completedShift ? '100%' : punchedIn ? '55%' : '0%',
                backgroundColor: BRAND_GREEN,
              },
            ]}
          />
          {punchedIn && (
            <Animated.View
              style={[
                styles.journeyPulseRunner,
                { opacity: shimmerOp, transform: [{ translateX: shimmerX }] },
              ]}
            />
          )}
        </View>

        <View
          style={[
            styles.gpsStatusBadge,
            trackingActive ? styles.gpsStatusBadgeLive : styles.gpsStatusBadgeIdle,
          ]}
        >
          <PulsingDot
            active={trackingActive}
            size={6}
            color={trackingActive ? BRAND_GREEN : '#9CA3AF'}
          />
          <Text
            style={[
              styles.gpsStatusText,
              trackingActive && { color: BRAND_GREEN_DARK },
            ]}
          >
            {trackingActive ? 'GPS Live' : completedShift ? 'Logged' : 'Standby'}
          </Text>
        </View>
      </View>

      <View style={[styles.journeyNode, { alignItems: 'flex-end' }]}>
        <View style={[styles.journeyDot, completedShift && styles.journeyDotActive]} />
        <Text style={styles.journeyLabel}>END</Text>
        <Text style={styles.journeyTime}>{formatTimeIST(punchOutTime)}</Text>
      </View>
    </View>
  );
}

export default function HomeScreen({ navigation }) {
  const { user, subscribePinEvents } = useAuth();
  const { totalOnlineInVoice, voiceState } = useLiveVoice();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, 24);

  const [todayData, setTodayData] = useState(null);
  const [nextActivePin, setNextActivePin] = useState(null);
  const [activePinsCount, setActivePinsCount] = useState(0);
  const [trackingActive, setTrackingActive] = useState(false);
  const [needsBgPermission, setNeedsBgPermission] = useState(false);
  const [offlineCount, setOfflineCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [batteryModalVisible, setBatteryModalVisible] = useState(false);
  const [locationDisclosureVisible, setLocationDisclosureVisible] = useState(false);
  const locationDisclosureResolverRef = useRef(null);
  const [slidingShift, setSlidingShift] = useState(false);
  const [sliderResetNonce, setSliderResetNonce] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const punchingInRef = useRef(false);
  const punchingOutRef = useRef(false);
  const refreshInFlightRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const lastRefreshTsRef = useRef(0);

  const batteryProfile = getOemBatteryProfile();

  const isShiftLive = Boolean(todayData?.punchedIn);
  useEffect(() => {
    if (!isShiftLive) return undefined;
    setNowTick(Date.now());
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isShiftLive]);

  const refreshState = useCallback(async ({ force = false } = {}) => {
    const now = Date.now();
    if (!force && (refreshInFlightRef.current || now - lastRefreshTsRef.current < 3000)) return;
    const reqSeq = ++refreshSeqRef.current;
    refreshInFlightRef.current = true;
    lastRefreshTsRef.current = now;
    try {
      const todayIST = getTodayIST();
      const [data, isTracking, pinsRes] = await Promise.all([
        apiRequest('/api/attendance/today'),
        isBackgroundTrackingActive(),
        apiRequest(`/api/pins?mine=true&date=${todayIST}`).catch(() => ({ pins: [] })),
      ]);
      if (reqSeq !== refreshSeqRef.current) return null;
      setTodayData(data);
      setTrackingActive(isTracking);
      setOfflineCount(getQueuedLocationCount(user?.id));
      const activeList = (pinsRes?.pins || []).filter(
        (p) => p.status === 'assigned' || p.status === 'arrived'
      );
      setActivePinsCount(activeList.length);
      setNextActivePin(activeList[0] || null);
      if (user?.id) {
        SecureStore.setItemAsync(
          CACHED_SHIFT_KEY,
          JSON.stringify({ userId: user.id, data })
        ).catch(() => {});
      }

      if (punchingOutRef.current || punchingInRef.current) {
        return data;
      }

      if (data?.punchedIn && !isTracking) {
        const bgGranted = await hasBackgroundLocationPermission();
        if (bgGranted && !punchingOutRef.current && reqSeq === refreshSeqRef.current) {
          setNeedsBgPermission(false);
          startBackgroundTracking({ skipPermissionPrompt: true })
            .then((started) => setTrackingActive(Boolean(started)))
            .catch(() => {});
        } else if (!bgGranted) {
          setNeedsBgPermission(true);
        }
      } else if (!data?.punchedIn && isTracking) {
        // Server says off-duty (e.g. punched out elsewhere or expired shift): stop stale OS GPS service
        setNeedsBgPermission(false);
        stopBackgroundTracking({ drainAll: false })
          .then(() => setTrackingActive(false))
          .catch(() => {});
      } else {
        setNeedsBgPermission(false);
      }
      return data;
    } catch (err) {
      if (reqSeq !== refreshSeqRef.current) return null;
      console.warn('[Home] Failed to refresh shift status:', err.message);
      try {
        const raw = await SecureStore.getItemAsync(CACHED_SHIFT_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          const cached = parsed?.userId && parsed?.data ? parsed.data : null;
          if (cached && parsed.userId === user?.id && cached.date === getTodayIST()) {
            setTodayData((prev) => prev || cached);
          }
        }
      } catch {
        // ignore cache read error
      }
      return null;
    } finally {
      if (reqSeq === refreshSeqRef.current) {
        refreshInFlightRef.current = false;
        setLoading(false);
      }
    }
  }, [user?.id]);

  useFocusEffect(
    useCallback(() => {
      refreshState();
    }, [refreshState])
  );

  useEffect(() => {
    return subscribePinEvents(() => {
      refreshState({ force: true });
    });
  }, [subscribePinEvents, refreshState]);

  useEffect(() => {
    if (batteryProfile.isAggressiveOem) {
      SecureStore.getItemAsync(BATTERY_ACK_KEY)
        .then((ack) => {
          if (!ack) setBatteryModalVisible(true);
        })
        .catch(() => {});
    }

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        flushOfflineLocationQueue()
          .then((res) => setOfflineCount(res.remaining))
          .catch(() => {});
        refreshState();
      }
    });
    return () => sub.remove();
  }, [refreshState, batteryProfile.isAggressiveOem]);

  async function captureCurrentGpsAndBattery() {
    const pos = await acquireFastPosition({ maxCacheAgeMs: 180000, promptIfNeeded: true });

    let batteryPct = null;
    try {
      const lvl = await Battery.getBatteryLevelAsync();
      if (lvl >= 0) batteryPct = Math.round(lvl * 100);
    } catch {
      batteryPct = null;
    }
    return {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      battery: batteryPct,
    };
  }

  function promptBackgroundLocationDisclosure() {
    return new Promise((resolve) => {
      locationDisclosureResolverRef.current = resolve;
      setLocationDisclosureVisible(true);
    });
  }

  function resolveBackgroundLocationDisclosure(accepted) {
    setLocationDisclosureVisible(false);
    const resolver = locationDisclosureResolverRef.current;
    locationDisclosureResolverRef.current = null;
    if (resolver) resolver(Boolean(accepted));
  }

  async function handlePunchIn() {
    if (punchingInRef.current || punchingOutRef.current) return;
    punchingInRef.current = true;
    setActionLoading(true);
    let punchedInOnServer = false;
    try {
      const hasBg = await hasBackgroundLocationPermission();
      if (!hasBg) {
        const accepted = await promptBackgroundLocationDisclosure();
        if (!accepted) {
          setSliderResetNonce((n) => n + 1);
          return;
        }
      }
      await requestLocationPermissions();
      const gps = await captureCurrentGpsAndBattery();
      await apiRequest('/api/attendance/punch-in', {
        method: 'POST',
        body: gps,
      });
      punchedInOnServer = true;
      await startBackgroundTracking();
      setTrackingActive(true);
      setNeedsBgPermission(false);
      punchingInRef.current = false;
      await refreshState({ force: true });
      Alert.alert('Shift Started', 'You are now online with live background GPS tracking.');
    } catch (err) {
      punchingInRef.current = false;
      if (punchedInOnServer) {
        await refreshState({ force: true });
        Alert.alert(
          'Punched In (GPS Warning)',
          `Your shift started, but background GPS could not start: ${err.message || 'Check permissions'}`
        );
      } else {
        Alert.alert('Punch-In Failed', err.message || 'Could not complete Punch-In');
      }
    } finally {
      punchingInRef.current = false;
      setActionLoading(false);
    }
  }

  async function handlePunchOut() {
    if (punchingOutRef.current || punchingInRef.current) return;
    Alert.alert(
      'End Shift & Punch Out',
      'This stops live GPS tracking and calculates your final road-snapped mileage.',
      [
        {
          text: 'Cancel',
          style: 'cancel',
          onPress: () => setSliderResetNonce((n) => n + 1),
        },
        {
          text: 'Punch Out',
          style: 'destructive',
          onPress: async () => {
            if (punchingOutRef.current) return;
            punchingOutRef.current = true;
            setActionLoading(true);
            let stoppedTracking = false;
            try {
              await stopBackgroundTracking({ drainAll: true });
              stoppedTracking = true;
              setTrackingActive(false);

              const gps = await captureCurrentGpsAndBattery();
              const res = await apiRequest('/api/attendance/punch-out', {
                method: 'POST',
                timeoutMs: 45000,
                body: gps,
              });
              if (res?.summary) {
                setTodayData((prev) => ({
                  ...(prev || {}),
                  punchedIn: false,
                  completedShift: true,
                  summary: res.summary,
                }));
              }
              punchingOutRef.current = false;
              await refreshState({ force: true });
              Alert.alert(
                'Shift Completed',
                `Final Mileage: ${res.summary?.roadSnappedKm ?? 0} km (${res.osrm?.mileageSource || 'verified'}).`
              );
            } catch (err) {
              punchingOutRef.current = false;
              const reconciled = await refreshState({ force: true });
              if (stoppedTracking && (!reconciled || reconciled.punchedIn)) {
                startBackgroundTracking({ skipPermissionPrompt: true })
                  .then((ok) => setTrackingActive(Boolean(ok)))
                  .catch(() => {});
              }
              Alert.alert('Punch-Out Failed', err.message || 'Could not complete Punch-Out');
            } finally {
              punchingOutRef.current = false;
              setActionLoading(false);
            }
          },
        },
      ],
      { cancelable: true, onDismiss: () => setSliderResetNonce((n) => n + 1) }
    );
  }

  async function handleManualSync() {
    setSyncingQueue(true);
    try {
      const res = await flushOfflineLocationQueue({ drainAll: true });
      setOfflineCount(res.remaining);
      Alert.alert(
        'Offline Queue Sync',
        `Uploaded ${res.flushed} queued GPS points. Remaining: ${res.remaining}.`
      );
    } finally {
      setSyncingQueue(false);
    }
  }

  const summary = todayData?.summary;
  const punchedIn = Boolean(todayData?.punchedIn);
  const completedShift = Boolean(todayData?.completedShift);
  const liveKm = ((summary?.liveDistanceMeters || 0) / 1000).toFixed(1);
  const loggedKm =
    summary?.roadSnappedKm !== null && summary?.roadSnappedKm !== undefined
      ? Number(summary.roadSnappedKm).toFixed(1)
      : liveKm;
  const pendingPins = Math.max(
    activePinsCount,
    (todayData?.pinCounts?.assigned || 0) + (todayData?.pinCounts?.arrived || 0)
  );
  const visitsCompleted = summary?.visitsCompleted || 0;
  const totalTodayPins = visitsCompleted + pendingPins;
  const voiceLiveNow = voiceState?.status === 'connected';
  const firstName = (user?.name || 'Partner').trim().split(/\s+/)[0];

  const elapsedDuration = (() => {
    if (!punchedIn || !summary?.punchIn?.time) return null;
    const totalSec = Math.max(
      0,
      Math.floor((nowTick - new Date(summary.punchIn.time).getTime()) / 1000)
    );
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  })();

  const guiderLabel =
    user?.role === 'guider'
      ? 'Team Guider'
      : user?.guider?.name
        ? user.guider.name
        : 'Direct Ops';

  // Stylized sparkline bar heights driven gently by logged km
  const kmNum = parseFloat(loggedKm) || 0;
  const sparkBars = [
    Math.min(22, 8 + (kmNum > 0 ? 4 : 0)),
    Math.min(22, 10 + Math.round((kmNum * 1.4) % 10)),
    Math.min(22, 12 + Math.round((kmNum * 2.1) % 9)),
    Math.min(22, 9 + Math.round((kmNum * 1.7) % 11)),
    Math.min(22, kmNum > 0 ? 20 : 8),
  ];

  return (
    <View style={styles.root}>
      <StatusBar style="dark" backgroundColor="#F3FAF2" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        scrollEnabled={!slidingShift}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={() => refreshState({ force: true })}
            tintColor={BRAND_GREEN}
            colors={[BRAND_GREEN]}
          />
        }
      >
        {/* Creative Sunlit Botanical-Sage Top Stage */}
        <View style={[styles.heroStage, { paddingTop: topInset + 10 }]}>
          {/* Subtle Map-Grid Texture & Warm Sun Glow (Matches Login Canvas DNA) */}
          <View pointerEvents="none" style={styles.heroBgLayer}>
            <View style={[styles.gridH, { top: '34%' }]} />
            <View style={[styles.gridH, { top: '70%' }]} />
            <View style={[styles.gridV, { left: '28%' }]} />
            <View style={[styles.gridV, { left: '72%' }]} />
            <View style={styles.sunGlow} />
          </View>

          {/* Row 1: Brand Emblem + Profile Photo */}
          <View style={styles.topBar}>
            <View style={styles.brandLockup}>
              <View style={styles.brandTile}>
                <Image
                  source={require('../../assets/jgm-logo.png')}
                  style={styles.brandImg}
                  resizeMode="contain"
                />
              </View>
              <View>
                <Text style={styles.brandTitle}>JGM ONE</Text>
                <Text style={styles.brandDate}>{getTodayIST()}</Text>
              </View>
            </View>

            <ScalePressable
              style={styles.avatarBtn}
              onPress={() => navigation.navigate('Profile')}
              scaleTo={0.94}
            >
              <View style={styles.avatarWrap}>
                {user?.avatarUrl ? (
                  <Image source={{ uri: user.avatarUrl }} style={styles.avatarImg} />
                ) : (
                  <Text style={styles.avatarInitials}>{getInitials(user?.name)}</Text>
                )}
              </View>
              <View
                style={[
                  styles.avatarDot,
                  { backgroundColor: punchedIn ? BRAND_GREEN : '#9CA3AF' },
                ]}
              />
            </ScalePressable>
          </View>

          {/* Row 2: Greeting + Live Shift Chronometer Pill */}
          <View style={styles.greetingRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.greetingEyebrow}>{getTimeGreeting()}</Text>
              <Text style={styles.greetingName} numberOfLines={1}>
                {firstName}
              </Text>
              <Text style={styles.greetingMeta} numberOfLines={1}>
                {user?.employeeCode || 'Partner'} · {guiderLabel}
              </Text>
            </View>

            <View
              style={[
                styles.livePill,
                punchedIn
                  ? styles.livePillOn
                  : completedShift
                    ? styles.livePillDone
                    : styles.livePillOff,
              ]}
            >
              <PulsingDot
                active={punchedIn}
                size={7}
                color={
                  punchedIn ? BRAND_GREEN : completedShift ? '#2563EB' : '#9CA3AF'
                }
              />
              <Text
                style={[
                  styles.livePillText,
                  punchedIn && { color: BRAND_GREEN_DARK },
                  completedShift && { color: '#1D4ED8' },
                ]}
              >
                {punchedIn
                  ? elapsedDuration || 'ONLINE'
                  : completedShift
                    ? 'DONE'
                    : 'OFFLINE'}
              </Text>
            </View>
          </View>

          {/* Row 3: Sculpted Floating Shift Control Card */}
          <View style={styles.shiftCard}>
            <ShiftJourneyStrip
              punchedIn={punchedIn}
              completedShift={completedShift}
              punchInTime={summary?.punchIn?.time}
              punchOutTime={summary?.punchOut?.time}
              trackingActive={trackingActive}
            />

            {!completedShift ? (
              <SlideToShift
                mode={punchedIn ? 'out' : 'in'}
                theme="light"
                loading={actionLoading}
                resetNonce={sliderResetNonce}
                onComplete={punchedIn ? handlePunchOut : handlePunchIn}
                onDragStateChange={setSlidingShift}
              />
            ) : (
              <View style={styles.shiftDoneBar}>
                <Ionicons name="checkmark-circle" size={18} color={BRAND_GREEN} />
                <Text style={styles.shiftDoneText}>
                  Shift finalized · {loggedKm} km verified today
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Main Bento Body */}
        <View style={styles.body}>
          {/* Background GPS Recovery Banner */}
          {needsBgPermission && punchedIn && (
            <View style={styles.alertDanger}>
              <View style={styles.alertIconDanger}>
                <Ionicons name="warning-outline" size={18} color="#DC2626" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.alertTitleDanger}>Background GPS Paused</Text>
                <Text style={styles.alertSubDanger}>
                  Allow location &quot;All the time&quot; to resume live tracking.
                </Text>
              </View>
              <TouchableOpacity
                style={styles.alertBtnDanger}
                onPress={async () => {
                  try {
                    await startBackgroundTracking();
                    setTrackingActive(true);
                    setNeedsBgPermission(false);
                  } catch (err) {
                    Alert.alert('Permission Needed', err.message || 'Enable background location.');
                  }
                }}
              >
                <Text style={styles.alertBtnDangerText}>Fix</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Offline GPS Buffer Banner */}
          {offlineCount > 0 && (
            <View style={styles.alertAmber}>
              <View style={styles.alertIconAmber}>
                <Ionicons name="cloud-upload-outline" size={18} color={TERRACOTTA} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.alertTitleAmber}>
                  {offlineCount} offline point{offlineCount === 1 ? '' : 's'} queued
                </Text>
                <Text style={styles.alertSubAmber}>Syncs automatically when online</Text>
              </View>
              <TouchableOpacity
                style={styles.alertBtnAmber}
                onPress={handleManualSync}
                disabled={syncingQueue}
              >
                {syncingQueue ? (
                  <ActivityIndicator size="small" color={TERRACOTTA} />
                ) : (
                  <Text style={styles.alertBtnAmberText}>Sync</Text>
                )}
              </TouchableOpacity>
            </View>
          )}

          {/* Next Active Visit Spotlight */}
          {nextActivePin && (
            <View style={styles.nextCard}>
              <View style={styles.nextHeader}>
                <View style={styles.nextTag}>
                  <View
                    style={[
                      styles.nextTagDot,
                      {
                        backgroundColor:
                          nextActivePin.status === 'arrived' ? COLORS.purple : TERRACOTTA,
                      },
                    ]}
                  />
                  <Text
                    style={[
                      styles.nextTagText,
                      {
                        color:
                          nextActivePin.status === 'arrived' ? COLORS.purple : TERRACOTTA,
                      },
                    ]}
                  >
                    {nextActivePin.status === 'arrived' ? 'IN PROGRESS' : 'NEXT VISIT'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => navigation.navigate('Pins')}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={styles.seeAllText}>All pins ({pendingPins})</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.nextTitle} numberOfLines={1}>
                {nextActivePin.title}
              </Text>
              {nextActivePin.address ? (
                <Text style={styles.nextAddr} numberOfLines={2}>
                  {nextActivePin.address}
                </Text>
              ) : null}

              <View style={styles.nextBtnRow}>
                <ScalePressable
                  style={styles.nextSecondaryBtn}
                  onPress={() => {
                    const url = buildGoogleMapsNavUrl(nextActivePin.lat, nextActivePin.lng);
                    Linking.openURL(url).catch(() =>
                      Alert.alert('Google Maps Error', 'Could not open Google Maps.')
                    );
                  }}
                  scaleTo={0.97}
                >
                  <Ionicons name="navigate-outline" size={16} color="#111827" />
                  <Text style={styles.nextSecondaryText}>Google Map</Text>
                </ScalePressable>

                <ScalePressable
                  style={styles.nextPrimaryBtn}
                  onPress={() =>
                    navigation.navigate('Pins', {
                      screen: 'CheckIn',
                      params: { pin: nextActivePin },
                      initial: false,
                    })
                  }
                  scaleTo={0.97}
                >
                  <Ionicons
                    name={nextActivePin.status === 'assigned' ? 'camera-outline' : 'checkmark-done'}
                    size={16}
                    color="#FFFFFF"
                  />
                  <Text style={styles.nextPrimaryText}>
                    {nextActivePin.status === 'assigned' ? 'Check-In' : 'Complete'}
                  </Text>
                </ScalePressable>
              </View>
            </View>
          )}

          {/* Creative Asymmetric Bento Insights Deck */}
          <Text style={styles.sectionTitle}>Today&apos;s Pulse</Text>
          <View style={styles.bentoRow}>
            {/* Left Tall Feature Tile: Activity Ring */}
            <ScalePressable
              style={styles.bentoTall}
              onPress={() => navigation.navigate('Pins')}
              scaleTo={0.975}
            >
              <Text style={styles.bentoEyebrow}>FIELD PROGRESS</Text>
              <View style={styles.bentoRingWrap}>
                <VisitProgressRing completed={visitsCompleted} total={totalTodayPins} />
              </View>
              <Text style={styles.bentoTallTitle}>
                {visitsCompleted} of {totalTodayPins} done
              </Text>
              <Text style={styles.bentoTallSub}>
                {pendingPins > 0
                  ? `${pendingPins} visit${pendingPins === 1 ? '' : 's'} remaining`
                  : totalTodayPins > 0
                    ? 'All targets completed'
                    : 'Ready for dispatch'}
              </Text>
            </ScalePressable>

            {/* Right Stacked Mini Hero Tiles */}
            <View style={styles.bentoStack}>
              {/* Top Mini Tile: Distance + Stylized Sparkline */}
              <ScalePressable
                style={styles.bentoMini}
                onPress={() => navigation.navigate('Map')}
                scaleTo={0.97}
              >
                <View style={styles.bentoMiniTop}>
                  <Text style={styles.bentoEyebrow}>DISTANCE</Text>
                  <View style={styles.sparkRow}>
                    {sparkBars.map((h, idx) => (
                      <View
                        key={idx}
                        style={[
                          styles.sparkBar,
                          {
                            height: h,
                            backgroundColor:
                              idx === sparkBars.length - 1 ? BRAND_GREEN : '#BBF7D0',
                          },
                        ]}
                      />
                    ))}
                  </View>
                </View>
                <Text style={styles.bentoBigVal}>
                  {loggedKm}
                  <Text style={styles.bentoBigUnit}> km</Text>
                </Text>
                <Text style={styles.bentoMiniSub}>
                  {summary?.roadSnappedKm ? 'Road-verified' : 'Live GPS trail'}
                </Text>
              </ScalePressable>

              {/* Bottom Mini Tile: Live Voice Interactive Pulse */}
              <ScalePressable
                style={[
                  styles.bentoMini,
                  (voiceLiveNow || totalOnlineInVoice > 0) && styles.bentoMiniVoiceLive,
                ]}
                onPress={() => navigation.navigate('Chat', { tab: 'voice', ts: Date.now() })}
                scaleTo={0.97}
              >
                <View style={styles.bentoMiniTop}>
                  <Text
                    style={[
                      styles.bentoEyebrow,
                      (voiceLiveNow || totalOnlineInVoice > 0) && { color: BRAND_GREEN_DARK },
                    ]}
                  >
                    LIVE VOICE
                  </Text>
                  <BentoVoiceBars active={voiceLiveNow || totalOnlineInVoice > 0} />
                </View>
                <Text
                  style={[
                    styles.bentoVoiceTitle,
                    (voiceLiveNow || totalOnlineInVoice > 0) && { color: BRAND_GREEN_DARK },
                  ]}
                >
                  {voiceLiveNow
                    ? 'Connected'
                    : totalOnlineInVoice > 0
                      ? `${totalOnlineInVoice} Online`
                      : 'Join Room'}
                </Text>
                <Text style={styles.bentoMiniSub}>
                  {voiceLiveNow ? 'Tap to open stage' : 'Instant team audio'}
                </Text>
              </ScalePressable>
            </View>
          </View>

          {/* Rock-Solid 2x2 Quick Actions */}
          <Text style={styles.sectionTitle}>Quick Actions</Text>
          <View style={styles.quickRows}>
            <View style={styles.quickRow}>
              <ScalePressable
                style={styles.quickCard}
                onPress={() => navigation.navigate('Map')}
                scaleTo={0.965}
              >
                <View style={[styles.quickIconCircle, { backgroundColor: '#EFF6FF' }]}>
                  <Ionicons name="map-outline" size={21} color="#2563EB" />
                </View>
                <Text style={styles.quickCardTitle}>Live Map</Text>
                <Text style={styles.quickCardSub}>Zones &amp; route</Text>
              </ScalePressable>

              <ScalePressable
                style={styles.quickCard}
                onPress={() => navigation.navigate('Pins')}
                scaleTo={0.965}
              >
                <View style={[styles.quickIconCircle, { backgroundColor: TERRACOTTA_SOFT }]}>
                  <Ionicons name="location-outline" size={21} color={TERRACOTTA} />
                </View>
                <Text style={styles.quickCardTitle}>Field Pins</Text>
                <Text style={styles.quickCardSub}>
                  {pendingPins > 0 ? `${pendingPins} pending` : 'All caught up'}
                </Text>
              </ScalePressable>
            </View>

            <View style={styles.quickRow}>
              <ScalePressable
                style={[styles.quickCard, voiceLiveNow && styles.quickCardLive]}
                onPress={() => navigation.navigate('Chat', { tab: 'voice', ts: Date.now() })}
                scaleTo={0.965}
              >
                <View
                  style={[
                    styles.quickIconCircle,
                    { backgroundColor: voiceLiveNow ? BRAND_GREEN : BRAND_GREEN_SOFT },
                  ]}
                >
                  <Ionicons
                    name="headset-outline"
                    size={21}
                    color={voiceLiveNow ? '#FFFFFF' : BRAND_GREEN}
                  />
                </View>
                <Text style={styles.quickCardTitle}>Voice Rooms</Text>
                <Text
                  style={[
                    styles.quickCardSub,
                    (voiceLiveNow || totalOnlineInVoice > 0) && {
                      color: BRAND_GREEN_DARK,
                      fontWeight: '700',
                    },
                  ]}
                >
                  {voiceLiveNow
                    ? 'Connected'
                    : totalOnlineInVoice > 0
                      ? `${totalOnlineInVoice} live now`
                      : 'Open audio'}
                </Text>
              </ScalePressable>

              <ScalePressable
                style={styles.quickCard}
                onPress={() => navigation.navigate('Chat', { tab: 'chat', ts: Date.now() })}
                scaleTo={0.965}
              >
                <View style={[styles.quickIconCircle, { backgroundColor: '#F3F4F6' }]}>
                  <Ionicons name="chatbubbles-outline" size={20} color="#111827" />
                </View>
                <Text style={styles.quickCardTitle}>Team Radio</Text>
                <Text style={styles.quickCardSub}>
                  {user?.role === 'guider' ? 'Admin & team' : 'Guider line'}
                </Text>
              </ScalePressable>
            </View>
          </View>
        </View>

        <BatteryWarningModal
          visible={batteryModalVisible}
          onClose={() => {
            setBatteryModalVisible(false);
            SecureStore.setItemAsync(BATTERY_ACK_KEY, '1').catch(() => {});
          }}
        />
        <LocationDisclosureModal
          visible={locationDisclosureVisible}
          onAccept={() => resolveBackgroundLocationDisclosure(true)}
          onDecline={() => resolveBackgroundLocationDisclosure(false)}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#F6F8F6',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 112,
  },

  // Bright Sunlit Botanical Top Stage
  heroStage: {
    backgroundColor: '#F3FAF2',
    paddingHorizontal: 18,
    paddingBottom: 20,
    borderBottomLeftRadius: 30,
    borderBottomRightRadius: 30,
    overflow: 'hidden',
    position: 'relative',
  },
  heroBgLayer: {
    ...StyleSheet.absoluteFillObject,
  },
  gridH: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(22, 163, 74, 0.07)',
  },
  gridV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: 'rgba(22, 163, 74, 0.07)',
  },
  sunGlow: {
    position: 'absolute',
    top: -50,
    right: -45,
    width: 200,
    height: 200,
    borderRadius: 100,
    backgroundColor: 'rgba(254, 243, 199, 0.52)',
  },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandLockup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandTile: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(22, 163, 74, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 5,
    ...SHADOW.subtle,
  },
  brandImg: {
    width: '100%',
    height: '100%',
  },
  brandTitle: {
    color: '#111827',
    fontSize: 15.5,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  brandDate: {
    color: '#6B7280',
    fontSize: 11,
    fontWeight: '600',
  },
  avatarBtn: {
    position: 'relative',
  },
  avatarWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#111827',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    ...SHADOW.subtle,
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  avatarInitials: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '800',
  },
  avatarDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },

  greetingRow: {
    marginTop: 20,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 12,
  },
  greetingEyebrow: {
    color: '#4B5563',
    fontSize: 13,
    fontWeight: '600',
  },
  greetingName: {
    color: '#111827',
    fontSize: 27,
    fontWeight: '800',
    letterSpacing: -0.7,
    marginTop: 1,
  },
  greetingMeta: {
    color: '#6B7280',
    fontSize: 12.5,
    fontWeight: '500',
    marginTop: 2,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    marginBottom: 4,
  },
  livePillOn: {
    backgroundColor: '#FFFFFF',
    borderColor: BRAND_GREEN_BORDER,
    ...SHADOW.subtle,
  },
  livePillDone: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  livePillOff: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E5E7EB',
  },
  livePillText: {
    color: '#4B5563',
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.3,
    fontVariant: ['tabular-nums'],
  },

  // Sculpted White Floating Shift Card
  shiftCard: {
    marginTop: 18,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(22, 163, 74, 0.14)',
    shadowColor: '#15803D',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 20,
    elevation: 6,
  },
  journeyWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  journeyNode: {
    minWidth: 68,
  },
  journeyDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#D1D5DB',
    marginBottom: 4,
  },
  journeyDotActive: {
    backgroundColor: BRAND_GREEN,
  },
  journeyLabel: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#9CA3AF',
    letterSpacing: 0.8,
  },
  journeyTime: {
    marginTop: 2,
    fontSize: 13.5,
    fontWeight: '800',
    color: '#111827',
    fontVariant: ['tabular-nums'],
  },
  journeyCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 7,
  },
  journeyTrack: {
    width: '100%',
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E5E7EB',
    overflow: 'hidden',
    position: 'relative',
  },
  journeyFill: {
    height: '100%',
    borderRadius: 2,
  },
  journeyPulseRunner: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 36,
    borderRadius: 2,
    backgroundColor: '#86EFAC',
  },
  gpsStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  gpsStatusBadgeLive: {
    backgroundColor: BRAND_GREEN_SOFT,
  },
  gpsStatusBadgeIdle: {
    backgroundColor: '#F3F4F6',
  },
  gpsStatusText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#6B7280',
  },
  shiftDoneBar: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: BRAND_GREEN_SOFT,
    borderWidth: 1,
    borderColor: BRAND_GREEN_BORDER,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  shiftDoneText: {
    color: BRAND_GREEN_DARK,
    fontSize: 13,
    fontWeight: '700',
  },

  // Body
  body: {
    paddingHorizontal: 18,
    paddingTop: 18,
  },
  sectionTitle: {
    marginTop: 20,
    marginBottom: 12,
    marginLeft: 2,
    fontSize: 15.5,
    fontWeight: '800',
    color: '#111827',
    letterSpacing: -0.2,
  },

  // Alert Banners
  alertDanger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 18,
    padding: 13,
    marginBottom: 14,
  },
  alertIconDanger: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertTitleDanger: { fontSize: 13.5, fontWeight: '700', color: '#991B1B' },
  alertSubDanger: { fontSize: 11.5, color: '#B91C1C', marginTop: 1 },
  alertBtnDanger: { backgroundColor: '#DC2626', paddingHorizontal: 13, paddingVertical: 8, borderRadius: 10 },
  alertBtnDangerText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },

  alertAmber: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: TERRACOTTA_SOFT,
    borderWidth: 1,
    borderColor: '#FED7AA',
    borderRadius: 18,
    padding: 13,
    marginBottom: 14,
  },
  alertIconAmber: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFEDD5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertTitleAmber: { fontSize: 13.5, fontWeight: '700', color: '#9A3412' },
  alertSubAmber: { fontSize: 11.5, color: TERRACOTTA, marginTop: 1 },
  alertBtnAmber: { backgroundColor: '#FFEDD5', paddingHorizontal: 13, paddingVertical: 8, borderRadius: 10 },
  alertBtnAmberText: { color: '#9A3412', fontSize: 12, fontWeight: '800' },

  // Next Visit Card
  nextCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E5EAE5',
    ...SHADOW.card,
  },
  nextHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  nextTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: TERRACOTTA_SOFT,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  nextTagDot: { width: 6, height: 6, borderRadius: 3 },
  nextTagText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.7 },
  seeAllText: { fontSize: 12.5, fontWeight: '700', color: '#4B5563' },
  nextTitle: { fontSize: 17.5, fontWeight: '800', color: '#111827', letterSpacing: -0.3 },
  nextAddr: { marginTop: 4, fontSize: 13, color: '#6B7280', lineHeight: 19 },
  nextBtnRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  nextSecondaryBtn: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    backgroundColor: '#F3F4F6',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  nextSecondaryText: { fontSize: 13.5, fontWeight: '700', color: '#111827' },
  nextPrimaryBtn: {
    flex: 1.25,
    height: 46,
    borderRadius: 14,
    backgroundColor: BRAND_GREEN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    shadowColor: BRAND_GREEN,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.24,
    shadowRadius: 10,
    elevation: 4,
  },
  nextPrimaryText: { fontSize: 13.5, fontWeight: '700', color: '#FFFFFF' },

  // Asymmetric Bento Insights Deck
  bentoRow: {
    flexDirection: 'row',
    gap: 12,
  },
  bentoTall: {
    flex: 1.05,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5EAE5',
    alignItems: 'center',
    justifyContent: 'space-between',
    ...SHADOW.card,
  },
  bentoEyebrow: {
    fontSize: 10,
    fontWeight: '800',
    color: '#9CA3AF',
    letterSpacing: 0.9,
  },
  bentoRingWrap: {
    marginVertical: 12,
  },
  ringPct: {
    fontSize: 18,
    fontWeight: '900',
    color: '#111827',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  ringCaption: {
    fontSize: 8.5,
    fontWeight: '800',
    color: '#9CA3AF',
    letterSpacing: 0.8,
  },
  bentoTallTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
    letterSpacing: -0.2,
  },
  bentoTallSub: {
    marginTop: 2,
    fontSize: 11.5,
    fontWeight: '500',
    color: '#6B7280',
    textAlign: 'center',
  },

  bentoStack: {
    flex: 1,
    gap: 12,
  },
  bentoMini: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E5EAE5',
    justifyContent: 'space-between',
    ...SHADOW.card,
  },
  bentoMiniVoiceLive: {
    backgroundColor: BRAND_GREEN_SOFT,
    borderColor: BRAND_GREEN_BORDER,
  },
  bentoMiniTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sparkRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
    height: 22,
  },
  sparkBar: {
    width: 4,
    borderRadius: 2,
  },
  bentoBigVal: {
    marginTop: 8,
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  bentoBigUnit: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#6B7280',
  },
  bentoVoiceTitle: {
    marginTop: 8,
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
    letterSpacing: -0.3,
  },
  bentoMiniSub: {
    marginTop: 2,
    fontSize: 11,
    fontWeight: '500',
    color: '#6B7280',
  },
  eqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    height: 15,
  },
  eqBar: {
    width: 2.5,
    height: 14,
    borderRadius: 2,
  },

  // Quick Actions 2x2 Grid
  quickRows: {
    gap: 12,
  },
  quickRow: {
    flexDirection: 'row',
    gap: 12,
  },
  quickCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5EAE5',
    ...SHADOW.card,
  },
  quickCardLive: {
    borderColor: BRAND_GREEN_BORDER,
    backgroundColor: BRAND_GREEN_SOFT,
  },
  quickIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  quickCardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
    letterSpacing: -0.2,
  },
  quickCardSub: {
    fontSize: 12,
    fontWeight: '500',
    color: '#6B7280',
    marginTop: 2,
  },
});
