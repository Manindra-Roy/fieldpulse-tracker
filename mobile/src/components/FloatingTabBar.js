import React, { useEffect, useState } from 'react';
import {
  Keyboard,
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  UIManager,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLiveVoice } from '../context/LiveVoiceContext';
import { PulsingDot } from './SmoothUI';
import { COLORS, SHADOW } from '../theme/tokens';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const TAB_META = {
  Shift: { label: 'Home', active: 'grid', inactive: 'grid-outline' },
  Map: { label: 'Map', active: 'map', inactive: 'map-outline' },
  Pins: { label: 'Pins', active: 'location', inactive: 'location-outline' },
  Chat: { label: 'Radio', active: 'chatbubbles', inactive: 'chatbubbles-outline' },
  Profile: { label: 'Profile', active: 'person', inactive: 'person-outline' },
};

/**
 * Floating Obsidian Pill Navigation Dock (Arc / iOS 18 / Nothing OS style).
 * Active item smoothly expands into an illuminated white capsule with icon + label;
 * auto-hides cleanly when the Android keyboard opens.
 */
export default function FloatingTabBar({ state, descriptors, navigation }) {
  const insets = useSafeAreaInsets();
  const { totalOnlineInVoice, voiceState } = useLiveVoice();
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const voiceLive = voiceState.status === 'connected';
  const bottomOffset = Math.max(insets.bottom, 10) + 6;

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  if (keyboardOpen) return null;

  return (
    <View pointerEvents="box-none" style={[styles.outerWrap, { bottom: bottomOffset }]}>
      <View style={styles.dock}>
        {state.routes.map((route, index) => {
          const isFocused = state.index === index;
          const meta = TAB_META[route.name] || {
            label: route.name,
            active: 'ellipse',
            inactive: 'ellipse-outline',
          };
          const isRadio = route.name === 'Chat';
          const showVoicePulse = isRadio && (voiceLive || totalOnlineInVoice > 0);

          const onPress = () => {
            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!isFocused && !event.defaultPrevented) {
              LayoutAnimation.configureNext({
                duration: 210,
                update: { type: LayoutAnimation.Types.easeInEaseOut },
              });
              navigation.navigate(route.name, route.params);
            }
          };

          const onLongPress = () => {
            navigation.emit({
              type: 'tabLongPress',
              target: route.key,
            });
          };

          return (
            <Pressable
              key={route.key}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              accessibilityLabel={descriptors[route.key]?.options?.tabBarAccessibilityLabel}
              onPress={onPress}
              onLongPress={onLongPress}
              style={[styles.tabBtn, isFocused && styles.tabBtnActive]}
            >
              <View style={styles.iconBox}>
                <Ionicons
                  name={isFocused ? meta.active : meta.inactive}
                  size={20}
                  color={
                    isFocused
                      ? COLORS.white
                      : showVoicePulse
                        ? '#16A34A'
                        : '#6B7280'
                  }
                />
                {showVoicePulse && !isFocused && (
                  <View style={styles.pulseAnchor}>
                    <PulsingDot active size={6} color="#16A34A" />
                  </View>
                )}
              </View>

              {isFocused && (
                <Text style={styles.activeLabel} numberOfLines={1}>
                  {meta.label}
                </Text>
              )}

              {isRadio && totalOnlineInVoice > 0 && isFocused && (
                <View style={styles.inlineCount}>
                  <Text style={styles.inlineCountText}>{totalOnlineInVoice}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outerWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 50,
  },
  dock: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: 420,
    backgroundColor: 'rgba(255, 255, 255, 0.97)',
    borderRadius: 30,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.12,
    shadowRadius: 24,
    elevation: 12,
  },
  tabBtn: {
    height: 44,
    minWidth: 46,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 11,
    gap: 6,
  },
  tabBtnActive: {
    backgroundColor: '#16A34A',
    paddingHorizontal: 15,
    shadowColor: '#16A34A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28,
    shadowRadius: 10,
    elevation: 4,
  },
  iconBox: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseAnchor: {
    position: 'absolute',
    top: -3,
    right: -4,
  },
  activeLabel: {
    color: COLORS.white,
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: -0.1,
  },
  inlineCount: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    borderRadius: 9,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineCountText: {
    color: COLORS.white,
    fontSize: 10,
    fontWeight: '900',
  },
});
