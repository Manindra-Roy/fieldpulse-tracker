import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ClipboardList,
  Crosshair,
  GitBranch,
  MapPin,
  MessageSquare,
  MousePointer2,
  Pentagon,
  Route,
  RefreshCw,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../api/client';
import { connectSocket, disconnectSocket, getSocket } from '../api/socket';
import TopBar from '../components/layout/TopBar';
import ProfileModal from '../components/layout/ProfileModal';
import LiveMap from '../components/map/LiveMap';
import DispatchPinModal from '../components/map/DispatchPinModal';
import SaveGeofenceModal from '../components/map/SaveGeofenceModal';
import ProximityFinderCard from '../components/map/ProximityFinder';
import AgentCards from '../components/panels/AgentCards';
import ChatDrawer from '../components/panels/ChatDrawer';
import GuiderAssignmentsPanel from '../components/panels/GuiderAssignmentsPanel';
import RoutePlaybackPanel from '../components/panels/RoutePlaybackPanel';
import AlertsToast from '../components/panels/AlertsToast';
import VoiceBroadcastBar from '../components/panels/VoiceBroadcastBar';
import LiveVoicePanel from '../components/panels/LiveVoicePanel';
import UserManagement from '../components/admin/UserManagement';
import ReportsExport from '../components/admin/ReportsExport';
import { findNearestAgents } from '../utils/geo';
import { getTodayIST } from '../utils/formatters';
import { WebLiveVoiceClient } from '../utils/liveVoiceClient';
import {
  autoPlayVoiceUrl,
  playWalkieChirp,
  stopAutoPlayingVoice,
} from '../utils/voiceRecorder';

export default function DashboardPage() {
  const { user, logout, updateUser } = useAuth();
  const [activeView, setActiveView] = useState('map'); // map | reports | users
  const [profileOpen, setProfileOpen] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);

  // Core state
  const [agents, setAgents] = useState([]);
  const [pins, setPins] = useState([]);
  const [geofences, setGeofences] = useState([]);
  const [alerts, setAlerts] = useState([]);

  // Map interactive modes: 'inspect' | 'dispatch' | 'proximity' | 'geofence'
  const [mapMode, setMapMode] = useState('inspect');
  const [selectedAgentId, setSelectedAgentId] = useState(null);
  const [selectedGuiderId, setSelectedGuiderId] = useState(null);
  const [showAssignmentLinks, setShowAssignmentLinks] = useState(true);
  const [assignmentsPanelOpen, setAssignmentsPanelOpen] = useState(false);
  const [focusTarget, setFocusTarget] = useState(null);
  const [fitBoundsTarget, setFitBoundsTarget] = useState(null);

  // Proximity finder
  const [proximityTarget, setProximityTarget] = useState(null);

  // Pin dispatch modal
  const [dispatchModal, setDispatchModal] = useState({
    open: false,
    coords: null,
    agentId: null,
  });

  // Geofence modal
  const [drawnGeometry, setDrawnGeometry] = useState(null);

  // Chat drawer & Walkie-Talkie voice
  const [chatPeer, setChatPeer] = useState(null);
  const chatPeerRef = useRef(null);
  const [unreadByAgent, setUnreadByAgent] = useState({});
  const [walkieAutoPlay, setWalkieAutoPlay] = useState(true);
  const walkieAutoPlayRef = useRef(true);
  const [activeSpeaker, setActiveSpeaker] = useState(null);
  const [nowPlayingVoice, setNowPlayingVoice] = useState(null);

  // Live Voice Channels (full-duplex WebRTC team & operations audio)
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [voiceRoomsList, setVoiceRoomsList] = useState([]);
  const voiceRoomsListRef = useRef([]);
  voiceRoomsListRef.current = voiceRoomsList;
  const [liveVoiceState, setLiveVoiceState] = useState({
    status: 'idle',
    roomId: null,
    roomName: '',
    lastRoomId: null,
    selfSocketId: null,
    connectedAt: null,
    muted: false,
    deafened: false,
    pttMode: false,
    pttActive: false,
    speaking: false,
    audioLevel: 0,
    autoplayBlocked: false,
    locallyMutedPeers: [],
    error: '',
    participants: [],
    peerStates: {},
  });
  const liveVoiceClientRef = useRef(null);

  useEffect(() => {
    const client = new WebLiveVoiceClient({
      onStateChange: (snapshot) => setLiveVoiceState(snapshot),
    });
    liveVoiceClientRef.current = client;
    return () => {
      client.destroy();
      liveVoiceClientRef.current = null;
    };
  }, []);

  useEffect(() => {
    chatPeerRef.current = chatPeer;
  }, [chatPeer]);

  useEffect(() => {
    walkieAutoPlayRef.current = walkieAutoPlay;
    if (!walkieAutoPlay) {
      stopAutoPlayingVoice();
      setNowPlayingVoice(null);
    }
  }, [walkieAutoPlay]);

  // Route playback
  const [playbackOpen, setPlaybackOpen] = useState(false);
  const [playbackAgentId, setPlaybackAgentId] = useState('');
  const [playbackDate, setPlaybackDate] = useState(getTodayIST());
  const [playbackData, setPlaybackData] = useState(null);
  const [playbackLoading, setPlaybackLoading] = useState(false);
  const [playbackError, setPlaybackError] = useState('');
  const [playbackIndex, setPlaybackIndex] = useState(0);
  const [mobileRosterOpen, setMobileRosterOpen] = useState(false);
  const [actionError, setActionError] = useState('');
  const lastISTDateRef = useRef(getTodayIST());
  const hasDisconnectedRef = useRef(false);
  const initialLoadInFlightRef = useRef(false);
  const lastInitialLoadTsRef = useRef(0);
  const alertTimersRef = useRef(new Set());

  const loadInitialData = useCallback(async ({ force = false } = {}) => {
    if (initialLoadInFlightRef.current) return;
    const now = Date.now();
    if (!force && now - lastInitialLoadTsRef.current < 4000) return;
    initialLoadInFlightRef.current = true;
    lastInitialLoadTsRef.current = now;
    try {
      const todayIST = getTodayIST();
      const [liveRes, pinsRes, fencesRes, threadsRes] = await Promise.all([
        apiRequest('/api/locations/live'),
        apiRequest(`/api/pins?date=${todayIST}`),
        apiRequest('/api/geofences'),
        apiRequest('/api/messages/threads').catch(() => ({ threads: [] })),
      ]);
      setAgents(liveRes.agents || []);
      setPins(pinsRes.pins || []);
      setGeofences(fencesRes.geofences || []);
      setActionError('');
      if (Array.isArray(threadsRes?.threads)) {
        const unreadMap = {};
        for (const t of threadsRes.threads) {
          if (t?.peerId && t.unreadCount > 0) {
            unreadMap[t.peerId] = t.unreadCount;
          }
        }
        setUnreadByAgent(unreadMap);
      }
    } catch (err) {
      setActionError(err.message || 'Failed to refresh live dashboard data');
    } finally {
      initialLoadInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    loadInitialData({ force: true });
  }, [loadInitialData]);

  // Safety timeout so activeSpeaker indicator never remains stuck if remote peer drops silently
  useEffect(() => {
    if (!activeSpeaker) return undefined;
    const t = setTimeout(() => setActiveSpeaker(null), 125000);
    return () => clearTimeout(t);
  }, [activeSpeaker]);

  // Periodically decay stale agent status (idle > 5m, offline > 15m) & handle midnight IST rollover
  useEffect(() => {
    const timer = setInterval(() => {
      const todayIST = getTodayIST();
      if (todayIST !== lastISTDateRef.current) {
        lastISTDateRef.current = todayIST;
        setPlaybackDate(todayIST);
        loadInitialData({ force: true });
        return;
      }

      const now = Date.now();
      setAgents((prev) => {
        let changed = false;
        const next = prev.map((ag) => {
          if (!ag.punchedIn || !ag.lastSeen) return ag;
          const ageMs = now - new Date(ag.lastSeen).getTime();
          if (!Number.isFinite(ageMs)) return ag;
          let nextStatus = ag.status;
          if (ageMs > 15 * 60 * 1000) nextStatus = 'offline';
          else if (ageMs > 5 * 60 * 1000) nextStatus = 'idle';
          if (nextStatus === ag.status) return ag;
          changed = true;
          return {
            ...ag,
            status: nextStatus,
            speedKmh: nextStatus === 'active' ? ag.speedKmh : 0,
          };
        });
        return changed ? next : prev;
      });
    }, 30000);
    return () => clearInterval(timer);
  }, [loadInitialData]);

  // Socket.io Real-Time Telemetry & Events
  useEffect(() => {
    const socket = connectSocket();
    if (!socket) return undefined;

    const handleConnect = () => {
      setSocketConnected(true);
      // Only re-fetch full REST state on reconnect after a disconnect (avoids duplicate boot burst)
      if (hasDisconnectedRef.current) {
        hasDisconnectedRef.current = false;
        loadInitialData({ force: true });
      }
    };
    const handleDisconnect = () => {
      hasDisconnectedRef.current = true;
      setSocketConnected(false);
    };
    const handleConnectError = (err) => {
      const msg = String(err?.message || '').toLowerCase();
      if (
        msg.includes('invalid or expired') ||
        msg.includes('expired') ||
        msg.includes('inactive') ||
        msg.includes('revoked') ||
        msg.includes('required') ||
        msg.includes('only sign in') ||
        msg.includes('web dashboard')
      ) {
        socket.disconnect();
        logout();
      }
    };

    const mergeAgentUpdate = (updated) => {
      if (!updated?.agentId || updated.role === 'admin') return;
      setAgents((prev) => {
        const idx = prev.findIndex((a) => a.agentId === updated.agentId);
        if (idx === -1) {
          if (!updated.name) return prev;
          return [updated, ...prev];
        }
        const next = [...prev];
        const prevAgent = next[idx];
        const resetPrevShift = updated.punchedIn || (updated.date && updated.date !== prevAgent.date);
        next[idx] = {
          ...prevAgent,
          ...updated,
          ...(resetPrevShift ? { roadSnappedKm: null, punchOutTime: null } : {}),
        };
        return next;
      });
    };

    const handleAvatarUpdated = (payload) => {
      if (!payload?.agentId) return;
      setAgents((prev) =>
        prev.map((a) =>
          a.agentId === payload.agentId ? { ...a, avatarUrl: payload.avatarUrl || '' } : a
        )
      );
    };

    const handleSnapshot = (snapshot) => {
      if (!Array.isArray(snapshot)) return;
      setAgents((prev) => {
        const map = new Map(prev.map((a) => [a.agentId, a]));
        for (const item of snapshot) {
          const existing = map.get(item.agentId) || {};
          map.set(item.agentId, {
            ...existing,
            ...item,
            ...(item.punchedIn ? { roadSnappedKm: null, punchOutTime: null } : {}),
          });
        }
        return Array.from(map.values());
      });
    };

    const handlePresenceChanged = (payload) => {
      if (!payload?.agentId) return;
      setAgents((prev) =>
        prev.map((a) => {
          if (a.agentId !== payload.agentId) return a;
          const isOnline = Boolean(payload.online);
          const nextStatus = a.punchedIn
            ? a.status
            : a.role === 'guider'
              ? isOnline
                ? 'online'
                : a.punchOutTime
                  ? 'punched_out'
                  : 'offline'
              : a.status;
          return {
            ...a,
            online: isOnline,
            status: nextStatus,
            lastSeen: payload.lastSeen || a.lastSeen,
          };
        })
      );
    };

    const handlePunchedOut = (payload) => {
      setAgents((prev) => {
        if (payload?.deactivated || (payload?.reassigned && user.role !== 'admin')) {
          return prev.filter((a) => a.agentId !== payload.agentId);
        }
        return prev.map((a) =>
          a.agentId === payload.agentId
            ? {
                ...a,
                status: payload?.deactivated
                  ? 'offline'
                  : a.role === 'guider' && a.online
                    ? 'online'
                    : 'punched_out',
                punchedIn: false,
                speedKmh: 0,
                breachedGeofenceIds: [],
                roadSnappedKm: payload.roadSnappedKm ?? a.roadSnappedKm,
                liveDistanceMeters: payload.liveDistanceMeters ?? a.liveDistanceMeters,
                liveDistanceKm:
                  payload.liveDistanceMeters !== undefined
                    ? Number(((payload.liveDistanceMeters || 0) / 1000).toFixed(2))
                    : a.liveDistanceKm,
                punchOutTime: payload.punchOutTime ?? a.punchOutTime,
              }
            : a
        );
      });
    };

    const handleAlert = (alertPayload) => {
      const id = `${alertPayload.agentId}-${alertPayload.geofenceId}-${Date.now()}`;
      setAlerts((prev) => [{ ...alertPayload, id }, ...prev].slice(0, 12));
      if (alertPayload.type === 'geofence_recovered') {
        const timerId = setTimeout(() => {
          alertTimersRef.current.delete(timerId);
          setAlerts((prev) => prev.filter((a) => a.id !== id));
        }, 8000);
        alertTimersRef.current.add(timerId);
      }
    };

    const handlePinUpdated = (updatedPin) => {
      if (!updatedPin?._id) return;
      setPins((prev) => {
        const idx = prev.findIndex((p) => p._id === updatedPin._id);
        if (idx === -1) return [updatedPin, ...prev];
        const next = [...prev];
        next[idx] = updatedPin;
        return next;
      });
    };

    const handleGeofenceUpdated = (payload) => {
      if (!payload) return;
      if (payload.action === 'deleted' && payload.geofenceId) {
        setGeofences((prev) => prev.filter((f) => f._id !== payload.geofenceId));
        setAgents((prev) =>
          prev.map((ag) =>
            (ag.breachedGeofenceIds || []).includes(payload.geofenceId)
              ? {
                  ...ag,
                  breachedGeofenceIds: ag.breachedGeofenceIds.filter((id) => id !== payload.geofenceId),
                }
              : ag
          )
        );
      } else if (payload.geofence?._id) {
        setGeofences((prev) => {
          const idx = prev.findIndex((f) => f._id === payload.geofence._id);
          if (idx === -1) return [payload.geofence, ...prev];
          const next = [...prev];
          next[idx] = payload.geofence;
          return next;
        });
      }
    };

    const handleChatMessage = (msg) => {
      if (msg.senderId !== user.id) {
        if (!chatPeerRef.current || chatPeerRef.current.agentId !== msg.senderId) {
          setUnreadByAgent((u) => ({
            ...u,
            [msg.senderId]: (u[msg.senderId] || 0) + 1,
          }));
        }
      }
    };

    const handleVoiceTalking = (payload) => {
      if (!payload?.fromUserId || payload.fromUserId === user.id) return;
      if (payload.isTalking) {
        setActiveSpeaker(payload);
      } else {
        setActiveSpeaker((cur) => (cur?.fromUserId === payload.fromUserId ? null : cur));
      }
    };

    const handleVoiceClip = async (clip) => {
      if (!clip?.audioUrl || clip.senderId === user.id) return;
      setActiveSpeaker((cur) => (cur?.fromUserId === clip.senderId ? null : cur));
      if (!walkieAutoPlayRef.current) return;
      const voiceStatus = liveVoiceClientRef.current?.status;
      if (voiceStatus === 'connected' || voiceStatus === 'connecting') return;

      playWalkieChirp('in');
      setNowPlayingVoice({ ...clip, blocked: false });
      const res = await autoPlayVoiceUrl(clip.audioUrl, () => {
        setNowPlayingVoice((cur) => (cur?._id === clip._id ? null : cur));
      });
      if (res?.blocked) {
        setNowPlayingVoice((cur) =>
          cur?._id === clip._id && walkieAutoPlayRef.current ? { ...cur, blocked: true } : cur
        );
      } else if (!res?.ok && !res?.aborted) {
        setNowPlayingVoice((cur) => (cur?._id === clip._id ? null : cur));
      }
    };

    const handleVoicePresence = (payload) => {
      if (Array.isArray(payload?.rooms)) {
        setVoiceRoomsList(payload.rooms);
      }
    };

    const handleVoiceRoomUpdate = ({ roomId, participants }) => {
      if (!roomId || !Array.isArray(participants)) return;
      if (!voiceRoomsListRef.current.some((r) => r.roomId === roomId)) {
        socket.emit('voice_room:list');
        return;
      }
      setVoiceRoomsList((prev) =>
        prev.map((r) => (r.roomId === roomId ? { ...r, participants } : r))
      );
    };

    liveVoiceClientRef.current?.attachSocket(socket);

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('guider:agents_snapshot', handleSnapshot);
    socket.on('guider:agent_moved', mergeAgentUpdate);
    socket.on('guider:avatar_updated', handleAvatarUpdated);
    socket.on('guider:agent_punched_in', mergeAgentUpdate);
    socket.on('guider:agent_punched_out', handlePunchedOut);
    socket.on('guider:presence_changed', handlePresenceChanged);
    socket.on('guider:geofence_breach', handleAlert);
    socket.on('guider:geofence_recovered', handleAlert);
    socket.on('guider:pin_updated', handlePinUpdated);
    socket.on('guider:geofence_updated', handleGeofenceUpdated);
    socket.on('chat:message', handleChatMessage);
    socket.on('voice:talking', handleVoiceTalking);
    socket.on('voice:clip', handleVoiceClip);
    socket.on('voice_room:presence', handleVoicePresence);
    socket.on('voice_room:room_update', handleVoiceRoomUpdate);

    if (socket.connected) {
      setSocketConnected(true);
      socket.emit('voice_room:list');
    }

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('guider:agents_snapshot', handleSnapshot);
      socket.off('guider:agent_moved', mergeAgentUpdate);
      socket.off('guider:avatar_updated', handleAvatarUpdated);
      socket.off('guider:agent_punched_in', mergeAgentUpdate);
      socket.off('guider:agent_punched_out', handlePunchedOut);
      socket.off('guider:presence_changed', handlePresenceChanged);
      socket.off('guider:geofence_breach', handleAlert);
      socket.off('guider:geofence_recovered', handleAlert);
      socket.off('guider:pin_updated', handlePinUpdated);
      socket.off('guider:geofence_updated', handleGeofenceUpdated);
      socket.off('chat:message', handleChatMessage);
      socket.off('voice:talking', handleVoiceTalking);
      socket.off('voice:clip', handleVoiceClip);
      socket.off('voice_room:presence', handleVoicePresence);
      socket.off('voice_room:room_update', handleVoiceRoomUpdate);
      for (const t of alertTimersRef.current) {
        clearTimeout(t);
      }
      alertTimersRef.current.clear();
      liveVoiceClientRef.current?.leaveRoom(true);
      liveVoiceClientRef.current?.detachSocket();
      disconnectSocket({ defer: true });
    };
  }, [user.id, user.role, logout, loadInitialData]);

  // Load route playback whenever playbackAgentId or playbackDate changes
  useEffect(() => {
    if (!playbackOpen || !playbackAgentId) {
      setPlaybackData(null);
      setPlaybackError('');
      return undefined;
    }
    let cancelled = false;
    setPlaybackLoading(true);
    setPlaybackError('');
    apiRequest(`/api/locations/playback/${playbackAgentId}?date=${playbackDate}`)
      .then((data) => {
        if (!cancelled) {
          setPlaybackData(data);
          setPlaybackIndex(0);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPlaybackError(err.message || 'Failed to load route playback');
          setPlaybackData(null);
        }
      })
      .finally(() => {
        if (!cancelled) setPlaybackLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [playbackOpen, playbackAgentId, playbackDate]);

  // Clear ghost guider filter or playback target if that member is deactivated or removed
  useEffect(() => {
    if (selectedGuiderId && agents.length > 0 && !agents.some((a) => a.agentId === selectedGuiderId)) {
      setSelectedGuiderId(null);
    }
    if (playbackAgentId && agents.length > 0 && !agents.some((a) => a.agentId === playbackAgentId)) {
      setPlaybackAgentId('');
    }
  }, [selectedGuiderId, playbackAgentId, agents]);

  const isAdmin = user.role === 'admin';

  const guiderNameById = useMemo(() => {
    const map = new Map();
    for (const a of agents) {
      if (a.role === 'guider') {
        map.set(a.agentId, a.name);
      }
    }
    return map;
  }, [agents]);

  const selectedGuiderObj = useMemo(
    () => (selectedGuiderId ? agents.find((a) => a.agentId === selectedGuiderId) || null : null),
    [agents, selectedGuiderId]
  );

  const visibleAgents = useMemo(() => {
    if (!isAdmin || !selectedGuiderId) return agents;
    return agents.filter(
      (ag) => ag.agentId === selectedGuiderId || ag.guiderId === selectedGuiderId
    );
  }, [isAdmin, selectedGuiderId, agents]);

  const visiblePins = useMemo(() => {
    if (!isAdmin || !selectedGuiderId) return pins;
    const teamIds = new Set(visibleAgents.map((a) => a.agentId));
    return pins.filter((p) => {
      const pGuiderId = typeof p.guiderId === 'object' ? p.guiderId?._id : p.guiderId;
      const pAgentId = typeof p.agentId === 'object' ? p.agentId?._id : p.agentId;
      return String(pGuiderId) === selectedGuiderId || (pAgentId && teamIds.has(String(pAgentId)));
    });
  }, [isAdmin, selectedGuiderId, pins, visibleAgents]);

  const visibleGeofences = useMemo(() => {
    if (!isAdmin || !selectedGuiderId) return geofences;
    const teamIds = new Set(visibleAgents.map((a) => a.agentId));
    return geofences.filter((f) => {
      const fGuiderId = typeof f.guiderId === 'object' ? f.guiderId?._id : f.guiderId;
      if (String(fGuiderId) === selectedGuiderId) return true;
      const assigned = (f.assignedAgentIds || [])
        .filter(Boolean)
        .map((a) => (typeof a === 'object' ? String(a._id || a.id || '') : String(a)))
        .filter(Boolean);
      if (assigned.some((id) => teamIds.has(id))) return true;
      // Include org-wide Admin geofences (no specific agent assigned and not owned by another guider)
      return assigned.length === 0 && !guiderNameById.has(String(fGuiderId));
    });
  }, [isAdmin, selectedGuiderId, geofences, visibleAgents, guiderNameById]);

  const nearestAgents = useMemo(() => {
    if (!proximityTarget) return [];
    return findNearestAgents(visibleAgents, proximityTarget.lat, proximityTarget.lng, 3);
  }, [visibleAgents, proximityTarget]);

  const activeOnShiftCount = useMemo(
    () => agents.filter((a) => a.punchedIn).length,
    [agents]
  );

  function handleInspectGuiderTeam(guiderId) {
    setSelectedGuiderId(guiderId || null);
    if (!guiderId) return;

    const team = agents.filter((ag) => ag.agentId === guiderId || ag.guiderId === guiderId);
    const teamIds = new Set(team.map((a) => a.agentId));
    const teamPins = pins.filter((p) => {
      const pGuiderId = typeof p.guiderId === 'object' ? p.guiderId?._id : p.guiderId;
      const pAgentId = typeof p.agentId === 'object' ? p.agentId?._id : p.agentId;
      return String(pGuiderId) === guiderId || (pAgentId && teamIds.has(String(pAgentId)));
    });

    const pts = [];
    for (const a of team) {
      if (Number.isFinite(a.lat) && Number.isFinite(a.lng)) pts.push([a.lat, a.lng]);
    }
    for (const p of teamPins) {
      if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) pts.push([p.lat, p.lng]);
    }
    if (pts.length > 0) {
      setFocusTarget(null);
      setFitBoundsTarget({ points: pts, ts: Date.now() });
    }
  }

  function handleOpenAdminChat() {
    if (!user.adminContact) return;
    handleOpenChat({
      agentId: user.adminContact.id,
      name: user.adminContact.name,
      phone: user.adminContact.phone || '',
      avatarUrl: user.adminContact.avatarUrl || '',
      role: 'admin',
    });
  }

  function handleOpenGuiderChatFromMap(guiderRef) {
    const gId = typeof guiderRef === 'object' ? guiderRef._id || guiderRef.id : guiderRef;
    if (!gId) return;
    const found = agents.find((a) => a.agentId === String(gId));
    if (found) {
      handleOpenChat(found);
    } else if (typeof guiderRef === 'object') {
      handleOpenChat({
        agentId: String(gId),
        name: guiderRef.name || 'Team Guider',
        phone: guiderRef.phone || '',
        avatarUrl: guiderRef.avatarUrl || '',
        role: 'guider',
      });
    }
  }

  function handleSelectAgent(agent) {
    setSelectedAgentId(agent.agentId);
    if (Number.isFinite(agent.lat) && Number.isFinite(agent.lng)) {
      setFitBoundsTarget(null);
      setFocusTarget({ lat: agent.lat, lng: agent.lng, zoom: 16, ts: Date.now() });
    }
  }

  function handleMapClick(coords) {
    if (playbackOpen) return;
    if (mapMode === 'proximity') {
      setAssignmentsPanelOpen(false);
      setProximityTarget(coords);
    } else if (mapMode === 'dispatch') {
      setDispatchModal({ open: true, coords, agentId: null });
    }
  }

  async function handleDispatchSubmit(payload) {
    const res = await apiRequest('/api/pins', {
      method: 'POST',
      body: payload,
    });
    if (res.pin) {
      setPins((prev) => [res.pin, ...prev.filter((p) => p._id !== res.pin._id)]);
    }
    setMapMode('inspect');
    setProximityTarget(null);
  }

  async function handleCancelPin(pinId) {
    try {
      const res = await apiRequest(`/api/pins/${pinId}/cancel`, { method: 'PATCH' });
      if (res.pin) {
        setPins((prev) => prev.map((p) => (p._id === pinId ? res.pin : p)));
      }
      setActionError('');
    } catch (err) {
      setActionError(err.message || 'Could not cancel pin');
    }
  }

  const handlePolygonDrawn = useCallback((geometry) => {
    setDrawnGeometry(geometry);
  }, []);

  async function handleSaveGeofence(payload) {
    const res = await apiRequest('/api/geofences', {
      method: 'POST',
      body: payload,
    });
    if (res.geofence) {
      setGeofences((prev) => [res.geofence, ...prev.filter((f) => f._id !== res.geofence._id)]);
    }
    setMapMode('inspect');
  }

  async function handleDeleteGeofence(id) {
    try {
      await apiRequest(`/api/geofences/${id}`, { method: 'DELETE' });
      setGeofences((prev) => prev.filter((f) => f._id !== id));
      setAgents((prev) =>
        prev.map((ag) =>
          (ag.breachedGeofenceIds || []).includes(id)
            ? { ...ag, breachedGeofenceIds: ag.breachedGeofenceIds.filter((fId) => fId !== id) }
            : ag
        )
      );
      setActionError('');
    } catch (err) {
      setActionError(err.message || 'Could not delete territory');
    }
  }

  function handleOpenChat(agent) {
    setChatPeer(agent);
    setMobileRosterOpen(false);
    setUnreadByAgent((prev) => ({ ...prev, [agent.agentId]: 0 }));
  }

  const handleSetPttActive = useCallback((active) => {
    liveVoiceClientRef.current?.setPttActive(active);
  }, []);

  function handleOpenPlayback(agent) {
    setPlaybackAgentId(agent.agentId);
    setPlaybackOpen(true);
    setMapMode('inspect');
    setActiveView('map');
    setProximityTarget(null);
    setMobileRosterOpen(false);
  }

  return (
    <div className="flex h-dvh-screen flex-col overflow-hidden bg-[#F6F8F6] text-slate-900">
      <TopBar
        user={user}
        activeView={activeView}
        socketConnected={socketConnected}
        activeCount={activeOnShiftCount}
        adminUnreadCount={user.adminContact ? unreadByAgent[user.adminContact.id] || 0 : 0}
        adminIsTalking={Boolean(
          user.adminContact && activeSpeaker?.fromUserId === user.adminContact.id
        )}
        voiceConnected={liveVoiceState.status === 'connected'}
        voiceOnlineCount={voiceRoomsList.reduce(
          (sum, r) => sum + (Array.isArray(r.participants) ? r.participants.length : 0),
          0
        )}
        onOpenLiveVoice={() => {
          setLiveVoiceOpen(true);
          getSocket()?.emit('voice_room:list');
        }}
        onOpenAdminChat={handleOpenAdminChat}
        onToggleMobileRoster={() => setMobileRosterOpen((v) => !v)}
        onChangeView={(next) => {
          if (next !== 'map') {
            setFocusTarget(null);
            setFitBoundsTarget(null);
          }
          setActiveView(next);
          setMobileRosterOpen(false);
        }}
        onOpenProfile={() => setProfileOpen(true)}
        onLogout={logout}
      />

      {actionError && (
        <div className="flex items-center justify-between border-b border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-700">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="rounded-lg p-0.5 text-red-500 transition hover:bg-red-100 hover:text-red-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="relative flex flex-1 flex-col overflow-hidden">
        <AlertsToast
          alerts={alerts}
          chatOpen={Boolean(chatPeer)}
          onDismiss={(id) => setAlerts((prev) => prev.filter((a) => a.id !== id))}
          onDismissAll={() => setAlerts([])}
          onLocate={(target) => {
            setActiveView('map');
            setFocusTarget({ ...target, ts: Date.now() });
          }}
        />

        {activeView === 'users' && user.role === 'admin' ? (
          <div className="flex-1 overflow-hidden">
            <UserManagement onUsersChanged={() => loadInitialData({ force: true })} />
          </div>
        ) : activeView === 'reports' ? (
          <div className="flex-1 overflow-hidden">
            <ReportsExport />
          </div>
        ) : (
          <div className="relative flex flex-1 overflow-hidden">
            {/* Mobile Slide-Over Backdrop */}
            {mobileRosterOpen && (
              <div
                className="absolute inset-0 z-[970] bg-slate-900/35 backdrop-blur-[2px] md:hidden"
                onClick={() => setMobileRosterOpen(false)}
              />
            )}

            {/* Left Sidebar: Live Agent & Guider Cards (slide-over drawer on < md) */}
            <aside
              className={`${
                mobileRosterOpen ? 'absolute inset-y-0 left-0 z-[980] flex shadow-2xl' : 'hidden'
              } w-80 max-w-[88vw] shrink-0 md:static md:flex md:shadow-none`}
            >
              <AgentCards
                agents={agents}
                pins={pins}
                geofences={geofences}
                guiderNameById={guiderNameById}
                isAdmin={isAdmin}
                selectedAgentId={selectedAgentId}
                selectedGuiderId={selectedGuiderId}
                unreadByAgent={unreadByAgent}
                onSelectAgent={(ag) => {
                  handleSelectAgent(ag);
                  setMobileRosterOpen(false);
                }}
                onInspectGuiderTeam={(gId) => {
                  handleInspectGuiderTeam(gId);
                  setMobileRosterOpen(false);
                }}
                onOpenChat={handleOpenChat}
                onOpenPlayback={handleOpenPlayback}
                onCloseMobile={() => setMobileRosterOpen(false)}
              />
            </aside>

            {/* Main Map Workspace */}
            <main className="relative flex-1 overflow-hidden">
              {/* Floating Map Action Toolbar */}
              <div
                className={`no-scrollbar absolute top-3 z-[900] flex items-center gap-0.5 overflow-x-auto rounded-2xl border border-slate-200/90 bg-white/95 p-1 shadow-lg shadow-slate-900/10 backdrop-blur-md sm:left-1/2 sm:right-auto sm:max-w-[calc(100%-6.5rem)] sm:-translate-x-1/2 sm:gap-1 sm:p-1.5 ${
                  mapMode === 'geofence' ? 'left-14 right-14' : 'left-14 right-3'
                }`}
              >
                {[
                  { key: 'inspect', label: 'Inspect', icon: MousePointer2 },
                  { key: 'dispatch', label: 'Dispatch Pin', icon: MapPin },
                  { key: 'proximity', label: '3 Nearest', icon: Crosshair },
                  { key: 'geofence', label: 'Territory', icon: Pentagon },
                ].map((tool) => {
                  const Icon = tool.icon;
                  const active = mapMode === tool.key;
                  return (
                    <button
                      key={tool.key}
                      type="button"
                      title={tool.label}
                      aria-label={tool.label}
                      onClick={() => {
                        setMapMode(tool.key);
                        if (tool.key !== 'proximity') setProximityTarget(null);
                      }}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2 py-2 text-xs font-semibold transition sm:px-2.5 sm:py-1.5 lg:px-3 ${
                        active
                          ? 'bg-[#16A34A] text-white shadow-sm shadow-emerald-600/20'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span className="hidden lg:inline">{tool.label}</span>
                    </button>
                  );
                })}

                <div className="mx-0.5 h-5 w-px shrink-0 bg-slate-200" />

                <button
                  type="button"
                  title="Route Playback"
                  aria-label="Route Playback"
                  onClick={() => {
                    setPlaybackOpen((o) => {
                      const nextOpen = !o;
                      if (nextOpen) setMapMode('inspect');
                      return nextOpen;
                    });
                    if (!playbackAgentId) {
                      const fallbackId =
                        selectedAgentId ||
                        visibleAgents.find((a) => !a.role || a.role === 'agent')?.agentId ||
                        visibleAgents[0]?.agentId ||
                        agents[0]?.agentId;
                      if (fallbackId) setPlaybackAgentId(fallbackId);
                    }
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2 py-2 text-xs font-semibold transition sm:px-2.5 sm:py-1.5 lg:px-3 ${
                    playbackOpen
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Route className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Playback</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowAssignmentLinks((v) => !v)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-semibold transition sm:px-2.5 sm:py-1.5 lg:px-3 ${
                    showAssignmentLinks
                      ? 'border-blue-200 bg-blue-50 text-blue-700'
                      : 'border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                  title="Toggle visual lines connecting active dispatched pins to assigned agents"
                  aria-label="Toggle Assignment Links"
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  <span className="hidden xl:inline">Links</span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setAssignmentsPanelOpen((o) => {
                        if (!o) setProximityTarget(null);
                        return !o;
                      });
                    }}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-semibold transition sm:px-2.5 sm:py-1.5 lg:px-3 ${
                      assignmentsPanelOpen || selectedGuiderId
                        ? 'border-orange-200 bg-orange-50 text-[#C2571A]'
                        : 'border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                    title="Inspect how Guiders are assigning pins & communicate with Guiders"
                    aria-label="Guider Assignments"
                  >
                    <ClipboardList className="h-3.5 w-3.5" />
                    <span className="hidden lg:inline">Guiders</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => loadInitialData({ force: true })}
                  title="Refresh Live Snapshot"
                  aria-label="Refresh Live Snapshot"
                  className="shrink-0 rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 sm:p-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Stacked Map Status Banners (never overlap on multi-line mobile wrap) */}
              {((isAdmin && selectedGuiderObj) || mapMode !== 'inspect') && (
                <div className="pointer-events-none absolute inset-x-3 top-16 z-[910] flex flex-col items-center gap-1.5">
                  {isAdmin && selectedGuiderObj && (
                    <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl border border-orange-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-700 shadow-lg shadow-slate-900/10 backdrop-blur sm:rounded-full sm:px-3.5 sm:text-xs">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[#C2571A]" />
                      <span className="max-w-[140px] truncate font-bold text-slate-900 sm:max-w-none">
                        {selectedGuiderObj.name}
                      </span>
                      <span className="text-slate-500">
                        · {visibleAgents.filter((a) => a.role !== 'guider').length} agents ·{' '}
                        {visiblePins.filter((p) => p.status === 'assigned' || p.status === 'arrived').length}{' '}
                        pins
                      </span>
                      <button
                        type="button"
                        onClick={() => handleOpenChat(selectedGuiderObj)}
                        className="inline-flex items-center gap-1 rounded-full bg-[#16A34A] px-2.5 py-0.5 text-[11px] font-semibold text-white transition hover:bg-[#15803D]"
                      >
                        <MessageSquare className="h-3 w-3" />
                        Chat
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedGuiderId(null)}
                        className="rounded-full p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                        title="Show all teams"
                        aria-label="Show all teams"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {mapMode !== 'inspect' && (
                    <div className="max-w-full rounded-2xl border border-emerald-200 bg-white/95 px-3.5 py-1.5 text-center text-[11px] font-semibold text-emerald-800 shadow-md shadow-slate-900/10 backdrop-blur sm:rounded-full sm:px-4 sm:text-xs">
                      {mapMode === 'dispatch' && 'Tap anywhere on the map to dispatch a field pin'}
                      {mapMode === 'proximity' &&
                        'Tap any location on the map to find the 3 nearest agents'}
                      {mapMode === 'geofence' &&
                        'Use the polygon/rectangle tool at top-right to draw a territory geofence'}
                    </div>
                  )}
                </div>
              )}

              <LiveMap
                agents={visibleAgents}
                pins={visiblePins}
                geofences={visibleGeofences}
                guiderNameById={guiderNameById}
                isAdmin={isAdmin}
                currentUserId={user.id}
                showAssignmentLinks={showAssignmentLinks}
                mapMode={mapMode}
                focusTarget={focusTarget}
                fitBoundsTarget={fitBoundsTarget}
                proximityTarget={proximityTarget}
                nearestAgents={nearestAgents}
                playbackData={playbackOpen ? playbackData : null}
                playbackIndex={playbackIndex}
                onMapClick={handleMapClick}
                onPolygonDrawn={handlePolygonDrawn}
                onDeleteGeofence={handleDeleteGeofence}
                onOpenChat={handleOpenChat}
                onOpenGuiderChat={handleOpenGuiderChatFromMap}
                onOpenPlayback={handleOpenPlayback}
                onCancelPin={handleCancelPin}
              />

              {/* Admin Guider Assignment & Comms Inspector Drawer */}
              {isAdmin && !playbackOpen && (
                <GuiderAssignmentsPanel
                  isOpen={assignmentsPanelOpen}
                  agents={agents}
                  pins={pins}
                  geofences={geofences}
                  selectedGuiderId={selectedGuiderId}
                  unreadByAgent={unreadByAgent}
                  onSelectGuider={(gId) => {
                    handleInspectGuiderTeam(gId);
                    if (window.innerWidth < 640) setAssignmentsPanelOpen(false);
                  }}
                  onOpenChat={(g) => {
                    handleOpenChat(g);
                    if (window.innerWidth < 640) setAssignmentsPanelOpen(false);
                  }}
                  onFocusPin={(pin) => {
                    if (Number.isFinite(pin.lat) && Number.isFinite(pin.lng)) {
                      setFocusTarget({ lat: pin.lat, lng: pin.lng, zoom: 16, ts: Date.now() });
                      if (window.innerWidth < 640) setAssignmentsPanelOpen(false);
                    }
                  }}
                  onClose={() => setAssignmentsPanelOpen(false)}
                />
              )}

              {/* Proximity Finder Results Card */}
              {!playbackOpen && (
                <ProximityFinderCard
                  targetPoint={proximityTarget}
                  nearestAgents={nearestAgents}
                  voiceHudVisible={
                    !liveVoiceOpen &&
                    (liveVoiceState.status === 'connected' ||
                      liveVoiceState.status === 'connecting')
                  }
                  onClear={() => setProximityTarget(null)}
                  onDispatchToAgent={(agentId, coords) =>
                    setDispatchModal({ open: true, coords, agentId })
                  }
                />
              )}

              {/* Route Playback Bottom Control Panel */}
              {playbackOpen && (
                <RoutePlaybackPanel
                  agents={agents}
                  selectedAgentId={playbackAgentId}
                  date={playbackDate}
                  playbackData={playbackData}
                  loading={playbackLoading}
                  error={playbackError}
                  currentIndex={playbackIndex}
                  onChangeAgent={setPlaybackAgentId}
                  onChangeDate={setPlaybackDate}
                  onChangeIndex={setPlaybackIndex}
                  onClose={() => {
                    setPlaybackOpen(false);
                    setPlaybackData(null);
                    setPlaybackError('');
                  }}
                />
              )}
            </main>
          </div>
        )}
      </div>

      {/* Global Walkie-Talkie Team Broadcast & Live Incoming Voice Dock (visible across tabs when active) */}
      {(activeView === 'map' && !playbackOpen) || activeSpeaker || nowPlayingVoice ? (
        <VoiceBroadcastBar
          userRole={user.role}
          agentCount={agents.length}
          hasSidebar={activeView === 'map'}
          hideBroadcastDock={playbackOpen || activeView !== 'map'}
          topPosition={playbackOpen}
          walkieAutoPlay={walkieAutoPlay}
          onToggleAutoPlay={() => setWalkieAutoPlay((v) => !v)}
          activeSpeaker={activeSpeaker}
          nowPlayingVoice={nowPlayingVoice}
          onClearNowPlaying={(clipId) =>
            setNowPlayingVoice((cur) => (!clipId || cur?._id === clipId ? null : cur))
          }
          onManualPlayStarted={() =>
            setNowPlayingVoice((cur) => (cur ? { ...cur, blocked: false } : null))
          }
          onOpenSenderChat={(senderId) => {
            const found = agents.find((a) => a.agentId === senderId);
            if (found) {
              handleOpenChat(found);
            } else if (user.adminContact && user.adminContact.id === senderId) {
              handleOpenAdminChat();
            } else if (senderId) {
              handleOpenChat({
                agentId: senderId,
                name: nowPlayingVoice?.senderName || 'Operations',
                role: nowPlayingVoice?.senderRole || 'admin',
              });
            }
          }}
        />
      ) : null}

      {/* Modals & Drawers */}
      <DispatchPinModal
        isOpen={dispatchModal.open}
        coords={dispatchModal.coords}
        agents={visibleAgents}
        preselectedAgentId={dispatchModal.agentId}
        onClose={() => setDispatchModal({ open: false, coords: null, agentId: null })}
        onSubmit={handleDispatchSubmit}
      />

      <SaveGeofenceModal
        geometry={drawnGeometry}
        agents={visibleAgents}
        isAdmin={isAdmin}
        onClose={() => setDrawnGeometry(null)}
        onSave={handleSaveGeofence}
      />

      <ChatDrawer
        isOpen={Boolean(chatPeer)}
        peerAgent={chatPeer}
        currentUser={user}
        socketConnected={socketConnected}
        peerIsTalking={Boolean(chatPeer && activeSpeaker?.fromUserId === chatPeer.agentId)}
        walkieAutoPlay={walkieAutoPlay}
        onToggleAutoPlay={() => setWalkieAutoPlay((v) => !v)}
        onClose={() => setChatPeer(null)}
      />

      <LiveVoicePanel
        isOpen={liveVoiceOpen}
        onClose={() => setLiveVoiceOpen(false)}
        onOpen={() => setLiveVoiceOpen(true)}
        rooms={voiceRoomsList}
        voiceState={liveVoiceState}
        currentUserId={user.id}
        socketConnected={socketConnected}
        onRefreshRooms={() => getSocket()?.emit('voice_room:list')}
        onJoinRoom={(roomId) => {
          stopAutoPlayingVoice();
          setNowPlayingVoice(null);
          liveVoiceClientRef.current?.joinRoom(getSocket(), roomId);
        }}
        onLeaveRoom={() => liveVoiceClientRef.current?.leaveRoom()}
        onToggleMute={() => liveVoiceClientRef.current?.toggleMute()}
        onToggleDeafen={() => liveVoiceClientRef.current?.toggleDeafen()}
        onTogglePttMode={(enabled) => liveVoiceClientRef.current?.setPttMode(enabled)}
        onSetPttActive={handleSetPttActive}
        onTogglePeerLocalMute={(sid) => liveVoiceClientRef.current?.togglePeerLocalMute(sid)}
        onResumeAudio={() => liveVoiceClientRef.current?.resumeAllAudio()}
        onClearError={() => liveVoiceClientRef.current?.clearError()}
      />

      <ProfileModal
        isOpen={profileOpen}
        user={user}
        onClose={() => setProfileOpen(false)}
        onProfileUpdated={updateUser}
      />
    </div>
  );
}
