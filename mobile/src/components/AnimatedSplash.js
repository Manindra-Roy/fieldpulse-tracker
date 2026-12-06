import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';

const EASE_OUT_EXPO = Easing.bezier(0.16, 1, 0.3, 1);
const EASE_OUT_QUINT = Easing.bezier(0.22, 1, 0.36, 1);

/**
 * Clean, Bright Light Launch Animation (Blinkit / PhonePe / Zomato style).
 * Continues Android 12+'s pure white splash with zero color flash:
 *  - Soft spring settle of the official JGM logo right on pure white
 *  - Crisp masked reveal of "JGM FieldForce" + JGM leaf-green "Partner App"
 *  - Smooth 260ms dissolve straight into the app
 */
export default function AnimatedSplash({ ready, onExitStart, onFinish }) {
  const overlayOpacity = useRef(new Animated.Value(1)).current;
  const contentTranslateY = useRef(new Animated.Value(6)).current;
  const logoScale = useRef(new Animated.Value(0.92)).current;

  const titleTranslateY = useRef(new Animated.Value(22)).current;
  const titleOpacity = useRef(new Animated.Value(0)).current;
  const subOpacity = useRef(new Animated.Value(0)).current;

  const minHoldDoneRef = useRef(false);
  const readyRef = useRef(ready);
  const exitedRef = useRef(false);
  const onExitStartRef = useRef(onExitStart);
  const onFinishRef = useRef(onFinish);

  readyRef.current = ready;
  onExitStartRef.current = onExitStart;
  onFinishRef.current = onFinish;

  const triggerExitIfReady = () => {
    if (exitedRef.current || !minHoldDoneRef.current || !readyRef.current) return;
    exitedRef.current = true;
    onExitStartRef.current?.();

    Animated.parallel([
      Animated.timing(contentTranslateY, {
        toValue: -12,
        duration: 240,
        easing: EASE_OUT_QUINT,
        useNativeDriver: true,
      }),
      Animated.timing(overlayOpacity, {
        toValue: 0,
        duration: 260,
        easing: EASE_OUT_QUINT,
        useNativeDriver: true,
      }),
    ]).start(() => {
      onFinishRef.current?.();
    });
  };

  useEffect(() => {
    Animated.parallel([
      Animated.spring(logoScale, {
        toValue: 1,
        tension: 65,
        friction: 9,
        useNativeDriver: true,
      }),
      Animated.timing(contentTranslateY, {
        toValue: 0,
        duration: 380,
        easing: EASE_OUT_EXPO,
        useNativeDriver: true,
      }),
      Animated.timing(titleTranslateY, {
        toValue: 0,
        duration: 380,
        delay: 80,
        easing: EASE_OUT_EXPO,
        useNativeDriver: true,
      }),
      Animated.timing(titleOpacity, {
        toValue: 1,
        duration: 260,
        delay: 80,
        easing: EASE_OUT_QUINT,
        useNativeDriver: true,
      }),
      Animated.timing(subOpacity, {
        toValue: 1,
        duration: 260,
        delay: 160,
        easing: EASE_OUT_QUINT,
        useNativeDriver: true,
      }),
    ]).start();

    const timer = setTimeout(() => {
      minHoldDoneRef.current = true;
      triggerExitIfReady();
    }, 620);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (ready) triggerExitIfReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  return (
    <Animated.View
      pointerEvents="auto"
      style={[styles.overlay, { opacity: overlayOpacity }]}
    >
      <StatusBar style="dark" backgroundColor="#FFFFFF" />

      <Animated.View
        style={[styles.center, { transform: [{ translateY: contentTranslateY }] }]}
      >
        <Animated.View style={[styles.logoWrap, { transform: [{ scale: logoScale }] }]}>
          <Image
            source={require('../../assets/jgm-logo.png')}
            style={styles.logoImg}
            resizeMode="contain"
          />
        </Animated.View>

        <View style={styles.titleMask}>
          <Animated.Text
            style={[
              styles.title,
              {
                opacity: titleOpacity,
                transform: [{ translateY: titleTranslateY }],
              },
            ]}
          >
            JGM FieldForce
          </Animated.Text>
        </View>

        <Animated.View style={[styles.badge, { opacity: subOpacity }]}>
          <View style={styles.badgeDot} />
          <Text style={styles.badgeText}>Field Partner</Text>
        </Animated.View>
      </Animated.View>

      <Animated.Text style={[styles.footer, { opacity: subOpacity }]}>
        JGM Industries
      </Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    alignItems: 'center',
  },
  logoWrap: {
    width: 112,
    height: 112,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoImg: {
    width: '100%',
    height: '100%',
  },
  titleMask: {
    marginTop: 18,
    overflow: 'hidden',
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: '#111827',
    letterSpacing: -0.5,
  },
  badge: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F0FDF4',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  badgeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#16A34A',
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
  footer: {
    position: 'absolute',
    bottom: 34,
    fontSize: 12,
    fontWeight: '600',
    color: '#9CA3AF',
    letterSpacing: 0.4,
  },
});
