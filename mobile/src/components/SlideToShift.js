import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  PanResponder,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../theme/tokens';

const THUMB_SIZE = 50;
const TRACK_PAD = 5;

/**
 * Tactile Tesla/Apple-style Slide-to-Shift control (100% native-driver 60-120fps).
 * Eliminates accidental pocket taps while giving physical, spring-loaded haptic feedback.
 */
export default function SlideToShift({
  mode = 'in', // 'in' | 'out'
  theme = 'light', // 'light' | 'dark'
  loading = false,
  resetNonce = 0,
  onComplete,
  onDragStateChange,
}) {
  const isOut = mode === 'out';
  const isLight = theme === 'light';
  const accent = isOut ? '#EF4444' : '#16A34A';
  const label = isOut ? 'Slide to End Shift' : 'Slide to Go Online';

  const [trackWidth, setTrackWidth] = useState(0);
  const maxSlideRef = useRef(0);
  const dragX = useRef(new Animated.Value(0)).current;
  const thumbScale = useRef(new Animated.Value(1)).current;
  const chevronPulse = useRef(new Animated.Value(0)).current;
  const loadingRef = useRef(loading);
  const onCompleteRef = useRef(onComplete);
  const onDragChangeRef = useRef(onDragStateChange);
  const hapticFiredRef = useRef(false);

  loadingRef.current = loading;
  onCompleteRef.current = onComplete;
  onDragChangeRef.current = onDragStateChange;

  const maxSlide = Math.max(1, trackWidth - THUMB_SIZE - TRACK_PAD * 2);
  maxSlideRef.current = maxSlide;

  // Reset thumb cleanly whenever loading ends, mode switches, or parent cancels an action
  useEffect(() => {
    if (!loading) {
      Animated.spring(dragX, {
        toValue: 0,
        tension: 95,
        friction: 11,
        useNativeDriver: true,
      }).start();
    }
  }, [loading, mode, resetNonce, dragX]);

  // Subtle animated chevron wave hinting slide direction
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(chevronPulse, {
          toValue: 1,
          duration: 1300,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(chevronPulse, {
          toValue: 0,
          duration: 600,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [chevronPulse]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => !loadingRef.current,
      onMoveShouldSetPanResponder: (_, g) => !loadingRef.current && Math.abs(g.dx) > 3,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        hapticFiredRef.current = false;
        onDragChangeRef.current?.(true);
        Animated.spring(thumbScale, {
          toValue: 1.06,
          tension: 160,
          friction: 10,
          useNativeDriver: true,
        }).start();
      },
      onPanResponderMove: (_, g) => {
        const limit = maxSlideRef.current;
        const clamped = Math.max(0, Math.min(limit, g.dx));
        dragX.setValue(clamped);

        if (clamped >= limit * 0.8 && !hapticFiredRef.current) {
          hapticFiredRef.current = true;
          try {
            Vibration.vibrate(14);
          } catch {
            // ignore vibration permission/device errors
          }
        } else if (clamped < limit * 0.72 && hapticFiredRef.current) {
          hapticFiredRef.current = false;
        }
      },
      onPanResponderRelease: (_, g) => {
        onDragChangeRef.current?.(false);
        Animated.spring(thumbScale, {
          toValue: 1,
          tension: 140,
          friction: 10,
          useNativeDriver: true,
        }).start();

        const limit = maxSlideRef.current;
        if (g.dx >= limit * 0.78) {
          try {
            Vibration.vibrate(24);
          } catch {
            // ignore
          }
          Animated.spring(dragX, {
            toValue: limit,
            tension: 120,
            friction: 11,
            useNativeDriver: true,
          }).start(() => {
            onCompleteRef.current?.();
          });
        } else if (Math.abs(g.dx) < 8) {
          // Friendly bounce nudge when tapped instead of slid
          try {
            Vibration.vibrate(8);
          } catch {
            // ignore
          }
          Animated.sequence([
            Animated.timing(dragX, {
              toValue: 16,
              duration: 130,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.spring(dragX, {
              toValue: 0,
              tension: 110,
              friction: 8,
              useNativeDriver: true,
            }),
          ]).start();
        } else {
          Animated.spring(dragX, {
            toValue: 0,
            tension: 100,
            friction: 10,
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        onDragChangeRef.current?.(false);
        Animated.spring(thumbScale, {
          toValue: 1,
          useNativeDriver: true,
        }).start();
        Animated.spring(dragX, {
          toValue: 0,
          useNativeDriver: true,
        }).start();
      },
    })
  ).current;

  const labelOpacity = dragX.interpolate({
    inputRange: [0, maxSlide * 0.48],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  const fillTranslateX = dragX.interpolate({
    inputRange: [0, maxSlide],
    outputRange: [-(trackWidth || 280) + THUMB_SIZE + TRACK_PAD * 2, 0],
    extrapolate: 'clamp',
  });

  const c1Opacity = chevronPulse.interpolate({
    inputRange: [0, 0.3, 0.6, 1],
    outputRange: [0.25, 0.9, 0.35, 0.25],
  });
  const c2Opacity = chevronPulse.interpolate({
    inputRange: [0, 0.45, 0.75, 1],
    outputRange: [0.2, 0.35, 0.9, 0.25],
  });
  const c3Opacity = chevronPulse.interpolate({
    inputRange: [0, 0.6, 0.9, 1],
    outputRange: [0.15, 0.25, 0.9, 0.35],
  });

  return (
    <View
      style={[
        styles.track,
        {
          backgroundColor: isLight
            ? isOut
              ? '#FEF2F2'
              : '#F0FDF4'
            : 'rgba(255, 255, 255, 0.06)',
          borderColor: isLight
            ? isOut
              ? '#FECACA'
              : '#BBF7D0'
            : isOut
              ? 'rgba(239, 68, 68, 0.32)'
              : 'rgba(16, 185, 129, 0.34)',
        },
      ]}
      onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
    >
      {/* Fluid trailing color fill */}
      {trackWidth > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.fillVeil,
            {
              width: trackWidth,
              backgroundColor: isLight
                ? isOut
                  ? 'rgba(239, 68, 68, 0.16)'
                  : 'rgba(22, 163, 74, 0.16)'
                : isOut
                  ? 'rgba(239, 68, 68, 0.24)'
                  : 'rgba(16, 185, 129, 0.24)',
              transform: [{ translateX: fillTranslateX }],
            },
          ]}
        />
      )}

      {/* Centered Label + Cascading Chevron Hints */}
      <Animated.View pointerEvents="none" style={[styles.labelLayer, { opacity: labelOpacity }]}>
        <Text
          style={[
            styles.labelText,
            isLight && { color: isOut ? '#B91C1C' : '#15803D' },
          ]}
        >
          {loading ? 'Syncing Shift...' : label}
        </Text>
        {!loading && (
          <View style={styles.chevrons}>
            <Animated.View style={{ opacity: c1Opacity }}>
              <Ionicons name="chevron-forward" size={14} color={accent} />
            </Animated.View>
            <Animated.View style={{ opacity: c2Opacity, marginLeft: -6 }}>
              <Ionicons name="chevron-forward" size={14} color={accent} />
            </Animated.View>
            <Animated.View style={{ opacity: c3Opacity, marginLeft: -6 }}>
              <Ionicons name="chevron-forward" size={14} color={accent} />
            </Animated.View>
          </View>
        )}
      </Animated.View>

      {/* Tactile Draggable Thumb */}
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.thumb,
          {
            backgroundColor: accent,
            shadowColor: accent,
            transform: [{ translateX: dragX }, { scale: thumbScale }],
          },
        ]}
      >
        {loading ? (
          <ActivityIndicator color={COLORS.white} size="small" />
        ) : (
          <Ionicons
            name={isOut ? 'stop' : 'arrow-forward'}
            size={isOut ? 18 : 22}
            color={COLORS.white}
          />
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    marginTop: 14,
    height: THUMB_SIZE + TRACK_PAD * 2,
    borderRadius: (THUMB_SIZE + TRACK_PAD * 2) / 2,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    justifyContent: 'center',
    paddingHorizontal: TRACK_PAD,
    overflow: 'hidden',
  },
  fillVeil: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 30,
  },
  labelLayer: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 32,
    gap: 6,
  },
  labelText: {
    color: 'rgba(255, 255, 255, 0.92)',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  chevrons: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  thumb: {
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.45,
    shadowRadius: 10,
    elevation: 6,
  },
});
