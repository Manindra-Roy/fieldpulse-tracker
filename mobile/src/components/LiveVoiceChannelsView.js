import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { useLiveVoice } from '../context/LiveVoiceContext';
import { COLORS, RADIUS, getInitials } from '../theme/tokens';

function getRoleColors(role) {
  if (role === 'admin') return { bg: '#FEF3C7', text: '#92400E', border: '#FDE68A' };
  if (role === 'guider') return { bg: '#E0F2FE', text: '#075985', border: '#BAE6FD' };
  return { bg: '#ECFDF5', text: '#065F46', border: '#A7F3D0' };
}

function formatCallDuration(connectedAt) {
  if (!connectedAt) return '00:00';
  const totalSec = Math.max(0, Math.floor((Date.now() - connectedAt) / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function SpeakingBars() {
  const b1 = useRef(new Animated.Value(0.35)).current;
  const b2 = useRef(new Animated.Value(0.85)).current;
  const b3 = useRef(new Animated.Value(0.5)).current;

  useEffect(() => {
    const loop = (val, dur, delay) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, { toValue: 1, duration: dur, useNativeDriver: true }),
          Animated.timing(val, { toValue: 0.28, duration: dur, useNativeDriver: true }),
        ])
      );
    const a1 = loop(b1, 280, 0);
    const a2 = loop(b2, 240, 90);
    const a3 = loop(b3, 310, 160);
    a1.start();
    a2.start();
    a3.start();
    return () => {
      a1.stop();
      a2.stop();
      a3.stop();
    };
  }, [b1, b2, b3]);

  return (
    <View style={styles.waveRow}>
      <Animated.View style={[styles.waveBar, { transform: [{ scaleY: b1 }] }]} />
      <Animated.View style={[styles.waveBar, { transform: [{ scaleY: b2 }] }]} />
      <Animated.View style={[styles.waveBar, { transform: [{ scaleY: b3 }] }]} />
    </View>
  );
}

export default function LiveVoiceChannelsView() {
  const { user } = useAuth();
  const {
    rooms,
    voiceState,
    refreshRooms,
    joinRoom,
    leaveRoom,
    toggleMute,
    toggleDeafen,
    toggleSpeaker,
    setPttMode,
    setPttActive,
    togglePeerLocalMute,
    clearError,
  } = useLiveVoice();

  const isConnected = voiceState.status === 'connected' && Boolean(voiceState.roomId);
  const isConnecting = voiceState.status === 'connecting';
  const [durationText, setDurationText] = useState('00:00');

  useEffect(() => {
    refreshRooms();
  }, [refreshRooms]);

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

  const effectiveMuted =
    voiceState.deafened || voiceState.muted || (voiceState.pttMode && !voiceState.pttActive);
  const locallyMutedSet = new Set(voiceState.locallyMutedPeers || []);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {voiceState.error ? (
        <View style={styles.errorBanner}>
          <Ionicons name="alert-circle" size={16} color={COLORS.danger} />
          <Text style={styles.errorText}>{voiceState.error}</Text>
          {!isConnected && voiceState.lastRoomId ? (
            <TouchableOpacity
              style={styles.rejoinChip}
              onPress={() => joinRoom(voiceState.lastRoomId)}
            >
              <Text style={styles.rejoinChipText}>Rejoin</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity onPress={clearError} style={styles.dismissErrorBtn}>
            <Ionicons name="close" size={16} color="#991B1B" />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Active Connected Live Voice Stage */}
      {(isConnected || isConnecting) && (
        <View style={styles.stageCard}>
          <View style={styles.stageHeader}>
            <View style={styles.stageHeaderLeft}>
              <View style={styles.liveBadge}>
                <View style={styles.liveDot} />
                <Text style={styles.liveBadgeText}>
                  {isConnecting ? 'CONNECTING' : `VOICE LIVE · ${durationText}`}
                </Text>
              </View>
              <Text style={styles.stageTitle} numberOfLines={1}>
                {voiceState.roomName || 'Voice Channel'}
              </Text>
            </View>
            <View style={styles.countPill}>
              <Ionicons name="people" size={12} color="#6EE7B7" />
              <Text style={styles.countPillText}>{voiceState.participants.length}</Text>
            </View>
          </View>

          {isConnecting ? (
            <View style={styles.connectingBox}>
              <ActivityIndicator size="small" color="#10B981" />
              <Text style={styles.connectingText}>Establishing real-time voice audio...</Text>
            </View>
          ) : (
            <View style={styles.grid}>
              {(voiceState.participants || []).map((p) => {
                const isSelf =
                  p.socketId === voiceState.selfSocketId || p.userId === user?.id;
                const isLocallyMuted = locallyMutedSet.has(p.socketId);
                const isSpeaking =
                  Boolean(p.speaking) && !p.muted && !p.deafened && !isLocallyMuted;
                const peerConn = voiceState.peerStates?.[p.socketId];
                const roleColors = getRoleColors(p.role);

                return (
                  <View
                    key={p.socketId}
                    style={[styles.memberCard, isSpeaking && styles.memberCardSpeaking]}
                  >
                    {!isSelf && (
                      <TouchableOpacity
                        style={[
                          styles.localMuteBtn,
                          isLocallyMuted && styles.localMuteBtnActive,
                        ]}
                        onPress={() => togglePeerLocalMute(p.socketId)}
                        activeOpacity={0.75}
                      >
                        <Ionicons
                          name={isLocallyMuted ? 'volume-mute' : 'volume-high-outline'}
                          size={13}
                          color={isLocallyMuted ? '#FCA5A5' : '#94A3B8'}
                        />
                      </TouchableOpacity>
                    )}

                    <View
                      style={[
                        styles.avatarRing,
                        isSpeaking ? styles.avatarRingSpeaking : styles.avatarRingIdle,
                      ]}
                    >
                      <View
                        style={[
                          styles.avatarCircle,
                          isSpeaking && styles.avatarCircleSpeaking,
                        ]}
                      >
                        {p.avatarUrl ? (
                          <Image source={{ uri: p.avatarUrl }} style={styles.avatarPhoto} />
                        ) : (
                          <Text
                            style={[
                              styles.avatarInitials,
                              isSpeaking && styles.avatarInitialsSpeaking,
                            ]}
                          >
                            {getInitials(p.name)}
                          </Text>
                        )}
                      </View>
                      {isSpeaking ? (
                        <View style={styles.speakingBadge}>
                          <Ionicons name="volume-high" size={10} color={COLORS.chrome} />
                        </View>
                      ) : p.deafened || p.muted ? (
                        <View style={styles.mutedBadge}>
                          <Ionicons
                            name={p.deafened ? 'volume-mute' : 'mic-off'}
                            size={10}
                            color={COLORS.white}
                          />
                        </View>
                      ) : null}
                    </View>

                    <Text style={styles.memberName} numberOfLines={1}>
                      {p.name}
                      {isSelf ? ' (You)' : ''}
                    </Text>

                    {isSpeaking ? (
                      <View style={styles.speakingRow}>
                        <SpeakingBars />
                        <Text style={styles.speakingLabel}>Speaking</Text>
                      </View>
                    ) : null}

                    <View style={styles.memberMetaRow}>
                      <View
                        style={[
                          styles.roleTag,
                          { backgroundColor: roleColors.bg, borderColor: roleColors.border },
                        ]}
                      >
                        <Text style={[styles.roleTagText, { color: roleColors.text }]}>
                          {String(p.role || 'agent').toUpperCase()}
                        </Text>
                      </View>
                      {!isSelf && peerConn && peerConn !== 'connected' ? (
                        <Text style={styles.connStateText}>
                          {peerConn === 'failed' ? 'retrying' : 'linking'}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* Open Mic vs Push-to-Talk Mode Switcher */}
          <View style={styles.modeSwitch}>
            <TouchableOpacity
              style={[styles.modeOption, !voiceState.pttMode && styles.modeOptionActive]}
              onPress={() => setPttMode(false)}
              activeOpacity={0.8}
            >
              <Text
                style={[styles.modeOptionText, !voiceState.pttMode && styles.modeOptionTextActive]}
              >
                Open Mic
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.modeOption, voiceState.pttMode && styles.modeOptionActiveAmber]}
              onPress={() => setPttMode(true)}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.modeOptionText,
                  voiceState.pttMode && styles.modeOptionTextActiveAmber,
                ]}
              >
                Push-to-Talk
              </Text>
            </TouchableOpacity>
          </View>

          {/* Big Hold-to-Talk button in PTT mode */}
          {voiceState.pttMode && (
            <TouchableOpacity
              style={[styles.pttBigBtn, voiceState.pttActive && styles.pttBigBtnActive]}
              onPressIn={() => setPttActive(true)}
              onPressOut={() => setPttActive(false)}
              activeOpacity={0.9}
            >
              <Ionicons
                name="mic"
                size={20}
                color={voiceState.pttActive ? COLORS.chrome : '#FCD34D'}
              />
              <Text
                style={[styles.pttBigBtnText, voiceState.pttActive && styles.pttBigBtnTextActive]}
              >
                {voiceState.pttActive ? 'TRANSMITTING LIVE...' : 'HOLD TO TALK'}
              </Text>
            </TouchableOpacity>
          )}

          {/* Bottom 4-Button Voice Control Bar */}
          <View style={styles.controlsRow}>
            <TouchableOpacity
              style={[styles.ctrlBtn, effectiveMuted ? styles.ctrlDanger : styles.ctrlEmerald]}
              onPress={toggleMute}
              activeOpacity={0.8}
            >
              <Ionicons
                name={effectiveMuted ? 'mic-off' : 'mic'}
                size={18}
                color={effectiveMuted ? '#FCA5A5' : '#6EE7B7'}
              />
              <Text
                style={[
                  styles.ctrlLabel,
                  { color: effectiveMuted ? '#FCA5A5' : '#6EE7B7' },
                ]}
              >
                {effectiveMuted ? 'Muted' : 'Mic On'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ctrlBtn, voiceState.speakerOn ? styles.ctrlAmber : styles.ctrlNeutral]}
              onPress={toggleSpeaker}
              activeOpacity={0.8}
            >
              <Ionicons
                name={voiceState.speakerOn ? 'volume-high' : 'ear-outline'}
                size={18}
                color={voiceState.speakerOn ? '#FCD34D' : '#CBD5E1'}
              />
              <Text
                style={[
                  styles.ctrlLabel,
                  { color: voiceState.speakerOn ? '#FCD34D' : '#CBD5E1' },
                ]}
              >
                {voiceState.speakerOn ? 'Speaker' : 'Earpiece'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ctrlBtn, voiceState.deafened ? styles.ctrlDanger : styles.ctrlNeutral]}
              onPress={toggleDeafen}
              activeOpacity={0.8}
            >
              <Ionicons
                name={voiceState.deafened ? 'volume-mute' : 'headset-outline'}
                size={18}
                color={voiceState.deafened ? '#FCA5A5' : '#CBD5E1'}
              />
              <Text
                style={[
                  styles.ctrlLabel,
                  { color: voiceState.deafened ? '#FCA5A5' : '#CBD5E1' },
                ]}
              >
                {voiceState.deafened ? 'Deaf' : 'Audio'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ctrlBtn, styles.ctrlHangup]}
              onPress={leaveRoom}
              activeOpacity={0.8}
            >
              <Ionicons
                name="call"
                size={18}
                color={COLORS.white}
                style={{ transform: [{ rotate: '135deg' }] }}
              />
              <Text style={[styles.ctrlLabel, { color: COLORS.white }]}>Leave</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Voice Channels Directory */}
      <View style={styles.sectionHeader}>
        <View style={{ flex: 1, marginRight: 10 }}>
          <Text style={styles.sectionTitle}>Live Voice Channels</Text>
          <Text style={styles.sectionSub}>
            Tap Join to talk live — stays active across Map, Pins &amp; Shift
          </Text>
        </View>
        <TouchableOpacity style={styles.refreshBtn} onPress={refreshRooms} activeOpacity={0.75}>
          <Ionicons name="refresh" size={16} color={COLORS.inkSecondary} />
        </TouchableOpacity>
      </View>

      {rooms.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="headset-outline" size={28} color={COLORS.inkSubtle} />
          <Text style={styles.emptyTitle}>Loading Voice Channels...</Text>
          <Text style={styles.emptySub}>
            Make sure you are online, then tap refresh to see your voice channels.
          </Text>
        </View>
      ) : (
        rooms.map((room) => {
          const joinedThis = voiceState.roomId === room.roomId;
          const members = room.participants || [];
          const isLobby = room.type === 'lobby';

          return (
            <View
              key={room.roomId}
              style={[styles.channelCard, joinedThis && styles.channelCardActive]}
            >
              <View style={styles.channelTop}>
                <View style={styles.channelInfo}>
                  <View
                    style={[
                      styles.channelIcon,
                      isLobby ? styles.channelIconLobby : styles.channelIconTeam,
                    ]}
                  >
                    <Ionicons
                      name={isLobby ? 'radio' : 'shield-checkmark'}
                      size={18}
                      color={isLobby ? '#D97706' : '#0284C7'}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.channelName} numberOfLines={1}>
                      {room.name}
                    </Text>
                    <Text style={styles.channelSub} numberOfLines={1}>
                      {room.subtitle}
                    </Text>
                  </View>
                </View>

                {joinedThis ? (
                  <View style={styles.joinedPill}>
                    <View style={styles.liveDotSmall} />
                    <Text style={styles.joinedPillText}>Live</Text>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={[styles.joinBtn, isConnecting && { opacity: 0.5 }]}
                    disabled={isConnecting}
                    onPress={() => joinRoom(room.roomId)}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="headset" size={14} color={COLORS.white} />
                    <Text style={styles.joinBtnText}>Join</Text>
                  </TouchableOpacity>
                )}
              </View>

              {members.length > 0 ? (
                <View style={styles.memberChips}>
                  {members.map((m) => (
                    <View
                      key={m.socketId}
                      style={[styles.memberChip, m.speaking && styles.memberChipSpeaking]}
                    >
                      <View
                        style={[
                          styles.chipDot,
                          { backgroundColor: m.muted ? COLORS.danger : COLORS.emerald },
                        ]}
                      />
                      <Text
                        style={[styles.memberChipText, m.speaking && styles.memberChipTextSpeaking]}
                      >
                        {m.name}
                      </Text>
                      {m.muted && <Ionicons name="mic-off" size={11} color={COLORS.danger} />}
                    </View>
                  ))}
                </View>
              ) : (
                <View style={styles.emptyChannelRow}>
                  <Ionicons name="people-outline" size={13} color={COLORS.inkSubtle} />
                  <Text style={styles.emptyChannelText}>
                    No one inside yet — tap Join to start live voice
                  </Text>
                </View>
              )}
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.canvas },
  content: { padding: 14, paddingBottom: 118 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  errorText: { flex: 1, color: '#991B1B', fontSize: 12, fontWeight: '600' },
  rejoinChip: {
    backgroundColor: COLORS.emerald,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  rejoinChipText: { color: COLORS.white, fontSize: 11, fontWeight: '800' },
  dismissErrorBtn: { padding: 2 },

  stageCard: {
    backgroundColor: COLORS.chrome,
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.35)',
    marginBottom: 18,
  },
  stageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  stageHeaderLeft: { flex: 1, marginRight: 8 },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#10B981' },
  liveBadgeText: {
    color: '#34D399',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  stageTitle: {
    color: COLORS.white,
    fontSize: 16,
    fontWeight: '800',
    marginTop: 2,
  },
  countPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(16,185,129,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.35)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  countPillText: { color: '#6EE7B7', fontSize: 12, fontWeight: '800' },
  connectingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 22,
  },
  connectingText: { color: '#CBD5E1', fontSize: 13, fontWeight: '600' },

  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 12,
  },
  memberCard: {
    flexBasis: '47%',
    flexGrow: 1,
    maxWidth: '48.5%',
    backgroundColor: '#151D2B',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    position: 'relative',
  },
  memberCardSpeaking: {
    borderColor: '#10B981',
    backgroundColor: 'rgba(16,185,129,0.12)',
  },
  localMuteBtn: {
    position: 'absolute',
    right: 7,
    top: 7,
    width: 24,
    height: 24,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  localMuteBtnActive: {
    backgroundColor: 'rgba(239,68,68,0.22)',
  },
  avatarRing: {
    padding: 3,
    borderRadius: 30,
    borderWidth: 2,
    position: 'relative',
  },
  avatarRingIdle: { borderColor: 'rgba(255,255,255,0.15)' },
  avatarRingSpeaking: { borderColor: '#34D399' },
  avatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#232F43',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarPhoto: {
    width: '100%',
    height: '100%',
  },
  avatarCircleSpeaking: { backgroundColor: '#10B981' },
  avatarInitials: { color: COLORS.white, fontSize: 15, fontWeight: '800' },
  avatarInitialsSpeaking: { color: COLORS.chrome },
  speakingBadge: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#34D399',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutedBadge: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberName: {
    color: COLORS.white,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 8,
    maxWidth: '100%',
  },
  memberMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 5,
  },
  roleTag: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  roleTagText: { fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  connStateText: { fontSize: 9, color: '#FCD34D', fontWeight: '700' },
  speakingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 4,
  },
  speakingLabel: {
    color: '#34D399',
    fontSize: 10,
    fontWeight: '800',
  },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 12,
  },
  waveBar: {
    width: 2.5,
    height: 11,
    borderRadius: 2,
    backgroundColor: '#34D399',
  },

  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: '#090D14',
    borderRadius: 11,
    padding: 3,
    marginTop: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  modeOption: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  modeOptionActive: { backgroundColor: 'rgba(16,185,129,0.22)' },
  modeOptionActiveAmber: { backgroundColor: 'rgba(245,158,11,0.22)' },
  modeOptionText: { color: '#94A3B8', fontSize: 11, fontWeight: '700' },
  modeOptionTextActive: { color: '#6EE7B7' },
  modeOptionTextActiveAmber: { color: '#FCD34D' },

  pttBigBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: 13,
    backgroundColor: 'rgba(245,158,11,0.18)',
    borderWidth: 1.5,
    borderColor: 'rgba(245,158,11,0.55)',
  },
  pttBigBtnActive: {
    backgroundColor: '#10B981',
    borderColor: '#34D399',
  },
  pttBigBtnText: {
    color: '#FDE68A',
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  pttBigBtnTextActive: { color: COLORS.chrome },

  controlsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  ctrlBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: 1,
  },
  ctrlEmerald: {
    backgroundColor: 'rgba(16,185,129,0.16)',
    borderColor: 'rgba(16,185,129,0.4)',
  },
  ctrlAmber: {
    backgroundColor: 'rgba(245,158,11,0.16)',
    borderColor: 'rgba(245,158,11,0.4)',
  },
  ctrlDanger: {
    backgroundColor: 'rgba(239,68,68,0.18)',
    borderColor: 'rgba(239,68,68,0.45)',
  },
  ctrlNeutral: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderColor: 'rgba(255,255,255,0.12)',
  },
  ctrlHangup: {
    backgroundColor: '#DC2626',
    borderColor: '#EF4444',
  },
  ctrlLabel: { fontSize: 10, fontWeight: '800' },

  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 15, fontWeight: '800', color: COLORS.ink },
  sectionSub: { fontSize: 11, color: COLORS.inkMuted, marginTop: 2 },
  refreshBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },

  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 24,
    alignItems: 'center',
  },
  emptyTitle: { fontSize: 14, fontWeight: '700', color: COLORS.ink, marginTop: 10 },
  emptySub: { fontSize: 12, color: COLORS.inkMuted, textAlign: 'center', marginTop: 4 },

  channelCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    marginBottom: 10,
  },
  channelCardActive: {
    borderColor: '#10B981',
    backgroundColor: '#F0FDF4',
  },
  channelTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  channelInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  channelIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  channelIconLobby: { backgroundColor: '#FEF3C7' },
  channelIconTeam: { backgroundColor: '#E0F2FE' },
  channelName: { fontSize: 14, fontWeight: '800', color: COLORS.ink },
  channelSub: { fontSize: 11, color: COLORS.inkMuted, marginTop: 1 },
  joinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.emerald,
    borderRadius: 10,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  joinBtnText: { color: COLORS.white, fontSize: 12, fontWeight: '800' },
  joinedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.emeraldSoft,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  liveDotSmall: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.emerald },
  joinedPillText: { color: '#065F46', fontSize: 11, fontWeight: '800' },

  memberChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  memberChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.canvas,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  memberChipSpeaking: {
    backgroundColor: COLORS.emeraldSoft,
    borderColor: '#34D399',
  },
  chipDot: { width: 6, height: 6, borderRadius: 3 },
  memberChipText: { fontSize: 11, fontWeight: '600', color: COLORS.inkSecondary },
  memberChipTextSpeaking: { color: '#065F46', fontWeight: '800' },
  emptyChannelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  emptyChannelText: { fontSize: 11, color: COLORS.inkSubtle },
});
