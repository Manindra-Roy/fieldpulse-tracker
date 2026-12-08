import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLiveVoice } from '../context/LiveVoiceContext';
import { COLORS, SHADOW } from '../theme/tokens';

function formatCallDuration(connectedAt) {
  if (!connectedAt) return '00:00';
  const totalSec = Math.max(0, Math.floor((Date.now() - connectedAt) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function IslandEqualizer({ active }) {
  const b1 = useRef(new Animated.Value(0.35)).current;
  const b2 = useRef(new Animated.Value(0.65)).current;
  const b3 = useRef(new Animated.Value(0.45)).current;
  const b4 = useRef(new Animated.Value(0.75)).current;

  useEffect(() => {
    if (!active) {
      b1.setValue(0.28);
      b2.setValue(0.38);
      b3.setValue(0.32);
      b4.setValue(0.28);
      return undefined;
    }
    const makeWave = (val, dur, lo, hi) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(val, { toValue: hi, duration: dur, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(val, { toValue: lo, duration: dur, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ])
      );
    const anims = [
      makeWave(b1, 280, 0.25, 1.0),
      makeWave(b2, 220, 0.35, 1.0),
      makeWave(b3, 310, 0.2, 0.95),
      makeWave(b4, 250, 0.3, 1.0),
    ];
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [active, b1, b2, b3, b4]);

  return (
    <View style={styles.eqRow}>
      {[b1, b2, b3, b4].map((v, idx) => (
        <Animated.View
          key={idx}
          style={[
            styles.eqBar,
            {
              backgroundColor: active ? '#34D399' : '#64748B',
              transform: [{ scaleY: v }],
            },
          ]}
        />
      ))}
    </View>
  );
}

/**
 * Dynamic Island-style floating top Live Voice capsule.
 * Floats cleanly above every screen with real-time equalizer bars & quick controls.
 */
export default function LiveVoiceHud({ topInset = 24, onPressOpen }) {
  const {
    voiceState,
    toggleMute,
    toggleSpeaker,
    toggleDeafen,
    setPttActive,
    leaveRoom,
  } = useLiveVoice();

  const isConnected = voiceState.status === 'connected' && Boolean(voiceState.roomId);
  const isConnecting = voiceState.status === 'connecting';
  const [durationText, setDurationText] = useState('00:00');
  const slideY = useRef(new Animated.Value(-24)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!isConnected && !isConnecting) {
      slideY.setValue(-24);
      opacity.setValue(0);
      return;
    }
    Animated.parallel([
      Animated.spring(slideY, {
        toValue: 0,
        tension: 110,
        friction: 11,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start();
  }, [isConnected, isConnecting, slideY, opacity]);

  useEffect(() => {
    if (!isConnected || !voiceState.connectedAt) {
      setDurationText('00:00');
      return undefined;
    }
    setDurationText(formatCallDuration(voiceState.connectedAt));
    const timer = setInterval(() => {
      setDurationText(formatCallDuration(voiceState.connectedAt));
    }, 1000);
    return () => clearInterval(timer);
  }, [isConnected, voiceState.connectedAt]);

  if (!isConnected && !isConnecting) return null;

  const speakers = (voiceState.participants || []).filter(
    (p) => p.speaking && !p.muted && !p.deafened
  );
  const effectiveMuted =
    voiceState.deafened || voiceState.muted || (voiceState.pttMode && !voiceState.pttActive);

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.outer,
        {
          top: topInset + 6,
          opacity,
          transform: [{ translateY: slideY }],
        },
      ]}
    >
      <View style={styles.island}>
        <TouchableOpacity style={styles.left} activeOpacity={0.82} onPress={onPressOpen}>
          <View style={styles.eqBadge}>
            <IslandEqualizer active={speakers.length > 0 || isConnecting} />
          </View>
          <View style={styles.textWrap}>
            <Text style={styles.title} numberOfLines={1}>
              {isConnecting ? 'Connecting Voice...' : voiceState.roomName}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {speakers.length > 0
                ? `${speakers.map((s) => String(s?.name || 'User').split(' ')[0]).join(', ')} speaking`
                : `${voiceState.participants.length} live · ${durationText}`}
            </Text>
          </View>
        </TouchableOpacity>

        <View style={styles.actions}>
          {voiceState.pttMode ? (
            <TouchableOpacity
              style={[styles.pttChip, voiceState.pttActive && styles.pttChipActive]}
              onPressIn={() => setPttActive(true)}
              onPressOut={() => setPttActive(false)}
              activeOpacity={0.85}
            >
              <Ionicons
                name="mic"
                size={13}
                color={voiceState.pttActive ? COLORS.chrome : COLORS.white}
              />
              <Text style={[styles.pttText, voiceState.pttActive && styles.pttTextActive]}>PTT</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.iconBtn, effectiveMuted ? styles.btnDanger : styles.btnEmerald]}
              onPress={toggleMute}
              activeOpacity={0.8}
            >
              <Ionicons
                name={effectiveMuted ? 'mic-off' : 'mic'}
                size={14}
                color={effectiveMuted ? '#FCA5A5' : '#6EE7B7'}
              />
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[styles.iconBtn, voiceState.speakerOn ? styles.btnAmber : styles.btnNeutral]}
            onPress={toggleSpeaker}
            activeOpacity={0.8}
          >
            <Ionicons
              name={voiceState.speakerOn ? 'volume-high' : 'ear-outline'}
              size={14}
              color={voiceState.speakerOn ? '#FCD34D' : '#CBD5E1'}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.iconBtn, voiceState.deafened ? styles.btnDanger : styles.btnNeutral]}
            onPress={toggleDeafen}
            activeOpacity={0.8}
          >
            <Ionicons
              name={voiceState.deafened ? 'volume-mute' : 'headset-outline'}
              size={14}
              color={voiceState.deafened ? '#FCA5A5' : '#CBD5E1'}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.iconBtn, styles.btnHangup]}
            onPress={leaveRoom}
            activeOpacity={0.8}
          >
            <Ionicons
              name="call"
              size={13}
              color={COLORS.white}
              style={{ transform: [{ rotate: '135deg' }] }}
            />
          </TouchableOpacity>
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  outer: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 120,
    elevation: 120,
  },
  island: {
    backgroundColor: 'rgba(7, 11, 20, 0.97)',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.42)',
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    ...SHADOW.floating,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flex: 1,
  },
  eqBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    height: 16,
  },
  eqBar: {
    width: 2.5,
    height: 15,
    borderRadius: 2,
  },
  textWrap: {
    flex: 1,
  },
  title: {
    color: COLORS.white,
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: -0.1,
  },
  sub: {
    color: '#A7F3D0',
    fontSize: 10.5,
    fontWeight: '600',
    marginTop: 1,
    fontVariant: ['tabular-nums'],
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  btnEmerald: {
    backgroundColor: 'rgba(16, 185, 129, 0.18)',
    borderColor: 'rgba(16, 185, 129, 0.4)',
  },
  btnDanger: {
    backgroundColor: 'rgba(239, 68, 68, 0.22)',
    borderColor: 'rgba(239, 68, 68, 0.45)',
  },
  btnAmber: {
    backgroundColor: 'rgba(245, 158, 11, 0.22)',
    borderColor: 'rgba(245, 158, 11, 0.45)',
  },
  btnNeutral: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  btnHangup: {
    backgroundColor: COLORS.danger,
    borderColor: '#EF4444',
  },
  pttChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  pttChipActive: {
    backgroundColor: '#34D399',
    borderColor: '#6EE7B7',
  },
  pttText: {
    color: COLORS.white,
    fontSize: 11,
    fontWeight: '800',
  },
  pttTextActive: {
    color: COLORS.chrome,
  },
});
