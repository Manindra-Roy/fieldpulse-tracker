import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { useLiveVoice } from '../context/LiveVoiceContext';
import LiveVoiceChannelsView from '../components/LiveVoiceChannelsView';
import { SlidingSegment, triggerSmoothLayout } from '../components/SmoothUI';
import { apiRequest } from '../services/api';
import { getMobileSocket } from '../services/socket';
import {
  cleanupVoiceTempFile,
  formatVoiceDuration,
  playMobileVoiceUrl,
  startMobileVoiceRecording,
  stopMobileVoicePlayback,
  uploadMobileVoiceMessage,
} from '../services/voiceService';
import { formatTimeIST } from '../utils/formatters';
import { COLORS, RADIUS, getInitials } from '../theme/tokens';

const WAVE_HEIGHTS = [7, 13, 18, 11, 20, 15, 9, 19, 14, 17, 10, 16, 12, 18, 11, 8];

function resolveRoutePeer(params, user, knownPeers, isGuider) {
  const targetId = typeof params?.peerId === 'string' ? params.peerId.trim() : '';
  if (!targetId || targetId === user?.id) return null;

  const known = knownPeers.find((p) => p?.id === targetId);
  if (known) return known;

  let role;
  if (!isGuider && (targetId === user?.guider?.id || targetId === user?.guiderId)) {
    role = 'guider';
  } else if (targetId === user?.adminContact?.id) {
    role = 'admin';
  } else if (
    params?.peerRole === 'admin' ||
    params?.peerRole === 'guider' ||
    params?.peerRole === 'agent'
  ) {
    role = params.peerRole;
  } else {
    role = !isGuider ? 'admin' : 'agent';
  }

  const name =
    typeof params?.peerName === 'string' && params.peerName.trim()
      ? params.peerName.trim()
      : role === 'admin'
        ? user?.adminContact?.name || 'Operations Admin'
        : user?.guider?.name || 'Your Guider';

  return { id: targetId, name, avatarUrl: '', role };
}

export default function ChatScreen({ route }) {
  const {
    user,
    socketVersion,
    subscribeChatEvents,
    walkieAutoPlay,
    setWalkieAutoPlay,
    activeSpeaker,
  } = useAuth();
  const { totalOnlineInVoice, voiceState } = useLiveVoice();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, 24);
  const bottomDockClearance = Math.max(insets.bottom, 10) + 74;
  const isGuider = user?.role === 'guider';
  const [commMode, setCommMode] = useState(() =>
    route?.params?.tab === 'voice' && !route?.params?.peerId ? 'voice' : 'chat'
  ); // 'chat' | 'voice'
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const [guiderPeers, setGuiderPeers] = useState([]);
  const [extraAdminPeers, setExtraAdminPeers] = useState([]);
  const [selectedPeer, setSelectedPeer] = useState(() => {
    const initialKnown = [];
    if (!isGuider && user?.guider?.id) initialKnown.push({ ...user.guider, role: 'guider' });
    if (user?.adminContact?.id) initialKnown.push({ ...user.adminContact, role: 'admin' });
    return resolveRoutePeer(route?.params, user, initialKnown, isGuider);
  });
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  // Voice recording & playback state
  const [recording, setRecording] = useState(false);
  const [sendingVoice, setSendingVoice] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [voiceError, setVoiceError] = useState('');
  const [playingId, setPlayingId] = useState(null);
  const [playProgress, setPlayProgress] = useState(0);

  const listRef = useRef(null);
  const recorderRef = useRef(null);
  const timerRef = useRef(null);
  const isMountedRef = useRef(true);
  const isFocusedRef = useRef(false);
  const commModeRef = useRef(commMode);
  const loadReqIdRef = useRef(0);
  const activePeerIdRef = useRef(null);
  const appliedRouteTsRef = useRef(route?.params?.ts || null);
  const pendingRoutePeerRef = useRef(null);
  const agentPeersRef = useRef([]);
  const guiderPeersRef = useRef([]);
  const isStartingVoiceRef = useRef(false);
  const isSendingVoiceRef = useRef(false);
  const talkingPeerRef = useRef(null);
  commModeRef.current = commMode;

  // Agents can chat with their Guider and with an Admin (admin DMs live in a separate thread)
  const agentPeers = [];
  if (!isGuider) {
    if (user?.guider?.id) agentPeers.push({ ...user.guider, role: 'guider' });
    if (user?.adminContact?.id && !agentPeers.some((p) => p.id === user.adminContact.id)) {
      agentPeers.push({ ...user.adminContact, role: 'admin' });
    }
    for (const extra of extraAdminPeers) {
      if (extra?.id && extra.id !== user?.id && !agentPeers.some((p) => p.id === extra.id)) {
        agentPeers.push(extra);
      }
    }
    if (
      selectedPeer?.id &&
      selectedPeer.id !== user?.id &&
      !agentPeers.some((p) => p.id === selectedPeer.id)
    ) {
      agentPeers.push(selectedPeer);
    }
  }
  agentPeersRef.current = agentPeers;
  guiderPeersRef.current = guiderPeers;

  const defaultContact = isGuider ? user?.adminContact : user?.guider || user?.adminContact;
  const agentSelected = !isGuider
    ? agentPeers.find((p) => p.id === selectedPeer?.id) || null
    : null;
  const activePeer = isGuider && selectedPeer ? selectedPeer : agentSelected || defaultContact;
  const guiderId = activePeer?.id || (!isGuider ? user?.guiderId : null);
  const guiderName = activePeer?.name || (isGuider ? 'Operations Admin' : 'Your Guider');
  const activePeerRole =
    activePeer?.role ||
    (activePeer?.id && activePeer.id === user?.adminContact?.id
      ? 'admin'
      : isGuider
      ? 'admin'
      : 'guider');
  activePeerIdRef.current = guiderId;
  if (pendingRoutePeerRef.current && guiderId === pendingRoutePeerRef.current) {
    pendingRoutePeerRef.current = null;
  }

  useEffect(() => {
    const routeTs = route?.params?.ts || null;
    const isNewRouteParams = routeTs !== appliedRouteTsRef.current;
    if (isNewRouteParams) {
      if (route?.params?.tab === 'voice') {
        setCommMode('voice');
      } else if (route?.params?.tab === 'chat') {
        setCommMode('chat');
      }
    }

    const targetPeer = resolveRoutePeer(
      route?.params,
      user,
      isGuider ? guiderPeersRef.current : agentPeersRef.current,
      isGuider
    );
    if (targetPeer && isNewRouteParams) {
      setCommMode('chat');
      if (targetPeer.id !== activePeerIdRef.current) {
        pendingRoutePeerRef.current = targetPeer.id;
      }
      setSelectedPeer(targetPeer);
      if (!isGuider && targetPeer.role === 'admin' && targetPeer.id !== user?.adminContact?.id) {
        setExtraAdminPeers((prev) =>
          prev.some((p) => p.id === targetPeer.id) ? prev : [...prev, targetPeer]
        );
      }
    }
    appliedRouteTsRef.current = routeTs;
  }, [
    route?.params?.tab,
    route?.params?.peerId,
    route?.params?.peerName,
    route?.params?.peerRole,
    route?.params?.ts,
    user?.id,
    user?.guiderId,
    user?.guider,
    user?.adminContact,
    isGuider,
  ]);

  // For Guiders on mobile, load Admin contact + assigned team agents so they can chat with anyone on their line
  const loadGuiderContacts = useCallback(async () => {
    if (!isGuider) return;
    try {
      const [usersRes, threadsRes] = await Promise.all([
        apiRequest('/api/users').catch(() => ({ users: [] })),
        apiRequest('/api/messages/threads').catch(() => ({ threads: [] })),
      ]);
      const list = [];
      if (user?.adminContact?.id) {
        list.push({
          id: user.adminContact.id,
          name: user.adminContact.name,
          avatarUrl: user.adminContact.avatarUrl || '',
          role: 'admin',
        });
      }
      for (const u of usersRes?.users || []) {
        if (u.id && u.id !== user.id && !list.some((x) => x.id === u.id)) {
          list.push({ id: u.id, name: u.name, avatarUrl: u.avatarUrl || '', role: u.role });
        }
      }
      for (const t of threadsRes?.threads || []) {
        if (t?.peerId && t.peer?.name && !list.some((x) => x.id === t.peerId)) {
          list.push({
            id: t.peerId,
            name: t.peer.name,
            avatarUrl: t.peer.avatarUrl || '',
            role: t.peer.role || 'agent',
          });
        }
      }
      if (isMountedRef.current) {
        setGuiderPeers(list);
        setSelectedPeer((cur) => (cur ? list.find((p) => p.id === cur.id) || cur : list[0] || null));
      }
    } catch {
      // ignore
    }
  }, [isGuider, user?.adminContact, user?.id]);

  // For Agents, load any additional active Admin DM threads (supports multi-admin setups)
  const loadAgentAdminPeers = useCallback(async () => {
    if (isGuider) return;
    try {
      const threadsRes = await apiRequest('/api/messages/threads').catch(() => ({ threads: [] }));
      const admins = [];
      for (const t of threadsRes?.threads || []) {
        if (
          t?.peerId &&
          t.peer?.role === 'admin' &&
          t.peer?.isActive !== false &&
          t.peerId !== user?.adminContact?.id &&
          !admins.some((x) => x.id === t.peerId)
        ) {
          admins.push({
            id: t.peerId,
            name: t.peer.name || 'Operations Admin',
            avatarUrl: t.peer.avatarUrl || '',
            role: 'admin',
          });
        }
      }
      if (isMountedRef.current) {
        setExtraAdminPeers((prev) => {
          const merged = [...admins];
          for (const existing of prev) {
            if (
              existing?.id &&
              existing.id !== user?.adminContact?.id &&
              !merged.some((x) => x.id === existing.id)
            ) {
              merged.push(existing);
            }
          }
          return merged;
        });
      }
    } catch {
      // ignore
    }
  }, [isGuider, user?.adminContact?.id]);

  const loadMessages = useCallback(async () => {
    if (!guiderId) return;
    const targetPeerId = guiderId;
    const reqId = ++loadReqIdRef.current;
    try {
      const data = await apiRequest(`/api/messages/${targetPeerId}`);
      if (
        isMountedRef.current &&
        reqId === loadReqIdRef.current &&
        activePeerIdRef.current === targetPeerId
      ) {
        setMessages(data.messages || []);
      }
    } catch (err) {
      console.warn('[Chat] Failed to load messages:', err.message);
    }
  }, [guiderId]);

  useEffect(() => {
    setMessages([]);
  }, [guiderId]);

  // Catch up on anything missed while the socket was down (Socket.io events are not replayed)
  useEffect(() => {
    const sock = getMobileSocket();
    if (!sock) return undefined;
    const onReconnect = () => {
      if (isFocusedRef.current) loadMessages();
    };
    sock.io.on('reconnect', onReconnect);
    return () => {
      sock.io.off('reconnect', onReconnect);
    };
  }, [loadMessages, socketVersion]);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      loadGuiderContacts();
      loadAgentAdminPeers();
      const pendingPeerId =
        pendingRoutePeerRef.current ||
        (route?.params?.ts &&
        route.params.ts !== appliedRouteTsRef.current &&
        typeof route?.params?.peerId === 'string' &&
        route.params.peerId.trim()
          ? route.params.peerId.trim()
          : null);
      if (!pendingPeerId || pendingPeerId === guiderId) {
        loadMessages();
      }
      return () => {
        isFocusedRef.current = false;
        // Cancel any active voice recording if user leaves the Radio tab
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = null;
        if (recorderRef.current) {
          recorderRef.current.cancel();
          recorderRef.current = null;
        }
        if (talkingPeerRef.current) {
          getMobileSocket()?.emit('voice:talking_stop', { peerId: talkingPeerRef.current });
          talkingPeerRef.current = null;
        }
        setRecording(false);
        setElapsedSec(0);
      };
    }, [
      loadGuiderContacts,
      loadAgentAdminPeers,
      loadMessages,
      route?.params?.peerId,
      route?.params?.ts,
      guiderId,
    ])
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopMobileVoicePlayback().catch(() => {});
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      if (talkingPeerRef.current) {
        getMobileSocket()?.emit('voice:talking_stop', { peerId: talkingPeerRef.current });
        talkingPeerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!guiderId) return undefined;
    return subscribeChatEvents((msg) => {
      if (!msg) return;
      const showBroadcastHere =
        (!isGuider && msg.senderId === guiderId) ||
        (isGuider && activePeerRole === 'admin' && msg.senderId === guiderId);
      const belongsHere =
        msg.senderId === guiderId ||
        msg.recipientId === guiderId ||
        (showBroadcastHere && msg.isBroadcast && msg.recipientId === user?.id);

      if (belongsHere) {
        setMessages((prev) => {
          if (prev.some((m) => m._id === msg._id)) return prev;
          return [...prev, msg];
        });
        if (isFocusedRef.current && msg.senderId === guiderId) {
          apiRequest(`/api/messages/${guiderId}/read`, { method: 'PATCH' }).catch(() => {});
        }
      }
    });
  }, [subscribeChatEvents, guiderId, user?.id, isGuider, activePeerRole]);

  async function handleSend() {
    const trimmed = text.trim();
    const targetPeerId = guiderId;
    if (!trimmed || !targetPeerId || sending) return;
    setSending(true);
    setVoiceError('');
    try {
      const res = await apiRequest('/api/messages', {
        method: 'POST',
        body: { recipientId: targetPeerId, text: trimmed },
      });
      if (isMountedRef.current && activePeerIdRef.current === targetPeerId && res?.message) {
        setMessages((prev) => {
          if (prev.some((m) => m._id === res.message._id)) return prev;
          return [...prev, res.message];
        });
      }
      if (isMountedRef.current) setText('');
    } catch (err) {
      if (isMountedRef.current) {
        setVoiceError(err.message || 'Failed to send message');
      }
    } finally {
      if (isMountedRef.current) setSending(false);
    }
  }

  async function handleStartVoice() {
    if (voiceState.status === 'connected' || voiceState.status === 'connecting') {
      setVoiceError('Leave the Live Voice channel before recording a voice note.');
      return;
    }
    if (!guiderId || recording || sendingVoice || isStartingVoiceRef.current || isSendingVoiceRef.current) {
      return;
    }
    isStartingVoiceRef.current = true;
    setVoiceError('');
    try {
      const rec = await startMobileVoiceRecording();
      if (!isMountedRef.current || !isFocusedRef.current || commModeRef.current !== 'chat') {
        await rec.cancel();
        return;
      }
      recorderRef.current = rec;
      talkingPeerRef.current = guiderId;
      setRecording(true);
      setElapsedSec(0);
      getMobileSocket()?.emit('voice:talking_start', { peerId: guiderId });

      timerRef.current = setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      if (isMountedRef.current) {
        setVoiceError(err.message || 'Microphone error');
      }
    } finally {
      isStartingVoiceRef.current = false;
    }
  }

  async function handleCancelVoice() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec) {
      await rec.cancel();
    }
    if (talkingPeerRef.current) {
      getMobileSocket()?.emit('voice:talking_stop', { peerId: talkingPeerRef.current });
      talkingPeerRef.current = null;
    }
    setRecording(false);
    setElapsedSec(0);
  }

  async function handleStopAndSendVoice() {
    const rec = recorderRef.current;
    const targetPeerId = talkingPeerRef.current || guiderId;
    if (!rec || !targetPeerId || isSendingVoiceRef.current) return;
    recorderRef.current = null;
    isSendingVoiceRef.current = true;

    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (talkingPeerRef.current) {
      getMobileSocket()?.emit('voice:talking_stop', { peerId: talkingPeerRef.current });
      talkingPeerRef.current = null;
    }

    setRecording(false);
    setSendingVoice(true);
    setVoiceError('');

    let recordedUriToClean = null;
    try {
      const recorded = await rec.stop();
      if (!recorded?.uri) {
        if (isMountedRef.current) {
          setVoiceError('Could not save audio recording.');
        }
        return;
      }
      recordedUriToClean = recorded.uri;

      const res = await uploadMobileVoiceMessage({
        uri: recorded.uri,
        recipientId: targetPeerId,
        durationSec: recorded.durationSec,
      });

      if (isMountedRef.current && activePeerIdRef.current === targetPeerId && res?.message) {
        setMessages((prev) => {
          if (prev.some((m) => m._id === res.message._id)) return prev;
          return [...prev, res.message];
        });
      }
    } catch (err) {
      if (isMountedRef.current) {
        setVoiceError(err.message || 'Failed to upload voice note');
      }
    } finally {
      if (recordedUriToClean) {
        cleanupVoiceTempFile(recordedUriToClean);
      }
      isSendingVoiceRef.current = false;
      if (isMountedRef.current) {
        setSendingVoice(false);
        setElapsedSec(0);
      }
    }
  }

  useEffect(() => {
    if (recording && elapsedSec >= 120) {
      handleStopAndSendVoice();
    }
  }, [recording, elapsedSec]);

  async function handleTogglePlayVoice(item) {
    if (voiceState.status === 'connected' || voiceState.status === 'connecting') {
      setVoiceError('Leave the Live Voice channel before playing voice notes.');
      return;
    }
    if (playingId === item._id) {
      await stopMobileVoicePlayback();
      setPlayingId(null);
      setPlayProgress(0);
      return;
    }
    setPlayingId(item._id);
    setPlayProgress(0);
    await playMobileVoiceUrl(item.audioUrl, item._id, (status) => {
      if (!isMountedRef.current) return;
      if (status.finished) {
        setPlayingId(null);
        setPlayProgress(0);
      } else {
        setPlayProgress(status.progress || 0);
      }
    });
  }

  const renderModeSwitcher = () => {
    const voiceLive = voiceState.status === 'connected';
    return (
      <View style={[styles.modeHeader, { paddingTop: topInset + 14 }]}>
        <StatusBar style="dark" backgroundColor={COLORS.canvas} />
        <View style={styles.modeTitleRow}>
          <Text style={styles.pageTitle}>Team Radio</Text>
          {voiceLive ? (
            <View style={styles.liveHeaderPill}>
              <View style={styles.liveHeaderDot} />
              <Text style={styles.liveHeaderText}>Voice Live</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.modeBar}>
          <SlidingSegment
            selectedKey={commMode}
            onSelect={(key) => {
              if (key === 'voice' && (recording || recorderRef.current)) {
                handleCancelVoice();
              }
              triggerSmoothLayout();
              setCommMode(key);
            }}
            activeColor={commMode === 'voice' && voiceLive ? COLORS.emerald : COLORS.surface}
            style={{ flex: 1 }}
            options={[
              {
                key: 'chat',
                renderLabel: (active) => (
                  <>
                    <Ionicons
                      name={active ? 'chatbubbles' : 'chatbubbles-outline'}
                      size={15}
                      color={active ? COLORS.ink : COLORS.inkMuted}
                    />
                    <Text
                      style={[
                        styles.modeTabText,
                        active && { color: COLORS.ink, fontWeight: '700' },
                      ]}
                    >
                      Direct Chat
                    </Text>
                  </>
                ),
              },
              {
                key: 'voice',
                renderLabel: (active) => {
                  const isEmeraldBg = active && voiceLive;
                  return (
                    <>
                      <Ionicons
                        name={active ? 'headset' : 'headset-outline'}
                        size={15}
                        color={
                          isEmeraldBg
                            ? COLORS.white
                            : voiceLive
                              ? COLORS.emerald
                              : active
                                ? COLORS.ink
                                : COLORS.inkMuted
                        }
                      />
                      <Text
                        style={[
                          styles.modeTabText,
                          active && {
                            color: isEmeraldBg ? COLORS.white : COLORS.ink,
                            fontWeight: '700',
                          },
                          !active && voiceLive && { color: COLORS.emerald, fontWeight: '700' },
                        ]}
                      >
                        Live Voice
                      </Text>
                      {totalOnlineInVoice > 0 && (
                        <View style={styles.modeBadge}>
                          <Text style={styles.modeBadgeText}>{totalOnlineInVoice}</Text>
                        </View>
                      )}
                    </>
                  );
                },
              },
            ]}
          />
        </View>
      </View>
    );
  };

  if (commMode === 'voice') {
    return (
      <View style={styles.container}>
        {renderModeSwitcher()}
        <LiveVoiceChannelsView />
      </View>
    );
  }

  if (!guiderId) {
    return (
      <View style={styles.container}>
        {renderModeSwitcher()}
        <View style={styles.emptyWrap}>
          <View style={styles.emptyIconWrap}>
            <Ionicons name="radio-outline" size={28} color={COLORS.inkMuted} />
          </View>
          <Text style={styles.emptyTitle}>
            {isGuider ? 'No Admin Contact Available' : 'No Guider Assigned'}
          </Text>
          <Text style={styles.emptySub}>
            {isGuider
              ? 'Ask your JGM Operations Admin to activate an admin contact account.'
              : 'Ask your JGM Admin to assign a reporting Guider to your account. You can still join Operations Voice Room under Live Voice.'}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={90}
    >
      {renderModeSwitcher()}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.guiderAvatar}>
            {activePeer?.avatarUrl ? (
              <Image source={{ uri: activePeer.avatarUrl }} style={styles.guiderAvatarImg} />
            ) : (
              <Text style={styles.guiderAvatarText}>{getInitials(guiderName)}</Text>
            )}
          </View>
          <View>
            <Text style={styles.headerName}>{guiderName}</Text>
            <Text style={styles.headerSub}>Direct Chat & Live Walkie-Talkie</Text>
          </View>
        </View>
        <TouchableOpacity
          style={[styles.radioChip, walkieAutoPlay ? styles.radioChipOn : styles.radioChipOff]}
          onPress={() => setWalkieAutoPlay((v) => !v)}
          activeOpacity={0.75}
        >
          <Ionicons
            name={walkieAutoPlay ? 'volume-high' : 'volume-mute'}
            size={14}
            color={walkieAutoPlay ? COLORS.emerald : COLORS.inkMuted}
          />
          <Text style={walkieAutoPlay ? styles.radioChipTextOn : styles.radioChipTextOff}>
            {walkieAutoPlay ? 'Radio ON' : 'Muted'}
          </Text>
        </TouchableOpacity>
      </View>

      {(isGuider ? guiderPeers : agentPeers).length > 1 && (
        <View style={styles.peerBar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.peerBarContent}
          >
            {(isGuider ? guiderPeers : agentPeers).map((peer) => {
              const active = peer.id === guiderId;
              return (
                <TouchableOpacity
                  key={peer.id}
                  style={[styles.peerChip, active && styles.peerChipActive]}
                  onPress={() => setSelectedPeer(peer)}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.peerChipText, active && styles.peerChipTextActive]}
                  >
                    {peer.role === 'admin' ? `${peer.name} (Admin)` : peer.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      )}

      {activeSpeaker && (
        <View style={styles.talkingBar}>
          <Ionicons name="radio" size={15} color="#ECFDF5" />
          <Text style={styles.talkingText}>
            {activeSpeaker.isBroadcast
              ? `TEAM BROADCAST · ${activeSpeaker.fromName} speaking...`
              : `${activeSpeaker.fromName} is speaking live...`}
          </Text>
        </View>
      )}

      {totalOnlineInVoice > 0 && voiceState.status !== 'connected' && (
        <TouchableOpacity
          style={styles.liveVoiceInviteBar}
          onPress={() => setCommMode('voice')}
          activeOpacity={0.85}
        >
          <View style={styles.liveVoiceInviteDot} />
          <Text style={styles.liveVoiceInviteText} numberOfLines={1}>
            {totalOnlineInVoice} {totalOnlineInVoice === 1 ? 'person' : 'people'} active in Live Voice
          </Text>
          <View style={styles.liveVoiceInviteCta}>
            <Ionicons name="headset" size={12} color={COLORS.chrome} />
            <Text style={styles.liveVoiceInviteCtaText}>Join</Text>
          </View>
        </TouchableOpacity>
      )}

      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(item) => item._id}
        contentContainerStyle={styles.list}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={
          <View style={styles.chatEmpty}>
            <View style={styles.chatEmptyIcon}>
              <Ionicons name="chatbubble-ellipses-outline" size={24} color={COLORS.inkMuted} />
            </View>
            <Text style={styles.chatEmptyTitle}>Start chatting with {guiderName}</Text>
            <Text style={styles.chatEmptySub}>
              Send a message or tap the green mic to send a walkie-talkie voice note.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const isMine = item.senderId === user.id;
          const isVoice = item.type === 'voice' && Boolean(item.audioUrl);
          const isPlaying = playingId === item._id;

          return (
            <View style={[styles.bubbleRow, isMine ? styles.rowRight : styles.rowLeft]}>
              <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleOther]}>
                <Text style={[styles.senderName, isMine ? styles.timeMine : styles.senderNameOther]}>
                  {isMine
                    ? 'You'
                    : item.senderName ||
                      (item.senderId === activePeer?.id ? activePeer?.name : null) ||
                      (item.isBroadcast ? 'Admin' : guiderName)}
                </Text>
                {isVoice ? (
                  <View style={styles.voiceBox}>
                    {item.isBroadcast && (
                      <View style={styles.broadcastBadge}>
                        <Ionicons name="megaphone" size={10} color={COLORS.amberText} />
                        <Text style={styles.broadcastBadgeText}>TEAM BROADCAST</Text>
                      </View>
                    )}
                    <View style={styles.voiceControls}>
                      <TouchableOpacity
                        style={[styles.playBtn, isMine ? styles.playBtnMine : styles.playBtnOther]}
                        onPress={() => handleTogglePlayVoice(item)}
                      >
                        <Ionicons
                          name={isPlaying ? 'stop' : 'play'}
                          size={15}
                          color={isMine ? COLORS.chrome : COLORS.white}
                          style={!isPlaying ? { marginLeft: 2 } : undefined}
                        />
                      </TouchableOpacity>
                      <View style={styles.voiceMeta}>
                        <View style={styles.waveformRow}>
                          {WAVE_HEIGHTS.map((h, i) => {
                            const pct = ((i + 1) / WAVE_HEIGHTS.length) * 100;
                            const filled = isPlaying && playProgress >= pct - 4;
                            return (
                              <View
                                key={i}
                                style={[
                                  styles.waveBar,
                                  { height: h },
                                  isMine
                                    ? filled
                                      ? styles.fillMine
                                      : styles.trackMine
                                    : filled
                                      ? styles.fillOther
                                      : styles.trackOther,
                                ]}
                              />
                            );
                          })}
                        </View>
                        <Text style={[styles.voiceDur, isMine ? styles.timeMine : styles.timeOther]}>
                          Voice · {formatVoiceDuration(item.audioDurationSec)}
                        </Text>
                      </View>
                    </View>
                  </View>
                ) : (
                  <Text style={[styles.msgText, isMine ? styles.textMine : styles.textOther]}>
                    {item.text}
                  </Text>
                )}
                <Text style={[styles.timeText, isMine ? styles.timeMine : styles.timeOther]}>
                  {formatTimeIST(item.createdAt)}
                </Text>
              </View>
            </View>
          );
        }}
      />

      {voiceError ? <Text style={styles.voiceError}>{voiceError}</Text> : null}

      {recording ? (
        <View style={[styles.recordingBar, !keyboardOpen && { marginBottom: bottomDockClearance }]}>
          <View style={styles.recordingInfo}>
            <View style={styles.redDot} />
            <Text style={styles.recordingTimer}>{formatVoiceDuration(elapsedSec)}</Text>
            <Text style={styles.recordingLabel}>Talking live...</Text>
          </View>
          <View style={styles.recordingActions}>
            <TouchableOpacity style={styles.cancelVoiceBtn} onPress={handleCancelVoice}>
              <Ionicons name="trash-outline" size={17} color={COLORS.inkSecondary} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sendVoiceBtn, sendingVoice && { opacity: 0.5 }]}
              disabled={sendingVoice}
              onPress={handleStopAndSendVoice}
            >
              <Ionicons name="stop" size={13} color={COLORS.white} />
              <Text style={styles.sendText}>Send Voice</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <View style={[styles.inputRow, !keyboardOpen && { marginBottom: bottomDockClearance }]}>
          <TouchableOpacity
            style={[styles.micBtn, sendingVoice && { opacity: 0.5 }]}
            disabled={sendingVoice}
            onPress={handleStartVoice}
            activeOpacity={0.8}
          >
            <Ionicons name="mic" size={20} color={COLORS.white} />
          </TouchableOpacity>
          <TextInput
            style={styles.input}
            value={text}
            onChangeText={setText}
            editable={!sendingVoice}
            placeholder={sendingVoice ? 'Uploading voice clip...' : 'Message or tap mic to talk...'}
            placeholderTextColor={COLORS.inkSubtle}
          />
          <TouchableOpacity
            style={[styles.sendBtn, (!text.trim() || sending || sendingVoice) && { opacity: 0.45 }]}
            disabled={!text.trim() || sending || sendingVoice}
            onPress={handleSend}
            activeOpacity={0.8}
          >
            <Ionicons name="send" size={17} color={COLORS.white} />
          </TouchableOpacity>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.canvas },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  guiderAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.chrome,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  guiderAvatarImg: {
    width: '100%',
    height: '100%',
  },
  guiderAvatarText: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: '800',
  },
  headerName: { fontSize: 15, fontWeight: '700', color: COLORS.ink },
  headerSub: { fontSize: 11, color: COLORS.inkMuted, marginTop: 1 },
  radioChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
  },
  radioChipOn: { backgroundColor: COLORS.emeraldSoft, borderColor: '#A7F3D0' },
  radioChipOff: { backgroundColor: COLORS.surfaceMuted, borderColor: COLORS.borderStrong },
  radioChipTextOn: { color: COLORS.emerald, fontSize: 11, fontWeight: '700' },
  radioChipTextOff: { color: COLORS.inkMuted, fontSize: 11, fontWeight: '600' },
  talkingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#065F46',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  talkingText: { color: '#ECFDF5', fontSize: 12, fontWeight: '700' },
  list: { padding: 14, paddingBottom: 20 },
  bubbleRow: { marginBottom: 10, flexDirection: 'row' },
  rowRight: { justifyContent: 'flex-end' },
  rowLeft: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '84%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  bubbleMine: { backgroundColor: COLORS.chrome, borderBottomRightRadius: 5 },
  bubbleOther: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderBottomLeftRadius: 5,
  },
  msgText: { fontSize: 14, lineHeight: 20 },
  senderName: { fontSize: 11, fontWeight: '700', marginBottom: 2 },
  senderNameOther: { color: COLORS.chrome },
  textMine: { color: COLORS.white },
  textOther: { color: COLORS.ink },
  timeText: { fontSize: 10, marginTop: 4 },
  timeMine: { color: COLORS.chromeMuted, textAlign: 'right' },
  timeOther: { color: COLORS.inkSubtle },
  voiceBox: { minWidth: 195 },
  broadcastBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    backgroundColor: COLORS.amberLight,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginBottom: 6,
  },
  broadcastBadgeText: { fontSize: 9, fontWeight: '800', color: COLORS.amberText },
  voiceControls: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  playBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnMine: { backgroundColor: '#F59E0B' },
  playBtnOther: { backgroundColor: COLORS.chrome },
  voiceMeta: { flex: 1 },
  progressTrack: { height: 5, borderRadius: 3, overflow: 'hidden' },
  trackMine: { backgroundColor: 'rgba(255,255,255,0.2)' },
  trackOther: { backgroundColor: COLORS.border },
  progressFill: { height: '100%', borderRadius: 3 },
  fillMine: { backgroundColor: '#F59E0B' },
  fillOther: { backgroundColor: COLORS.chrome },
  voiceDur: { fontSize: 11, marginTop: 4 },
  voiceError: {
    backgroundColor: COLORS.dangerLight,
    color: COLORS.danger,
    fontSize: 12,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  recordingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 10,
    backgroundColor: COLORS.dangerSoft,
    borderTopWidth: 1,
    borderTopColor: '#FECACA',
  },
  recordingInfo: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  redDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: COLORS.danger },
  recordingTimer: { fontSize: 14, fontWeight: '800', color: '#991B1B' },
  recordingLabel: { fontSize: 12, color: '#7F1D1D' },
  recordingActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cancelVoiceBtn: {
    width: 38,
    height: 38,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surface,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendVoiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.danger,
    borderRadius: 11,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: COLORS.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    gap: 8,
  },
  micBtn: {
    width: 42,
    height: 42,
    backgroundColor: COLORS.emerald,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
  },
  input: {
    flex: 1,
    backgroundColor: COLORS.canvas,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 14,
    color: COLORS.ink,
  },
  sendBtn: {
    width: 42,
    height: 42,
    backgroundColor: COLORS.chrome,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendText: { color: COLORS.white, fontWeight: '700', fontSize: 13 },
  emptyWrap: {
    flex: 1,
    backgroundColor: COLORS.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  emptyIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', color: COLORS.ink },
  emptySub: { marginTop: 6, fontSize: 13, color: COLORS.inkMuted, textAlign: 'center' },
  peerBar: {
    flexShrink: 0,
    flexGrow: 0,
    minHeight: 48,
    justifyContent: 'center',
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  peerBarContent: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  peerChip: {
    minHeight: 32,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.canvas,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  peerChipActive: {
    backgroundColor: COLORS.chrome,
    borderColor: COLORS.chrome,
  },
  peerChipText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: COLORS.inkSecondary,
    includeFontPadding: false,
  },
  peerChipTextActive: { color: COLORS.white, fontWeight: '700' },
  modeHeader: {
    backgroundColor: COLORS.canvas,
    paddingHorizontal: 18,
    paddingBottom: 10,
  },
  modeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: COLORS.ink,
    letterSpacing: -0.6,
  },
  liveHeaderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.emeraldSoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  liveHeaderDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: COLORS.emeraldBright,
  },
  liveHeaderText: {
    color: COLORS.emerald,
    fontSize: 11.5,
    fontWeight: '700',
  },
  modeBar: {
    flexDirection: 'row',
  },
  modeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: COLORS.canvas,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  modeTabActive: {
    backgroundColor: COLORS.chrome,
    borderColor: COLORS.chrome,
  },
  modeTabLive: {
    backgroundColor: COLORS.emerald,
    borderColor: COLORS.emerald,
  },
  modeTabText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.inkSecondary,
  },
  modeTabTextActive: {
    color: COLORS.white,
  },
  modeBadge: {
    backgroundColor: '#10B981',
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBadgeText: {
    color: '#090D14',
    fontSize: 10,
    fontWeight: '900',
  },
  waveformRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 22,
  },
  waveBar: {
    width: 3,
    borderRadius: 2,
  },
  liveVoiceInviteBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#0A1612',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(16,185,129,0.35)',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  liveVoiceInviteDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  liveVoiceInviteText: {
    flex: 1,
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '700',
  },
  liveVoiceInviteCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#10B981',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  liveVoiceInviteCtaText: {
    color: COLORS.chrome,
    fontSize: 11,
    fontWeight: '800',
  },
  chatEmpty: {
    marginTop: 72,
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  chatEmptyIcon: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  chatEmptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: COLORS.ink,
  },
  chatEmptySub: {
    marginTop: 5,
    fontSize: 12.5,
    color: COLORS.inkMuted,
    textAlign: 'center',
    lineHeight: 18,
  },
});
