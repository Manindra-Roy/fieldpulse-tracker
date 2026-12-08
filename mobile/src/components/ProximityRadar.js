import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, Vibration, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, RADIUS, SHADOW } from '../theme/tokens';

/**
 * AirTag-inspired live 100m Geofence Precision Radar (100% native-driver).
 * Dynamically shifts color (Cobalt -> Amber -> Emerald Lock-On) and pulses haptic feedback
 * the instant the field partner steps inside the 100m verified check-in zone.
 */
export default function ProximityRadar({
  title,
  address,
  distanceMeters,
  maxDistance = 100,
  gpsError,
}) {
  const wave1 = useRef(new Animated.Value(0)).current;
  const wave2 = useRef(new Animated.Value(0)).current;
  const wasLockedRef = useRef(false);

  const acquiring = distanceMeters === null && !gpsError;
  const isLocked = distanceMeters !== null && distanceMeters <= maxDistance;
  const isNear = distanceMeters !== null && distanceMeters > maxDistance && distanceMeters <= 250;

  const accent = gpsError
    ? '#EF4444'
    : acquiring
      ? '#64748B'
      : isLocked
        ? '#10B981'
        : isNear
          ? '#F59E0B'
          : '#3B82F6';

  const statusText = gpsError
    ? 'GPS UNAVAILABLE'
    : acquiring
      ? 'LOCKING SATELLITES'
      : isLocked
        ? 'INSIDE 100M ZONE'
        : isNear
          ? 'ALMOST THERE'
          : 'MOVE CLOSER TO PIN';

  // Tactile haptic lock-on when crossing into the 100m check-in radius
  useEffect(() => {
    if (isLocked && !wasLockedRef.current) {
      try {
        Vibration.vibrate([0, 20, 45, 25]);
      } catch {
        // ignore if device blocks vibration
      }
    }
    wasLockedRef.current = isLocked;
  }, [isLocked]);

  // Dual staggered radar waves (native driver)
  useEffect(() => {
    const duration = isLocked ? 1400 : 2000;
    const loop1 = Animated.loop(
      Animated.timing(wave1, {
        toValue: 1,
        duration,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      })
    );
    const loop2 = Animated.loop(
      Animated.sequence([
        Animated.delay(duration / 2),
        Animated.timing(wave2, {
          toValue: 1,
          duration,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );
    loop1.start();
    loop2.start();
    return () => {
      loop1.stop();
      loop2.stop();
    };
  }, [isLocked, wave1, wave2]);

  const w1Scale = wave1.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1.05] });
  const w1Opacity = wave1.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.55, 0.16, 0] });
  const w2Scale = wave2.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1.05] });
  const w2Opacity = wave2.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.45, 0.14, 0] });

  const distanceDisplay = (() => {
    if (distanceMeters === null) return '—';
    if (distanceMeters >= 1000) return `${(distanceMeters / 1000).toFixed(2)} km`;
    return `${distanceMeters} m`;
  })();

  const progressPct =
    distanceMeters === null
      ? 12
      : Math.max(8, Math.min(100, Math.round((maxDistance / Math.max(distanceMeters, maxDistance)) * 100)));

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        {/* Precision Radar Dish */}
        <View style={styles.radarDish}>
          <View style={styles.radarGridOuter} />
          <View style={styles.radarGridInner} />
          <Animated.View
            style={[
              styles.radarWave,
              {
                borderColor: accent,
                backgroundColor: `${accent}20`,
                transform: [{ scale: w1Scale }],
                opacity: w1Opacity,
              },
            ]}
          />
          <Animated.View
            style={[
              styles.radarWave,
              {
                borderColor: accent,
                transform: [{ scale: w2Scale }],
                opacity: w2Opacity,
              },
            ]}
          />
          <View style={[styles.beaconCore, { backgroundColor: accent, shadowColor: accent }]}>
            <Ionicons
              name={isLocked ? 'checkmark' : gpsError ? 'alert' : 'locate'}
              size={18}
              color={COLORS.white}
            />
          </View>
        </View>

        {/* Live Telemetry Readout */}
        <View style={styles.infoCol}>
          <View style={[styles.statusPill, { backgroundColor: `${accent}24`, borderColor: `${accent}55` }]}>
            <View style={[styles.statusDot, { backgroundColor: accent }]} />
            <Text style={[styles.statusText, { color: accent }]}>{statusText}</Text>
          </View>

          <Text style={styles.distanceNum}>{distanceDisplay}</Text>
          <Text style={styles.pinTitle} numberOfLines={1}>
            {title}
          </Text>
          {address ? (
            <Text style={styles.pinAddr} numberOfLines={1}>
              {address}
            </Text>
          ) : null}
        </View>
      </View>

      {/* Proximity Bar toward 100m Geofence */}
      <View style={styles.barWrap}>
        <View style={styles.barTrack}>
          <View
            style={[
              styles.barFill,
              { width: `${progressPct}%`, backgroundColor: accent },
            ]}
          />
        </View>
        <Text style={styles.barHint}>
          {gpsError
            ? gpsError
            : isLocked
              ? 'Verified inside 100m geo-fence · Ready to capture photo'
              : `Step within ${maxDistance}m of target pin to unlock check-in`}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.chrome,
    borderRadius: 24,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: COLORS.chromeBorder,
    ...SHADOW.floating,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  radarDish: {
    width: 96,
    height: 96,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  radarGridOuter: {
    position: 'absolute',
    width: 94,
    height: 94,
    borderRadius: 47,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  radarGridInner: {
    position: 'absolute',
    width: 62,
    height: 62,
    borderRadius: 31,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.11)',
    borderStyle: 'dashed',
  },
  radarWave: {
    position: 'absolute',
    width: 94,
    height: 94,
    borderRadius: 47,
    borderWidth: 1.5,
  },
  beaconCore: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.65,
    shadowRadius: 12,
    elevation: 6,
  },
  infoCol: {
    flex: 1,
  },
  statusPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  distanceNum: {
    marginTop: 6,
    fontSize: 30,
    fontWeight: '900',
    color: COLORS.white,
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  pinTitle: {
    marginTop: 2,
    fontSize: 14,
    fontWeight: '700',
    color: '#E2E8F0',
  },
  pinAddr: {
    marginTop: 1,
    fontSize: 11.5,
    color: COLORS.chromeMuted,
  },
  barWrap: {
    marginTop: 16,
  },
  barTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
  },
  barHint: {
    marginTop: 8,
    fontSize: 11.5,
    fontWeight: '500',
    color: COLORS.chromeMuted,
  },
});
