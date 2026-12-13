const turf = require('@turf/turf');
const booleanPointInPolygon = turf.booleanPointInPolygon;
const turfPoint = turf.point;
const DailySummary = require('../models/DailySummary');
const LocationLog = require('../models/LocationLog');
const Geofence = require('../models/Geofence');
const User = require('../models/User');
const { getISTDateString, getYesterdayISTDateString } = require('../utils/istDate');
const { haversineMeters, isValidLatLng } = require('../utils/geo');

function parsePositiveNumber(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const MAX_ACCURACY_METERS = 35;
const MAX_GEOFENCE_ACCURACY_METERS = 60;
const MAX_MARKER_JUMP_ACCURACY_METERS = 150;
const MIN_DISPLACEMENT_METERS = 15;
const MAX_SPEED_KMH = 120;
const MAX_POINT_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_BUFFER_SIZE = Math.floor(parsePositiveNumber(process.env.MAX_LOCATION_BUFFER_SIZE, 15000));
const MIN_PERSIST_DISPLACEMENT_METERS = parsePositiveNumber(process.env.MIN_PERSIST_DISPLACEMENT_METERS, 25);
const STATIONARY_PERSIST_INTERVAL_MS = parsePositiveNumber(process.env.STATIONARY_PERSIST_INTERVAL_MS, 300 * 1000); // 5 min heartbeat in DB when stationary
const SUMMARY_HEARTBEAT_INTERVAL_MS = parsePositiveNumber(process.env.SUMMARY_HEARTBEAT_INTERVAL_MS, 5 * 60 * 1000);
const IDLE_THRESHOLD_MS = 5 * 60 * 1000;
const OFFLINE_THRESHOLD_MS = 15 * 60 * 1000;

function hasRoomListeners(io, roomName) {
  const rooms = io?.sockets?.adapter?.rooms;
  if (!rooms) return true; // Keep mock Socket.io objects working in unit tests
  const room = rooms.get(roomName);
  return Boolean(room && room.size > 0);
}

class TelemetryEngine {
  constructor() {
    this.activeAgents = new Map();
    this.hydratingAgents = new Map();
    this.punchingOutAgents = new Set();
    this.punchOutEpoch = new Map();
    this.recentPunchOuts = new Map();
    this.agentFlushPromises = new Map();
    this.locationBuffer = [];
    this.dirtySummaries = new Map();
    this.geofenceCache = [];
    this.flushTimer = null;
    this.isFlushing = false;
    this.flushPromise = null;
  }

  _isRecentlyPunchedOut(agentId) {
    const ts = this.recentPunchOuts.get(agentId);
    if (!ts) return false;
    if (Date.now() - ts > 60000) {
      this.recentPunchOuts.delete(agentId);
      return false;
    }
    return true;
  }

  _getApplicableFences(agentId, guiderId) {
    return this.geofenceCache.filter((fence) => {
      if (fence.assignedAgentIds.length > 0) {
        return fence.assignedAgentIds.includes(agentId);
      }
      if (fence.scope === 'org') {
        return true;
      }
      if (fence.scope === 'team') {
        return Boolean(guiderId && fence.guiderId === guiderId);
      }
      if (fence.ownerRole === 'admin') {
        return true;
      }
      return Boolean(guiderId && fence.guiderId === guiderId);
    });
  }

  /**
   * Loads active geofences into memory for fast Turf.js point-in-polygon evaluation.
   */
  async reloadGeofences() {
    try {
      const fences = await Geofence.find({ isActive: true })
        .populate('guiderId', 'role isActive')
        .lean();
      this.geofenceCache = fences
        .filter((f) => !f.guiderId || f.guiderId.isActive !== false)
        .map((f) => {
          const ownerRole = f.guiderId?.role || 'guider';
          const assignedAgentIds = (f.assignedAgentIds || []).map((id) => id.toString());
          const scope =
            f.scope || (assignedAgentIds.length > 0 ? 'targeted' : ownerRole === 'admin' ? 'org' : 'team');
          return {
            id: f._id.toString(),
            name: f.name,
            guiderId: f.guiderId?._id
              ? f.guiderId._id.toString()
              : f.guiderId
                ? f.guiderId.toString()
                : null,
            ownerRole,
            scope,
            assignedAgentIds,
            color: f.color,
            geometry: f.geometry,
          };
        });
      console.log(`[Telemetry] Loaded ${this.geofenceCache.length} active geofences`);

      // Prune deleted or unassigned geofence IDs from every live agent's breach set
      for (const state of this.activeAgents.values()) {
        if (state.breachedGeofences && state.breachedGeofences.size > 0) {
          const applicableIds = new Set(
            this._getApplicableFences(state.agentId, state.guiderId).map((f) => f.id)
          );
          for (const id of Array.from(state.breachedGeofences)) {
            if (!applicableIds.has(id)) {
              state.breachedGeofences.delete(id);
            }
          }
        }
      }
    } catch (err) {
      console.error('[Telemetry] Failed to reload geofences:', err.message);
    }
  }

  /**
   * Syncs user deactivation or guider reassignment into activeAgents RAM immediately.
   */
  syncUserUpdate(user) {
    if (!user) return;
    const id = (user._id || user.id).toString();
    const existing = this.activeAgents.get(id);
    if (!user.isActive || !['agent', 'guider'].includes(user.role)) {
      this.activeAgents.delete(id);
      if (existing?.date) {
        this.dirtySummaries.delete(`${id}_${existing.date}`);
      }
      return;
    }
    const state = existing;
    if (state) {
      state.name = user.name || state.name;
      state.role = user.role || state.role || 'agent';
      state.phone = user.phone ?? state.phone;
      state.employeeCode = user.employeeCode ?? state.employeeCode;
      if (user.avatarUrl !== undefined) {
        state.avatarUrl = user.avatarUrl || '';
      }
      const nextGuiderId = user.guiderId?._id
        ? user.guiderId._id.toString()
        : user.guiderId
          ? user.guiderId.toString()
          : null;
      if (state.guiderId !== nextGuiderId) {
        state.guiderId = nextGuiderId;
        if (state.breachedGeofences && state.breachedGeofences.size > 0) {
          const applicableIds = new Set(
            this._getApplicableFences(state.agentId, state.guiderId).map((f) => f.id)
          );
          for (const fId of Array.from(state.breachedGeofences)) {
            if (!applicableIds.has(fId)) {
              state.breachedGeofences.delete(fId);
            }
          }
        }
      }
    }
  }

  /**
   * Hydrates activeAgents RAM from today's active DailySummary records on server boot.
   * Per AGENTS.md Rule 3.
   */
  async hydrateFromDB() {
    const todayIST = getISTDateString();
    const yesterdayIST = getYesterdayISTDateString();
    try {
      const summaries = await DailySummary.find({
        date: { $in: [todayIST, yesterdayIST] },
        'punchIn.time': { $ne: null },
        'punchOut.time': null,
      })
        .populate('agentId', 'name email phone employeeCode avatarUrl guiderId role isActive')
        .sort({ date: -1 })
        .lean();

      this.activeAgents.clear();

      for (const s of summaries) {
        if (!s.agentId || !s.agentId.isActive) continue;
        const agentId = s.agentId._id.toString();
        if (this.activeAgents.has(agentId)) continue; // Prefer today's shift if both exist
        const lat = s.lastValidPoint?.lat ?? s.punchIn?.lat ?? null;
        const lng = s.lastValidPoint?.lng ?? s.punchIn?.lng ?? null;
        const ts =
          s.lastValidPoint?.timestamp ||
          (s.punchIn?.time ? new Date(s.punchIn.time).getTime() : Date.now());

        this.activeAgents.set(agentId, {
          agentId,
          role: s.agentId.role || 'agent',
          name: s.agentId.name,
          email: s.agentId.email,
          phone: s.agentId.phone || '',
          employeeCode: s.agentId.employeeCode || '',
          avatarUrl: s.agentId.avatarUrl || '',
          guiderId: s.agentId.guiderId
            ? s.agentId.guiderId.toString()
            : s.guiderId
              ? s.guiderId.toString()
              : null,
          date: s.date,
          lat,
          lng,
          accuracy: s.lastValidPoint?.accuracy ?? s.punchIn?.accuracy ?? null,
          speedKmh: s.lastSpeedKmh || 0,
          heading: null,
          battery: s.lastBattery ?? null,
          liveDistanceMeters: s.liveDistanceMeters || 0,
          visitsCompleted: s.visitsCompleted || 0,
          punchInTime: s.punchIn?.time || null,
          lastValidPoint: {
            lat: s.lastValidPoint?.lat ?? null,
            lng: s.lastValidPoint?.lng ?? null,
            timestamp: s.lastValidPoint?.lat !== null && s.lastValidPoint?.lat !== undefined ? ts : 0,
            accuracy: s.lastValidPoint?.accuracy ?? null,
          },
          lastRecordedTimestamp: s.lastRecordedTimestamp || ts,
          lastSeen: ts,
          geofenceBreaches: s.geofenceBreaches || 0,
          breachedGeofences: new Set(),
          consecutiveSpikes: 0,
          lastSpikeCandidate: null,
          punchedIn: true,
        });
      }

      await this.reloadGeofences();
      console.log(`[Telemetry] Hydrated ${this.activeAgents.size} active agents for IST date ${todayIST}`);
    } catch (err) {
      console.error('[Telemetry] Boot hydration error:', err.message);
    }
  }

  startFlushLoop() {
    if (this.flushTimer) return;
    const intervalMs = Number(process.env.LOCATION_FLUSH_INTERVAL_MS) || 30000;
    this.flushTimer = setInterval(() => {
      this.flushBuffers().catch((err) => {
        console.error('[Telemetry] Periodic flush error:', err.message);
      });
    }, intervalMs);
    if (this.flushTimer.unref) {
      this.flushTimer.unref();
    }
    console.log(`[Telemetry] Buffer flush loop running every ${intervalMs}ms`);
  }

  stopFlushLoop() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  /**
   * Registers or refreshes an agent in RAM immediately on Punch-In.
   */
  registerPunchIn(agent, summary) {
    const agentId = agent._id ? agent._id.toString() : agent.id;
    this.punchingOutAgents.delete(agentId);
    this.recentPunchOuts.delete(agentId);
    const guiderId = agent.guiderId ? agent.guiderId.toString() : null;
    const punchTimeMs = summary.punchIn?.time ? new Date(summary.punchIn.time).getTime() : Date.now();
    const hasLastValid =
      summary.lastValidPoint?.lat !== null &&
      summary.lastValidPoint?.lat !== undefined &&
      summary.lastValidPoint?.lng !== null &&
      summary.lastValidPoint?.lng !== undefined;
    const lastTs = summary.lastValidPoint?.timestamp || punchTimeMs;

    const state = {
      agentId,
      role: agent.role || 'agent',
      name: agent.name,
      email: agent.email,
      phone: agent.phone || '',
      employeeCode: agent.employeeCode || '',
      avatarUrl: agent.avatarUrl || '',
      guiderId,
      date: summary.date,
      lat: hasLastValid ? summary.lastValidPoint.lat : summary.punchIn?.lat ?? null,
      lng: hasLastValid ? summary.lastValidPoint.lng : summary.punchIn?.lng ?? null,
      accuracy: hasLastValid
        ? summary.lastValidPoint.accuracy ?? summary.punchIn?.accuracy ?? null
        : summary.punchIn?.accuracy ?? null,
      speedKmh: summary.lastSpeedKmh || 0,
      heading: null,
      battery: summary.lastBattery ?? null,
      liveDistanceMeters: summary.liveDistanceMeters || 0,
      visitsCompleted: summary.visitsCompleted || 0,
      punchInTime: summary.punchIn?.time || new Date(),
      lastValidPoint: {
        lat: summary.lastValidPoint?.lat ?? null,
        lng: summary.lastValidPoint?.lng ?? null,
        timestamp: hasLastValid ? lastTs : 0,
        accuracy: summary.lastValidPoint?.accuracy ?? null,
      },
      lastRecordedTimestamp: summary.lastRecordedTimestamp || lastTs,
      lastSeen: lastTs,
      geofenceBreaches: summary.geofenceBreaches || 0,
      breachedGeofences: new Set(),
      consecutiveSpikes: 0,
      lastSpikeCandidate: null,
      punchedIn: true,
    };

    this.activeAgents.set(agentId, state);
    return this.serializeAgentState(state);
  }

  /**
   * Updates visitsCompleted counter in RAM when a pin visit is completed and returns serialized state.
   */
  incrementVisitsCompleted(agentId, count = 1) {
    const state = this.activeAgents.get(agentId.toString());
    if (state) {
      state.visitsCompleted = (state.visitsCompleted || 0) + count;
      return this.serializeAgentState(state);
    }
    return null;
  }

  /**
   * Marks an agent as punching out so late batches don't re-hydrate or mutate RAM during OSRM.
   */
  beginPunchOut(agentId) {
    const id = agentId.toString();
    this.punchingOutAgents.add(id);
    this.punchOutEpoch.set(id, (this.punchOutEpoch.get(id) || 0) + 1);
    const state = this.activeAgents.get(id);
    if (state) {
      state.punchingOut = true;
    }
    return state || null;
  }

  cancelPunchOut(agentId) {
    const id = agentId.toString();
    this.punchingOutAgents.delete(id);
    this.recentPunchOuts.delete(id);
    const state = this.activeAgents.get(id);
    if (state) {
      state.punchingOut = false;
    }
  }

  /**
   * Marks agent as punched out and removes from activeAgents RAM + dirty summary queue.
   */
  unregisterPunchOut(agentId, dateIST = null) {
    const id = agentId.toString();
    this.punchingOutAgents.delete(id);
    this.punchOutEpoch.set(id, (this.punchOutEpoch.get(id) || 0) + 1);
    this.recentPunchOuts.set(id, Date.now());
    const state = this.activeAgents.get(id);
    this.activeAgents.delete(id);
    if (dateIST) {
      this.dirtySummaries.delete(`${id}_${dateIST}`);
    } else if (state?.date) {
      this.dirtySummaries.delete(`${id}_${state.date}`);
    }
    return state || null;
  }

  /**
   * Ingests a batch of GPS telemetry points from POST /api/locations/batch.
   * Implements AGENTS.md Rule 2 strictly:
   * - Sorts incoming batch by recordedAt ascending
   * - Deduplicates any point with recordedAt <= lastValidPoint.timestamp
   * - Anti-drift Haversine distance (accuracy <= 35m, displacement >= 15m, speed <= 120 km/h)
   * - Updates activeAgents RAM
   * - Evaluates @turf/turf booleanPointInPolygon geofences
   * - Emits guider:agent_moved to guider_${guiderId} (and admins)
   */
  async ingestBatch({ agent, points, io }) {
    const agentId = agent._id.toString();
    const todayIST = getISTDateString();
    const yesterdayIST = getYesterdayISTDateString();

    let state = this.activeAgents.get(agentId);
    if (this.punchingOutAgents.has(agentId) || state?.punchingOut) {
      return {
        accepted: 0,
        deduplicated: points.length,
        distanceAddedMeters: 0,
        liveDistanceMeters: Math.round(state?.liveDistanceMeters || 0),
        breachAlerts: [],
        ignoredPostPunchOut: true,
      };
    }

    // Prune stale RAM state older than yesterday IST (preserve active overnight shifts from yesterdayIST)
    if (state && state.date !== todayIST && state.date !== yesterdayIST) {
      this.activeAgents.delete(agentId);
      state = null;
    }

    if (!state) {
      const startEpoch = this.punchOutEpoch.get(agentId) || 0;
      // Serialize concurrent initial hydrations for the same agent
      if (!this.hydratingAgents.has(agentId)) {
        const hydrationPromise = (async () => {
          let existingSummary = await DailySummary.findOne({
            agentId,
            date: todayIST,
          }).lean();

          // Ignore delayed background GPS batches after the agent has already punched out today
          if (existingSummary?.punchOut?.time) {
            return { punchedOutToday: true, summary: existingSummary };
          }

          if (!existingSummary || !existingSummary.punchIn?.time) {
            const overnight = await DailySummary.findOne({
              agentId,
              date: yesterdayIST,
              'punchIn.time': { $ne: null },
              'punchOut.time': null,
            }).lean();
            if (overnight) {
              existingSummary = overnight;
            }
          }

          if (
            this.punchingOutAgents.has(agentId) ||
            (this.punchOutEpoch.get(agentId) || 0) !== startEpoch ||
            this._isRecentlyPunchedOut(agentId)
          ) {
            return { punchedOutToday: true, summary: existingSummary || {} };
          }

          if (existingSummary && existingSummary.punchIn?.time) {
            this.registerPunchIn(agent, existingSummary);
            return { state: this.activeAgents.get(agentId) };
          }

          // Do not track or persist background batches for off-duty users without an active Punch-In
          return { notPunchedIn: true };
        })().finally(() => {
          this.hydratingAgents.delete(agentId);
        });
        this.hydratingAgents.set(agentId, hydrationPromise);
      }

      const hydrated = await this.hydratingAgents.get(agentId);
      if (
        this.punchingOutAgents.has(agentId) ||
        (this.punchOutEpoch.get(agentId) || 0) !== startEpoch ||
        this._isRecentlyPunchedOut(agentId) ||
        hydrated?.punchedOutToday
      ) {
        return {
          accepted: 0,
          deduplicated: points.length,
          distanceAddedMeters: 0,
          liveDistanceMeters: Math.round(hydrated?.summary?.liveDistanceMeters || 0),
          breachAlerts: [],
          ignoredPostPunchOut: true,
        };
      }
      if (hydrated?.notPunchedIn) {
        return {
          accepted: 0,
          deduplicated: 0,
          distanceAddedMeters: 0,
          liveDistanceMeters: 0,
          breachAlerts: [],
          ignoredNotPunchedIn: true,
        };
      }
      state = hydrated?.state || this.activeAgents.get(agentId);
      if (!state) {
        return {
          accepted: 0,
          deduplicated: 0,
          distanceAddedMeters: 0,
          liveDistanceMeters: 0,
          breachAlerts: [],
          ignoredNotPunchedIn: true,
        };
      }
    }

    // Pre-parse and filter valid timestamps before sorting so comparator never yields NaN
    const nowMs = Date.now();
    const sortedPoints = [];
    for (const pt of points) {
      if (!pt || typeof pt !== 'object') continue;
      const pointTs = new Date(pt.recordedAt || pt.timestamp || nowMs).getTime();
      if (!Number.isFinite(pointTs)) continue;
      if (pointTs > nowMs + 5 * 60 * 1000 || pointTs < nowMs - MAX_POINT_AGE_MS) continue;
      sortedPoints.push({ raw: pt, pointTs });
    }
    sortedPoints.sort((a, b) => a.pointTs - b.pointTs);

    let accepted = 0;
    let deduplicated = 0;
    let distanceAddedMeters = 0;
    let latestAccurateFix = false;
    const breachAlerts = [];

    for (const { raw, pointTs } of sortedPoints) {
      const lat = Number(raw.lat ?? raw.latitude);
      const lng = Number(raw.lng ?? raw.longitude);
      const rawAcc =
        raw.accuracy !== undefined && raw.accuracy !== null && raw.accuracy !== ''
          ? Number(raw.accuracy)
          : NaN;
      const accuracy = Number.isFinite(rawAcc) && rawAcc >= 0 ? rawAcc : null;
      const rawBat =
        raw.battery !== undefined && raw.battery !== null && raw.battery !== ''
          ? Number(raw.battery)
          : NaN;
      const battery = Number.isFinite(rawBat) ? rawBat : null;
      const rawHead =
        raw.heading !== undefined && raw.heading !== null && raw.heading !== ''
          ? Number(raw.heading)
          : NaN;
      const heading = Number.isFinite(rawHead) && rawHead >= 0 ? rawHead : null;

      // Mobile GPS speed is often in m/s; if speedKmh is explicitly provided use it, otherwise convert m/s -> km/h
      let speedKmh = 0;
      if (raw.speedKmh !== undefined && raw.speedKmh !== null && Number.isFinite(Number(raw.speedKmh))) {
        speedKmh = Math.max(0, Number(raw.speedKmh));
      } else if (raw.speed !== undefined && raw.speed !== null && Number.isFinite(Number(raw.speed))) {
        const s = Math.max(0, Number(raw.speed));
        speedKmh = raw.speedUnit === 'kmh' ? s : s * 3.6;
      }

      if (!isValidLatLng(lat, lng)) {
        continue;
      }

      // Deduplicate any point with recordedAt <= lastRecordedTimestamp watermark
      const dedupWatermark = state.lastRecordedTimestamp || state.lastValidPoint?.timestamp || 0;
      if (dedupWatermark && pointTs <= dedupWatermark) {
        deduplicated += 1;
        continue;
      }

      // Anti-drift Haversine distance calculation (uses anchor timestamp, NOT dedup watermark)
      const isAccurate = accuracy !== null && accuracy <= MAX_ACCURACY_METERS;
      let isSpike = false;

      if (isAccurate) {
        if (state.lastValidPoint.lat === null || state.lastValidPoint.lng === null) {
          state.lastValidPoint = { lat, lng, timestamp: pointTs, accuracy };
          state.consecutiveSpikes = 0;
          state.lastSpikeCandidate = null;
        } else {
          const displacement = haversineMeters(
            state.lastValidPoint.lat,
            state.lastValidPoint.lng,
            lat,
            lng
          );
          const dtSeconds = (pointTs - state.lastValidPoint.timestamp) / 1000;
          const impliedSpeedKmh = dtSeconds > 0 ? (displacement / dtSeconds) * 3.6 : Infinity;

          if (displacement >= MIN_DISPLACEMENT_METERS && impliedSpeedKmh <= MAX_SPEED_KMH) {
            state.liveDistanceMeters += displacement;
            distanceAddedMeters += displacement;
            state.lastValidPoint = { lat, lng, timestamp: pointTs, accuracy };
            state.consecutiveSpikes = 0;
            state.lastSpikeCandidate = null;
            if (speedKmh === 0 && Number.isFinite(impliedSpeedKmh)) {
              speedKmh = Number(impliedSpeedKmh.toFixed(1));
            }
          } else if (displacement < MIN_DISPLACEMENT_METERS) {
            // Stationary anti-drift: keep anchor coordinates and anchor timestamp intact
            state.consecutiveSpikes = 0;
            state.lastSpikeCandidate = null;
          } else {
            // Implied speed > 120 km/h: guard against stale anchor lockout if 3+ consecutive
            // accurate points form a mutually consistent cluster
            const prevCand = state.lastSpikeCandidate;
            const candConsistent =
              prevCand &&
              pointTs > prevCand.timestamp &&
              (haversineMeters(prevCand.lat, prevCand.lng, lat, lng) /
                ((pointTs - prevCand.timestamp) / 1000)) *
                3.6 <=
                MAX_SPEED_KMH;
            state.consecutiveSpikes = candConsistent ? (state.consecutiveSpikes || 1) + 1 : 1;
            state.lastSpikeCandidate = { lat, lng, timestamp: pointTs, accuracy };
            if (state.consecutiveSpikes >= 3) {
              state.lastValidPoint = { lat, lng, timestamp: pointTs, accuracy };
              state.consecutiveSpikes = 0;
              state.lastSpikeCandidate = null;
            } else {
              isSpike = true;
            }
          }
        }
      } else {
        // Also reject implausible >120 km/h teleports on coarse/null-accuracy points
        const refLat = state.lastValidPoint?.lat ?? state.lat;
        const refLng = state.lastValidPoint?.lng ?? state.lng;
        const refTs = state.lastValidPoint?.timestamp || state.lastSeen;
        if (isValidLatLng(refLat, refLng) && refTs && pointTs > refTs) {
          const coarseDisp = haversineMeters(refLat, refLng, lat, lng);
          const coarseSpeed = (coarseDisp / ((pointTs - refTs) / 1000)) * 3.6;
          if (coarseDisp >= 500 && coarseSpeed > MAX_SPEED_KMH) {
            isSpike = true;
          }
        }
      }

      if (isSpike) {
        continue;
      }

      // Advance dedup watermark for accepted points without corrupting anchor timestamp
      state.lastRecordedTimestamp = pointTs;

      // Avoid overwriting live map marker with wild indoor cell-tower jumps when we already have a position
      const shouldUpdateMarkerPos =
        state.lat === null ||
        state.lng === null ||
        accuracy === null ||
        accuracy <= MAX_MARKER_JUMP_ACCURACY_METERS;
      if (shouldUpdateMarkerPos) {
        state.lat = lat;
        state.lng = lng;
        state.accuracy = accuracy;
        latestAccurateFix = accuracy !== null && accuracy <= MAX_GEOFENCE_ACCURACY_METERS;
      }

      state.speedKmh = Number(Math.min(speedKmh, MAX_SPEED_KMH).toFixed(1));
      state.heading = heading;
      if (battery !== null && Number.isFinite(battery)) {
        state.battery = Math.max(0, Math.min(100, Math.round(battery)));
      }
      state.lastSeen = pointTs;

      // Stationary DB write throttling: always keep RAM/Socket/geofences real-time,
      // only persist a MongoDB location_log when fix is non-noisy and agent moved >= 25m or >= 5m elapsed.
      const prevPersisted = state.lastPersistedPoint;
      const shouldPersistLog =
        shouldUpdateMarkerPos &&
        (!prevPersisted ||
          pointTs - prevPersisted.timestamp >= STATIONARY_PERSIST_INTERVAL_MS ||
          haversineMeters(prevPersisted.lat, prevPersisted.lng, lat, lng) >=
            MIN_PERSIST_DISPLACEMENT_METERS);

      if (shouldPersistLog) {
        if (this.locationBuffer.length >= MAX_BUFFER_SIZE) {
          this.locationBuffer = this.locationBuffer.slice(-Math.floor(MAX_BUFFER_SIZE * 0.9));
        }
        // Omit null/unused fields to keep BSON documents compact on Atlas storage;
        // key date to active shift state.date so overnight playback stays unified.
        const logDoc = {
          agentId: agent._id,
          date: state.date || getISTDateString(pointTs),
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          speed: state.speedKmh,
          recordedAt: new Date(pointTs),
        };
        if (accuracy !== null) logDoc.accuracy = Number(accuracy.toFixed(1));
        if (heading !== null) logDoc.heading = Math.round(heading);
        if (state.battery !== null && state.battery !== undefined) logDoc.battery = state.battery;
        this.locationBuffer.push(logDoc);
        state.lastPersistedPoint = { lat, lng, timestamp: pointTs };
      }

      accepted += 1;
    }

    // Evaluate geofences only when an accurate GPS fix arrived (prevents cell-tower false breaches)
    if (accepted > 0 && isValidLatLng(state.lat, state.lng)) {
      if (latestAccurateFix) {
        const pointFeature = turfPoint([state.lng, state.lat]);
        const applicableFences = this._getApplicableFences(agentId, state.guiderId);

        for (const fence of applicableFences) {
          try {
            const isInside = booleanPointInPolygon(pointFeature, fence.geometry);
            const wasBreached = state.breachedGeofences.has(fence.id);

            if (!isInside && !wasBreached) {
              state.breachedGeofences.add(fence.id);
              state.geofenceBreaches = (state.geofenceBreaches || 0) + 1;
              const alert = {
                type: 'geofence_breach',
                agentId: state.agentId,
                agentName: state.name,
                guiderId: state.guiderId,
                geofenceId: fence.id,
                geofenceName: fence.name,
                lat: state.lat,
                lng: state.lng,
                timestamp: new Date(state.lastSeen).toISOString(),
              };
              breachAlerts.push(alert);

              if (io) {
                if (state.guiderId) {
                  io.to(`guider_${state.guiderId}`).emit('guider:geofence_breach', alert);
                }
                io.to('admins').emit('guider:geofence_breach', alert);
              }
            } else if (isInside && wasBreached) {
              state.breachedGeofences.delete(fence.id);
              const recovery = {
                type: 'geofence_recovered',
                agentId: state.agentId,
                agentName: state.name,
                guiderId: state.guiderId,
                geofenceId: fence.id,
                geofenceName: fence.name,
                lat: state.lat,
                lng: state.lng,
                timestamp: new Date(state.lastSeen).toISOString(),
              };
              if (io) {
                if (state.guiderId) {
                  io.to(`guider_${state.guiderId}`).emit('guider:geofence_recovered', recovery);
                }
                io.to('admins').emit('guider:geofence_recovered', recovery);
              }
            }
          } catch (err) {
            console.warn(`[Telemetry] Geofence check skipped for ${fence.id}:`, err.message);
          }
        }
      }

      // Queue dirty DailySummary persistence only when tracked fields changed or heartbeat elapsed
      if (state.punchedIn) {
        const roundedDist = Math.round(state.liveDistanceMeters);
        const prevQ = state.lastSummaryQueued;
        const summaryChanged =
          !prevQ ||
          distanceAddedMeters > 0 ||
          roundedDist !== prevQ.liveDistanceMeters ||
          state.battery !== prevQ.lastBattery ||
          (state.geofenceBreaches || 0) !== prevQ.geofenceBreaches ||
          (state.lastValidPoint?.timestamp || 0) !== prevQ.lastValidTs ||
          Math.abs((state.speedKmh || 0) - prevQ.speedKmh) >= 2 ||
          nowMs - prevQ.queuedAt >= SUMMARY_HEARTBEAT_INTERVAL_MS;

        if (summaryChanged) {
          this.dirtySummaries.set(`${agentId}_${state.date}`, {
            agentId: agent._id,
            date: state.date,
            liveDistanceMeters: roundedDist,
            lastValidPoint: { ...state.lastValidPoint },
            lastRecordedTimestamp: state.lastRecordedTimestamp || 0,
            lastBattery: state.battery,
            lastSpeedKmh: state.speedKmh,
            geofenceBreaches: state.geofenceBreaches || 0,
          });
          state.lastSummaryQueued = {
            liveDistanceMeters: roundedDist,
            lastBattery: state.battery,
            geofenceBreaches: state.geofenceBreaches || 0,
            lastValidTs: state.lastValidPoint?.timestamp || 0,
            speedKmh: state.speedKmh || 0,
            queuedAt: nowMs,
          };
        }
      }

      // Emit real-time Socket.io update only when a guider or admin is actually listening
      if (io) {
        const guiderRoom = state.guiderId ? `guider_${state.guiderId}` : null;
        const notifyGuider = Boolean(guiderRoom && hasRoomListeners(io, guiderRoom));
        const notifyAdmins = hasRoomListeners(io, 'admins');
        if (notifyGuider || notifyAdmins) {
          const payload = this.serializeAgentState(state);
          if (notifyGuider) {
            io.to(guiderRoom).emit('guider:agent_moved', payload);
          }
          if (notifyAdmins) {
            io.to('admins').emit('guider:agent_moved', payload);
          }
        }
      }
    }

    return {
      accepted,
      deduplicated,
      distanceAddedMeters: Math.round(distanceAddedMeters),
      liveDistanceMeters: Math.round(state.liveDistanceMeters),
      breachAlerts,
    };
  }

  /**
   * Computes derived online/idle/offline status from lastSeen & speed.
   */
  serializeAgentState(state) {
    const ageMs = Date.now() - (state.lastSeen || 0);
    let status = 'active';
    if (!state.punchedIn) {
      status = 'offline';
    } else if (ageMs > OFFLINE_THRESHOLD_MS) {
      status = 'offline';
    } else if (ageMs > IDLE_THRESHOLD_MS || (state.speedKmh || 0) < 1) {
      status = 'idle';
    }

    return {
      agentId: state.agentId,
      role: state.role || 'agent',
      name: state.name,
      email: state.email,
      phone: state.phone,
      employeeCode: state.employeeCode,
      avatarUrl: state.avatarUrl || '',
      guiderId: state.guiderId,
      date: state.date,
      lat: state.lat,
      lng: state.lng,
      accuracy: state.accuracy,
      speedKmh: state.speedKmh || 0,
      heading: state.heading,
      battery: state.battery,
      liveDistanceMeters: Math.round(state.liveDistanceMeters || 0),
      liveDistanceKm: Number(((state.liveDistanceMeters || 0) / 1000).toFixed(2)),
      visitsCompleted: state.visitsCompleted || 0,
      punchInTime: state.punchInTime,
      lastSeen: state.lastSeen ? new Date(state.lastSeen).toISOString() : null,
      status,
      geofenceBreaches: state.geofenceBreaches || 0,
      breachedGeofenceIds: Array.from(state.breachedGeofences || []),
      punchedIn: Boolean(state.punchedIn),
    };
  }

  pruneExpiredDates(todayIST = getISTDateString(), yesterdayIST = getYesterdayISTDateString()) {
    for (const [id, state] of this.activeAgents.entries()) {
      if (state.date && state.date !== todayIST && state.date !== yesterdayIST) {
        this.activeAgents.delete(id);
      }
    }
  }

  getLiveAgentsForUser(user) {
    const todayIST = getISTDateString();
    this.pruneExpiredDates(todayIST);
    const list = [];
    for (const state of this.activeAgents.values()) {
      if (user.role === 'admin') {
        list.push(this.serializeAgentState(state));
      } else if (user.role === 'guider') {
        if (state.guiderId === user.id) {
          list.push(this.serializeAgentState(state));
        }
      } else if (state.agentId === user.id) {
        list.push(this.serializeAgentState(state));
      }
    }
    return list;
  }

  /**
   * Flushes all buffered location_logs via insertMany() and persists dirty DailySummary fields.
   */
  async flushBuffers() {
    while (this.flushPromise || this.agentFlushPromises.size > 0) {
      if (this.flushPromise) {
        await this.flushPromise;
      }
      if (this.agentFlushPromises.size > 0) {
        await Promise.allSettled(Array.from(this.agentFlushPromises.values()));
      }
    }
    this.pruneExpiredDates();
    if (this.locationBuffer.length === 0 && this.dirtySummaries.size === 0) {
      return { locationsFlushed: 0, summariesFlushed: 0 };
    }

    this.isFlushing = true;
    const locationsToInsert = this.locationBuffer;
    this.locationBuffer = [];

    const summariesToUpdate = Array.from(this.dirtySummaries.values());
    this.dirtySummaries.clear();

    const runFlush = async () => {
      let locationsFlushed = 0;
      let summariesFlushed = 0;
      let hadError = false;

      try {
        if (locationsToInsert.length > 0) {
          try {
            await LocationLog.insertMany(locationsToInsert, { ordered: false });
            locationsFlushed = locationsToInsert.length;
          } catch (locErr) {
            hadError = true;
            console.error('[Telemetry] LocationLog flush error:', locErr.message);
            const isSchemaError = locErr.name === 'ValidationError' || locErr.name === 'CastError';
            if (!isSchemaError) {
              if (locErr.name === 'MongoBulkWriteError' && Array.isArray(locErr.writeErrors)) {
                locationsFlushed = locErr.result?.insertedCount || 0;
                const retryDocs = [];
                for (const we of locErr.writeErrors) {
                  const idx = we?.index ?? we?.err?.index;
                  const code = we?.code ?? we?.err?.code;
                  // Skip duplicate-key (11000) or document-validation (121) poison docs; retry transient errors
                  if (Number.isInteger(idx) && locationsToInsert[idx] && code !== 11000 && code !== 121) {
                    retryDocs.push(locationsToInsert[idx]);
                  }
                }
                if (retryDocs.length > 0) {
                  this.locationBuffer = retryDocs.concat(this.locationBuffer).slice(-MAX_BUFFER_SIZE);
                }
              } else {
                this.locationBuffer = locationsToInsert
                  .concat(this.locationBuffer)
                  .slice(-MAX_BUFFER_SIZE);
              }
            }
          }
        }

        if (summariesToUpdate.length > 0) {
          try {
            const ops = summariesToUpdate.map((item) => ({
              updateOne: {
                filter: { agentId: item.agentId, date: item.date, 'punchOut.time': null },
                update: {
                  $set: {
                    liveDistanceMeters: item.liveDistanceMeters,
                    lastValidPoint: item.lastValidPoint,
                    lastRecordedTimestamp: item.lastRecordedTimestamp || 0,
                    lastBattery: item.lastBattery,
                    lastSpeedKmh: item.lastSpeedKmh,
                    geofenceBreaches: item.geofenceBreaches,
                  },
                },
              },
            }));
            await DailySummary.bulkWrite(ops, { ordered: false });
            summariesFlushed = ops.length;
          } catch (sumErr) {
            hadError = true;
            console.error('[Telemetry] DailySummary flush error:', sumErr.message);
            const isSchemaError = sumErr.name === 'ValidationError' || sumErr.name === 'CastError';
            if (!isSchemaError) {
              for (const item of summariesToUpdate) {
                const key = `${item.agentId.toString()}_${item.date}`;
                if (!this.dirtySummaries.has(key)) {
                  this.dirtySummaries.set(key, item);
                }
              }
            }
          }
        }

        if (locationsFlushed > 0 || summariesFlushed > 0) {
          console.log(
            `[Telemetry] Flushed ${locationsFlushed} location_logs and ${summariesFlushed} daily_summaries`
          );
        }
      } finally {
        this.isFlushing = false;
        this.flushPromise = null;
      }

      return { locationsFlushed, summariesFlushed, hadError };
    };

    this.flushPromise = runFlush();
    return this.flushPromise;
  }

  /**
   * Flushes buffered locations specifically for a single agent (called before Punch-Out OSRM & playback).
   */
  async flushAgentLocations(agentId) {
    const idStr = agentId.toString();

    // Wait for any active global batch flush or in-flight flush for this same agent
    while (this.flushPromise || this.agentFlushPromises.has(idStr)) {
      if (this.flushPromise) await this.flushPromise;
      const pendingAgentFlush = this.agentFlushPromises.get(idStr);
      if (pendingAgentFlush) await pendingAgentFlush.catch(() => {});
    }

    const agentDocs = [];
    const remaining = [];

    for (const doc of this.locationBuffer) {
      if (doc.agentId.toString() === idStr) {
        agentDocs.push(doc);
      } else {
        remaining.push(doc);
      }
    }
    this.locationBuffer = remaining;

    if (agentDocs.length === 0) {
      return 0;
    }

    const runAgentFlush = (async () => {
      try {
        await LocationLog.insertMany(agentDocs, { ordered: false });
        return agentDocs.length;
      } catch (err) {
        console.error('[Telemetry] Agent flush error:', err.message);
        const isSchemaError = err.name === 'ValidationError' || err.name === 'CastError';
        if (!isSchemaError) {
          if (err.name === 'MongoBulkWriteError' && Array.isArray(err.writeErrors)) {
            const retryDocs = [];
            for (const we of err.writeErrors) {
              const idx = we?.index ?? we?.err?.index;
              const code = we?.code ?? we?.err?.code;
              if (Number.isInteger(idx) && agentDocs[idx] && code !== 11000 && code !== 121) {
                retryDocs.push(agentDocs[idx]);
              }
            }
            if (retryDocs.length > 0) {
              this.locationBuffer = retryDocs.concat(this.locationBuffer).slice(-MAX_BUFFER_SIZE);
            }
          } else {
            this.locationBuffer = agentDocs.concat(this.locationBuffer).slice(-MAX_BUFFER_SIZE);
          }
        }
        throw err;
      } finally {
        this.agentFlushPromises.delete(idStr);
      }
    })();

    this.agentFlushPromises.set(idStr, runAgentFlush);
    return runAgentFlush;
  }

  getStats() {
    return {
      activeAgentsCount: this.activeAgents.size,
      bufferedLocations: this.locationBuffer.length,
      dirtySummaries: this.dirtySummaries.size,
      activeGeofences: this.geofenceCache.length,
    };
  }
}

const telemetryEngine = new TelemetryEngine();

module.exports = { telemetryEngine };
