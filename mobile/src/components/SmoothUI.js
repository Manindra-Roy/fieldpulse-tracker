import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const LUXURY_EASE = Easing.bezier(0.22, 1, 0.36, 1);

export function triggerSmoothLayout() {
  // Experimental LayoutAnimation on Android Paper (RN 0.76) causes native UI crashes
  // alongside WebView and react-native-screens; keep it iOS-only.
  if (Platform.OS !== 'ios') return;
  LayoutAnimation.configureNext({
    duration: 220,
    create: {
      type: LayoutAnimation.Types.easeInEaseOut,
      property: LayoutAnimation.Properties.opacity,
    },
    update: {
      type: LayoutAnimation.Types.easeInEaseOut,
    },
    delete: {
      type: LayoutAnimation.Types.easeInEaseOut,
      property: LayoutAnimation.Properties.opacity,
    },
  });
}

/**
 * Single-node spring-animated pressable (60/120fps native driver).
 * Uses AnimatedPressable directly so flex, percentage widths, and row layouts never collapse.
 */
export function ScalePressable({
  children,
  onPress,
  onPressIn,
  onPressOut,
  disabled,
  scaleTo = 0.97,
  style,
  hitSlop,
}) {
  const scale = useRef(new Animated.Value(1)).current;

  function handleIn(e) {
    Animated.spring(scale, {
      toValue: scaleTo,
      useNativeDriver: true,
      speed: 44,
      bounciness: 1,
    }).start();
    onPressIn?.(e);
  }

  function handleOut(e) {
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 32,
      bounciness: 4,
    }).start();
    onPressOut?.(e);
  }

  return (
    <AnimatedPressable
      onPress={onPress}
      onPressIn={handleIn}
      onPressOut={handleOut}
      disabled={disabled}
      hitSlop={hitSlop}
      style={[style, { transform: [{ scale }] }]}
    >
      {children}
    </AnimatedPressable>
  );
}

/**
 * Smooth native fade + subtle slide entrance wrapper.
 */
export function FadeSlideView({
  children,
  delay = 0,
  offsetY = 10,
  offsetX = 0,
  duration = 260,
  style,
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(offsetY)).current;
  const translateX = useRef(new Animated.Value(offsetX)).current;

  useEffect(() => {
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration,
        delay,
        easing: LUXURY_EASE,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration,
        delay,
        easing: LUXURY_EASE,
        useNativeDriver: true,
      }),
      Animated.timing(translateX, {
        toValue: 0,
        duration,
        delay,
        easing: LUXURY_EASE,
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [opacity, translateY, translateX, delay, duration]);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          transform: [{ translateY }, { translateX }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/**
 * Live radar-pulsing indicator dot (60fps native driver).
 */
export function PulsingDot({ color = '#10B981', size = 8, active = true }) {
  const ring = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) {
      ring.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.timing(ring, {
        toValue: 1,
        duration: 1600,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [active, ring]);

  const scale = ring.interpolate({ inputRange: [0, 1], outputRange: [1, 2.3] });
  const opacity = ring.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.6, 0.18, 0] });

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {active && (
        <Animated.View
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            transform: [{ scale }],
            opacity,
          }}
        />
      )}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

/**
 * Apple / Blinkit style spring sliding segmented control.
 * Defaults to crisp elevated white thumb on soft porcelain slate track.
 */
export function SlidingSegment({
  options,
  selectedKey,
  onSelect,
  activeColor = '#FFFFFF',
  activeTextColor = '#0A0F1C',
  trackColor = '#E9EEF4',
  style,
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.key === selectedKey)
  );
  const translateX = useRef(new Animated.Value(0)).current;
  const padding = 4;
  const innerWidth = Math.max(0, trackWidth - padding * 2);
  const segWidth = options.length > 0 ? innerWidth / options.length : 0;

  useEffect(() => {
    if (segWidth <= 0) return;
    Animated.spring(translateX, {
      toValue: activeIdx * segWidth,
      useNativeDriver: true,
      speed: 28,
      bounciness: 3,
    }).start();
  }, [activeIdx, segWidth, translateX]);

  return (
    <View
      style={[styles.segTrack, { backgroundColor: trackColor, padding }, style]}
      onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
    >
      {segWidth > 0 && (
        <Animated.View
          style={[
            styles.segThumb,
            {
              width: segWidth,
              backgroundColor: activeColor,
              transform: [{ translateX }],
            },
          ]}
        />
      )}
      {options.map((opt) => {
        const isActive = opt.key === selectedKey;
        return (
          <Pressable
            key={opt.key}
            style={styles.segOption}
            onPress={() => onSelect(opt.key)}
          >
            {opt.renderLabel ? (
              opt.renderLabel(isActive)
            ) : (
              <Text
                style={[
                  styles.segLabel,
                  isActive ? { color: activeTextColor, fontWeight: '700' } : null,
                ]}
                numberOfLines={1}
              >
                {opt.label}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  segTrack: {
    flexDirection: 'row',
    borderRadius: 14,
    position: 'relative',
    alignItems: 'center',
  },
  segThumb: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: 10.5,
    shadowColor: '#0A0F1C',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 2,
  },
  segOption: {
    flex: 1,
    paddingVertical: 9.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
    zIndex: 2,
  },
  segLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
});
