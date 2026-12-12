const assert = require('assert');
const mongoose = require('mongoose');
const { getISTDateString, isValidCalendarDateString } = require('../src/utils/istDate');
const voiceRooms = require('../src/services/voiceRooms');
const { haversineMeters, isValidLatLng } = require('../src/utils/geo');
const { telemetryEngine } = require('../src/services/telemetryEngine');
const { computeRoadSnappedKm } = require('../src/services/osrmService');
const {
  signToken,
  verifyToken,
  validateJwtSecretOnBoot,
  authenticate,
  invalidateAuthUserCache,
  clearAuthUserCache,
  isRoleAllowedForClient,
  getTokenClientError,
} = require('../src/middleware/auth');
const { buildReportBuffer, rowsToCsv } = require('../src/services/exportService');
const User = require('../src/models/User');
const { verifyImageBuffer, verifyAudioBuffer } = require('../src/middleware/upload');
const { cleanupExpiredVoiceClips } = require('../src/config/cloudinary');
const {
  createAndSendOtp,
  verifyOtpCode,
  getActiveOtpsForAdmin,
  clearOtpStateForTests,
} = require('../src/services/otpService');
const { canSignalPeer } = require('../src/sockets/socketHandler');
const Message = require('../src/models/Message');

async function runTests() {
  console.log('=== Running JGM ONE Core Verification Suite ===');

  // 1. IST Timezone Lock (19:00 UTC = 00:30 next day IST)
  const utcEvening = new Date('2026-12-04T19:00:00.000Z');
  assert.strictEqual(
    getISTDateString(utcEvening),
    '2026-12-05',
    'IST date should roll over at 18:30 UTC'
  );
  console.log('[PASS] 1. IST timezone lock (Asia/Kolkata)');

  // 2. Geo validation & Haversine distance
  assert.strictEqual(isValidLatLng(28.6139, 77.209), true);
  assert.strictEqual(isValidLatLng(95, 77.2), false);
  assert.strictEqual(isValidLatLng(NaN, 77.2), false);
  const d100 = haversineMeters(28.6139, 77.209, 28.6148, 77.209);
  assert(d100 > 95 && d100 < 105, `Expected ~100m, got ${d100}`);
  console.log('[PASS] 2. Geo coordinate validation & Haversine');

  // 3. TelemetryEngine: sorting, deduplication, anti-drift, spike rejection, geofence breach/recovery
  const agentId = new mongoose.Types.ObjectId();
  const guiderId = new mongoose.Types.ObjectId();
  const todayIST = getISTDateString();

  telemetryEngine.activeAgents.clear();
  telemetryEngine.locationBuffer = [];
  telemetryEngine.dirtySummaries.clear();

  // Configure an active geofence covering [77.200..77.220, 28.600..28.620]
  telemetryEngine.geofenceCache = [
    {
      id: 'fence-test-1',
      name: 'Central Delhi Zone',
      guiderId: guiderId.toString(),
      assignedAgentIds: [agentId.toString()],
      color: '#2563eb',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [77.2, 28.6],
            [77.22, 28.6],
            [77.22, 28.62],
            [77.2, 28.62],
            [77.2, 28.6],
          ],
        ],
      },
    },
  ];

  const baseTime = Date.now() - 120000;
  const mockAgent = {
    _id: agentId,
    id: agentId.toString(),
    name: 'Test Agent',
    email: 'test@jgmindustries.in',
    guiderId: guiderId.toString(),
  };

  telemetryEngine.registerPunchIn(mockAgent, {
    date: todayIST,
    punchIn: { time: new Date(baseTime), lat: 28.61, lng: 77.21, accuracy: 10 },
    lastValidPoint: { lat: 28.61, lng: 77.21, timestamp: baseTime, accuracy: 10 },
    liveDistanceMeters: 0,
    visitsCompleted: 0,
  });

  const emitted = [];
  const mockIo = {
    to(room) {
      return {
        emit(event, payload) {
          emitted.push({ room, event, payload });
        },
      };
    },
  };

  // Send out-of-order batch with: duplicate, jitter (<15m), poor accuracy (>35m), teleport spike (>120km/h), and valid move (~220m)
  const batchRes = await telemetryEngine.ingestBatch({
    agent: mockAgent,
    io: mockIo,
    points: [
      // Valid ~222m north (60s later -> ~13 km/h)
      { lat: 28.612, lng: 77.21, accuracy: 12, recordedAt: new Date(baseTime + 60000).toISOString() },
      // Stale duplicate (<= baseTime)
      { lat: 28.61, lng: 77.21, accuracy: 10, recordedAt: new Date(baseTime).toISOString() },
      // Stationary jitter (~5m, 10s later)
      { lat: 28.61004, lng: 77.21, accuracy: 10, recordedAt: new Date(baseTime + 10000).toISOString() },
      // Poor accuracy (80m, 20s later)
      { lat: 28.611, lng: 77.21, accuracy: 80, recordedAt: new Date(baseTime + 20000).toISOString() },
      // Teleport spike (~11 km in 5s -> ~8000 km/h)
      { lat: 28.71, lng: 77.21, accuracy: 8, recordedAt: new Date(baseTime + 25000).toISOString() },
    ],
  });

  assert.strictEqual(batchRes.deduplicated, 1, 'Expected 1 deduplicated point');
  assert(
    batchRes.distanceAddedMeters > 200 && batchRes.distanceAddedMeters < 240,
    `Expected ~222m anti-drift distance, got ${batchRes.distanceAddedMeters}`
  );
  assert.strictEqual(batchRes.breachAlerts.length, 0, 'Agent is still inside fence');
  assert(
    emitted.some((e) => e.room === `guider_${guiderId}` && e.event === 'guider:agent_moved'),
    'Expected guider:agent_moved emitted to guider room'
  );
  console.log('[PASS] 3. Telemetry sorting, dedup, anti-drift, spike rejection & Socket emission');

  // 4. Geofence breach + recovery
  emitted.length = 0;
  // Move outside polygon (28.63, 77.21) ~2km away in 100s (~72 km/h, valid speed)
  const breachRes = await telemetryEngine.ingestBatch({
    agent: mockAgent,
    io: mockIo,
    points: [
      { lat: 28.63, lng: 77.21, accuracy: 10, recordedAt: new Date(baseTime + 160000).toISOString() },
    ],
  });
  assert.strictEqual(breachRes.breachAlerts.length, 1, 'Expected 1 geofence breach alert');
  assert(
    emitted.some((e) => e.event === 'guider:geofence_breach'),
    'Expected guider:geofence_breach Socket event'
  );

  // Move back inside polygon -> recovery event
  emitted.length = 0;
  await telemetryEngine.ingestBatch({
    agent: mockAgent,
    io: mockIo,
    points: [
      { lat: 28.612, lng: 77.21, accuracy: 10, recordedAt: new Date(baseTime + 260000).toISOString() },
    ],
  });
  assert(
    emitted.some((e) => e.event === 'guider:geofence_recovered'),
    'Expected guider:geofence_recovered Socket event'
  );
  console.log('[PASS] 4. Turf geofence breach & recovery');

  // 5. Visit counter live increment & unregisterPunchOut clears dirtySummaries
  const visitState = telemetryEngine.incrementVisitsCompleted(agentId.toString(), 1);
  assert.strictEqual(visitState.visitsCompleted, 1);
  assert(telemetryEngine.dirtySummaries.has(`${agentId}_${todayIST}`));
  telemetryEngine.unregisterPunchOut(agentId.toString(), todayIST);
  assert(!telemetryEngine.activeAgents.has(agentId.toString()));
  assert(!telemetryEngine.dirtySummaries.has(`${agentId}_${todayIST}`));
  console.log('[PASS] 5. Visit counter RAM sync & Punch-Out cleanup');

  // 6. OSRM fallback resilience (single point / error fallback to liveDistanceMeters/1000)
  const fallback = await computeRoadSnappedKm([], 4320);
  assert.strictEqual(fallback.roadSnappedKm, 4.32);
  console.log('[PASS] 6. OSRM punch-out mileage fallback');

  // 7. Voice & Broadcast Message schema validation
  const voiceMsg = new Message({
    roomId: `${agentId}_${guiderId}`,
    type: 'voice',
    senderId: guiderId,
    recipientId: agentId,
    text: 'Team broadcast (5s)',
    audioUrl: 'https://res.cloudinary.com/demo/video/upload/voice.mp3',
    audioDurationSec: 5,
    audioMimeType: 'audio/mpeg',
    isBroadcast: true,
  });
  await voiceMsg.validate();
  console.log('[PASS] 7. Voice & team broadcast Message model validation');

  // 8. Populated guiderId JWT extraction regression test
  const popGuiderId = new mongoose.Types.ObjectId();
  const popAgentId = new mongoose.Types.ObjectId();
  const token = signToken({
    _id: popAgentId,
    role: 'agent',
    guiderId: { _id: popGuiderId, name: 'Rajesh', email: 'g@jgm.in', phone: '+91-123' },
  });
  const decoded = verifyToken(token);
  assert.strictEqual(decoded.guiderId, popGuiderId.toString(), 'JWT guiderId must be raw 24-char ObjectId');
  console.log('[PASS] 8. Populated guiderId JWT claim extraction');

  // 9. Low-accuracy urban canyon point does NOT lock out subsequent valid movement, and NaN accuracy is sanitized
  const ag2Id = new mongoose.Types.ObjectId();
  const ag2 = { _id: ag2Id, id: ag2Id.toString(), name: 'Urban Agent', email: 'u@jgm.in', guiderId: guiderId.toString() };
  const t0 = Date.now() - 120000;
  telemetryEngine.activeAgents.clear();
  telemetryEngine.locationBuffer = [];
  telemetryEngine.registerPunchIn(ag2, {
    date: todayIST,
    punchIn: { time: new Date(t0), lat: 28.61, lng: 77.21, accuracy: 10 },
    lastValidPoint: { lat: 28.61, lng: 77.21, timestamp: t0, accuracy: 10 },
    liveDistanceMeters: 0,
    visitsCompleted: 0,
  });
  const canyonRes = await telemetryEngine.ingestBatch({
    agent: ag2,
    io: mockIo,
    points: [
      // Low accuracy point at t=58s with bad heading ("bad") -> must NOT corrupt anchor timestamp or push NaN
      { lat: 28.613, lng: 77.21, accuracy: 80, heading: 'bad', recordedAt: new Date(t0 + 58000).toISOString() },
      // Accurate point 555m north at t=60s (~33 km/h from t0, would look like 1000 km/h if anchor ts was corrupted!)
      { lat: 28.615, lng: 77.21, accuracy: 12, recordedAt: new Date(t0 + 60000).toISOString() },
    ],
  });
  assert(
    canyonRes.distanceAddedMeters > 500 && canyonRes.distanceAddedMeters < 600,
    `Expected ~555m accepted after low-accuracy fix, got ${canyonRes.distanceAddedMeters}`
  );
  for (const buffered of telemetryEngine.locationBuffer) {
    assert(!Number.isNaN(buffered.accuracy) && !Number.isNaN(buffered.heading), 'Buffer must never contain NaN');
  }
  console.log('[PASS] 9. Anti-drift anchor timestamp separation & NaN sanitization');

  // 10. Admin tracking Guiders (telemetry emits to admins, hidden from other guiders, preserved across profile updates)
  const trackedGuiderId = new mongoose.Types.ObjectId();
  const otherGuiderId = new mongoose.Types.ObjectId();
  const mockGuider = {
    _id: trackedGuiderId,
    id: trackedGuiderId.toString(),
    role: 'guider',
    name: 'Field Guider',
    email: 'guider@jgm.in',
    guiderId: null,
  };
  telemetryEngine.activeAgents.clear();
  emitted.length = 0;
  const g0 = Date.now() - 120000;
  const guiderState = telemetryEngine.registerPunchIn(mockGuider, {
    date: todayIST,
    punchIn: { time: new Date(g0), lat: 28.61, lng: 77.21, accuracy: 10 },
    lastValidPoint: { lat: 28.61, lng: 77.21, timestamp: g0, accuracy: 10 },
    liveDistanceMeters: 0,
    visitsCompleted: 0,
  });
  assert.strictEqual(guiderState.role, 'guider');

  await telemetryEngine.ingestBatch({
    agent: mockGuider,
    io: mockIo,
    points: [
      { lat: 28.612, lng: 77.21, accuracy: 10, recordedAt: new Date(g0 + 60000).toISOString() },
    ],
  });
  assert(
    emitted.some((e) => e.room === 'admins' && e.event === 'guider:agent_moved' && e.payload.role === 'guider'),
    'Expected guider telemetry emitted to admins room with role=guider'
  );
  assert(
    !emitted.some((e) => e.room.startsWith('guider_')),
    'Guider telemetry should not leak to guider rooms'
  );

  const adminLive = telemetryEngine.getLiveAgentsForUser({ id: 'admin-1', role: 'admin' });
  assert.strictEqual(adminLive.length, 1);
  assert.strictEqual(adminLive[0].role, 'guider');

  const selfGuiderLive = telemetryEngine.getLiveAgentsForUser({ id: trackedGuiderId.toString(), role: 'guider' });
  assert.strictEqual(selfGuiderLive.length, 0, 'Guider dashboard roster should only show their agents');
  const peerGuiderLive = telemetryEngine.getLiveAgentsForUser({ id: otherGuiderId.toString(), role: 'guider' });
  assert.strictEqual(peerGuiderLive.length, 0, 'Other guiders must not see tracked guiders');

  telemetryEngine.syncUserUpdate({ _id: trackedGuiderId, role: 'guider', isActive: true, name: 'Updated Guider' });
  assert(telemetryEngine.activeAgents.has(trackedGuiderId.toString()), 'Active guider must remain tracked after profile sync');
  assert.strictEqual(telemetryEngine.activeAgents.get(trackedGuiderId.toString()).name, 'Updated Guider');
  console.log('[PASS] 10. Admin tracking Guiders (telemetry, RBAC visibility & profile sync)');

  // 11. Midnight IST stale RAM eviction
  const staleId = new mongoose.Types.ObjectId().toString();
  telemetryEngine.activeAgents.set(staleId, {
    agentId: staleId,
    role: 'agent',
    name: 'Yesterday Agent',
    date: '2020-01-01',
    punchedIn: true,
    breachedGeofences: new Set(),
  });
  const liveAfterPrune = telemetryEngine.getLiveAgentsForUser({ id: 'admin-1', role: 'admin' });
  assert(!liveAfterPrune.some((a) => a.agentId === staleId), 'Yesterday RAM agent must be evicted');
  assert(!telemetryEngine.activeAgents.has(staleId), 'Stale entry must be pruned from activeAgents');
  console.log('[PASS] 11. Midnight IST rollover prunes stale RAM agents');

  // 12. Punch-out RAM freeze prevents late GPS batch ingestion during OSRM
  telemetryEngine.beginPunchOut(trackedGuiderId.toString());
  const lateRes = await telemetryEngine.ingestBatch({
    agent: mockGuider,
    io: mockIo,
    points: [
      { lat: 28.615, lng: 77.21, accuracy: 10, recordedAt: new Date(g0 + 90000).toISOString() },
    ],
  });
  assert.strictEqual(lateRes.ignoredPostPunchOut, true, 'Batch during punch-out must be ignored');
  assert.strictEqual(lateRes.accepted, 0);
  telemetryEngine.cancelPunchOut(trackedGuiderId.toString());
  assert.strictEqual(telemetryEngine.activeAgents.get(trackedGuiderId.toString()).punchingOut, false);
  console.log('[PASS] 12. Punch-Out lock prevents RAM race during OSRM');

  // 13. Low-accuracy (>60m) jump does NOT trigger false geofence breach & invalid timestamps don't crash sort
  const indoorId = new mongoose.Types.ObjectId();
  const indoorAgent = {
    _id: indoorId,
    id: indoorId.toString(),
    role: 'agent',
    name: 'Indoor Agent',
    email: 'in@jgm.in',
    guiderId: guiderId.toString(),
  };
  telemetryEngine.geofenceCache = [
    {
      id: 'fence-indoor',
      name: 'Office Zone',
      guiderId: guiderId.toString(),
      ownerRole: 'guider',
      assignedAgentIds: [indoorId.toString()],
      color: '#2563eb',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [77.2, 28.6],
            [77.22, 28.6],
            [77.22, 28.62],
            [77.2, 28.62],
            [77.2, 28.6],
          ],
        ],
      },
    },
  ];
  const i0 = Date.now() - 60000;
  telemetryEngine.registerPunchIn(indoorAgent, {
    date: todayIST,
    punchIn: { time: new Date(i0), lat: 28.61, lng: 77.21, accuracy: 10 },
    lastValidPoint: { lat: 28.61, lng: 77.21, timestamp: i0, accuracy: 10 },
    liveDistanceMeters: 0,
    visitsCompleted: 0,
  });
  const noisyRes = await telemetryEngine.ingestBatch({
    agent: indoorAgent,
    io: mockIo,
    points: [
      { lat: 28.65, lng: 77.25, accuracy: 450, recordedAt: 'not-a-date' },
      { lat: 28.65, lng: 77.25, accuracy: 450, recordedAt: new Date(i0 + 20000).toISOString() },
    ],
  });
  assert.strictEqual(noisyRes.breachAlerts.length, 0, '450m cell-tower jump must not trigger false breach');
  assert.strictEqual(
    telemetryEngine.activeAgents.get(indoorId.toString()).lat,
    28.61,
    '450m cell-tower jump must not teleport live marker'
  );
  console.log('[PASS] 13. Low-accuracy cell jump protection & invalid date sort safety');

  // 14. Socket canSignalPeer RBAC (self-signaling blocked, cross-team guider blocked, own guider allowed)
  const adminActor = { id: new mongoose.Types.ObjectId().toString(), role: 'admin', guiderId: null };
  const teamGuiderActor = { id: guiderId.toString(), role: 'guider', guiderId: null };
  const otherGuiderActor = { id: otherGuiderId.toString(), role: 'guider', guiderId: null };
  assert.strictEqual(await canSignalPeer(adminActor, adminActor.id), false, 'Admin cannot signal self');
  assert.strictEqual(await canSignalPeer(adminActor, indoorId.toString()), true, 'Admin can signal agent');
  assert.strictEqual(
    await canSignalPeer(teamGuiderActor, indoorId.toString()),
    true,
    'Guider can signal own active agent'
  );
  assert.strictEqual(
    await canSignalPeer(otherGuiderActor, indoorId.toString()),
    false,
    'Other guider must be blocked from cross-team active agent'
  );
  console.log('[PASS] 14. Socket canSignalPeer RBAC enforcement');

  // 15. OTP Security & Brevo SMS Integration
  const origEnv = {
    NODE_ENV: process.env.NODE_ENV,
    SMS_PROVIDER: process.env.SMS_PROVIDER,
    OTP_SHOW_DEV_CODE: process.env.OTP_SHOW_DEV_CODE,
    BREVO_API_KEY: process.env.BREVO_API_KEY,
    BREVO_SMS_SENDER: process.env.BREVO_SMS_SENDER,
    JWT_SECRET: process.env.JWT_SECRET,
  };
  const origFetch = global.fetch;
  try {
    clearOtpStateForTests();
    const fakeUser = { _id: new mongoose.Types.ObjectId(), name: 'Admin User', email: 'a@jgm.in', role: 'admin' };

    // 15a: Production without SMS_PROVIDER must fail closed (503) and never leak devOtp
    process.env.NODE_ENV = 'production';
    process.env.SMS_PROVIDER = '';
    process.env.OTP_SHOW_DEV_CODE = 'true';
    const prodBlocked = await createAndSendOtp(fakeUser, '9810000001');
    assert.strictEqual(prodBlocked.ok, false, 'Production OTP without SMS_PROVIDER must fail closed');
    assert.strictEqual(prodBlocked.status, 503);
    assert.strictEqual(prodBlocked.devOtp, undefined);

    // 15b: Production with Brevo SMS sends to Brevo v3 endpoint, never exposes devOtp or userName, and verifies once
    clearOtpStateForTests();
    let capturedBrevoReq = null;
    global.fetch = async (url, opts) => {
      capturedBrevoReq = { url, opts, body: JSON.parse(opts.body) };
      return { ok: true, status: 201, text: async () => '{"messageId":123}' };
    };
    process.env.SMS_PROVIDER = 'brevo';
    process.env.BREVO_API_KEY = 'xkeysib-test-key';
    process.env.BREVO_SMS_SENDER = 'JGMIND';
    const brevoRes = await createAndSendOtp(fakeUser, '9810000001');
    assert.strictEqual(brevoRes.ok, true);
    assert.strictEqual(brevoRes.deliveryMode, 'sms');
    assert.strictEqual(brevoRes.devOtp, undefined, 'devOtp must NEVER be returned with Brevo');
    assert.strictEqual(brevoRes.userName, undefined, 'userName must not leak on unauthenticated OTP request');
    assert.strictEqual(getActiveOtpsForAdmin().length, 0, 'Active OTPs must not be exposed in production');
    assert.strictEqual(capturedBrevoReq.url, 'https://api.brevo.com/v3/transactionalSMS/send');
    assert.strictEqual(capturedBrevoReq.opts.headers['api-key'], 'xkeysib-test-key');
    assert.strictEqual(capturedBrevoReq.body.recipient, '919810000001');
    assert.strictEqual(capturedBrevoReq.body.type, 'transactional');

    const otpMatch = capturedBrevoReq.body.content.match(/\b(\d{6})\b/);
    assert(otpMatch, 'Brevo SMS content must include 6-digit OTP');
    const badVerify = verifyOtpCode('9810000001', '000000');
    assert.strictEqual(badVerify.ok, false);
    const goodVerify = verifyOtpCode('9810000001', otpMatch[1]);
    assert.strictEqual(goodVerify.ok, true);
    assert.strictEqual(goodVerify.userId, fakeUser._id.toString());
    const replayVerify = verifyOtpCode('9810000001', otpMatch[1]);
    assert.strictEqual(replayVerify.ok, false, 'OTP must be single-use');

    // 15c: Production with Brevo Email OTP (zero DLT) works by work email OR 10-digit phone
    clearOtpStateForTests();
    let capturedEmailReq = null;
    global.fetch = async (url, opts) => {
      capturedEmailReq = { url, opts, body: JSON.parse(opts.body) };
      return { ok: true, status: 201, text: async () => '{"messageId":"<msg-1>"}' };
    };
    process.env.SMS_PROVIDER = 'brevo_email';
    process.env.BREVO_API_KEY = 'xkeysib-test-email-key';
    process.env.BREVO_EMAIL_SENDER = 'noreply@jgmindustries.in';
    const emailOtpRes = await createAndSendOtp(fakeUser, 'a@jgm.in');
    assert.strictEqual(emailOtpRes.ok, true);
    assert.strictEqual(emailOtpRes.deliveryMode, 'email');
    assert.strictEqual(emailOtpRes.maskedEmail, 'a•••@jgm.in');
    assert.strictEqual(emailOtpRes.devOtp, undefined);
    assert.strictEqual(capturedEmailReq.url, 'https://api.brevo.com/v3/smtp/email');
    assert.strictEqual(capturedEmailReq.body.to[0].email, 'a@jgm.in');
    const emailCode = capturedEmailReq.body.textContent.match(/\b(\d{6})\b/)[1];
    assert.strictEqual(verifyOtpCode('a@jgm.in', emailCode).ok, true);
    assert.strictEqual(verifyOtpCode('a@jgm.in', emailCode).ok, false);

    // 16. JWT tokenVersion & weak secret enforcement in production
    process.env.JWT_SECRET = 'short-weak-secret';
    assert.throws(() => validateJwtSecretOnBoot(), /at least 32 characters/);
    process.env.JWT_SECRET = 'a'.repeat(64);
    assert.doesNotThrow(() => validateJwtSecretOnBoot());
    const vToken = signToken({ _id: fakeUser._id, role: 'admin', guiderId: null, tokenVersion: 3 });
    const vDecoded = verifyToken(vToken);
    assert.strictEqual(vDecoded.tv, 3, 'JWT must carry tokenVersion (tv) claim');
  } finally {
    global.fetch = origFetch;
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    clearOtpStateForTests();
  }
  console.log('[PASS] 15-16. Brevo OTP fail-closed security & JWT tokenVersion/secret checks');

  // 17. Upload magic-byte verification blocks SVG/HTML spoofing
  const fakeSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const validMp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
  assert.strictEqual(verifyImageBuffer(fakeSvg).ok, false, 'SVG must be rejected by image magic-byte check');
  assert.strictEqual(verifyImageBuffer(validJpeg).ok, true, 'Valid JPEG must pass magic-byte check');
  assert.strictEqual(verifyAudioBuffer(fakeSvg).ok, false, 'SVG/HTML must be rejected by audio magic-byte check');
  assert.strictEqual(verifyAudioBuffer(validMp4).ok, true, 'Valid MP4/M4A must pass magic-byte check');
  console.log('[PASS] 17. Upload magic-byte validation');

  // 18. Cloudinary automatic voice clip cleanup (deletes only expired clips, preserves recent ones)
  const deletedBatches = [];
  const oldIso = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
  const freshIso = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const mockCloudApi = {
    async resources({ prefix }) {
      if (prefix === 'jgm_fieldforce/voice/') {
        return {
          resources: [
            { public_id: 'jgm_fieldforce/voice/old_clip_1', created_at: oldIso },
            { public_id: 'jgm_fieldforce/voice/fresh_clip_2', created_at: freshIso },
          ],
        };
      }
      return {
        resources: [
          { public_id: 'jgm_fieldforce/voice-broadcasts/old_bc_1', created_at: oldIso },
        ],
      };
    },
    async delete_resources(ids, opts) {
      deletedBatches.push({ ids, opts });
      return { deleted: {} };
    },
  };
  let dbCleared = 0;
  const mockMsgModel = {
    async updateMany() {
      dbCleared = 2;
      return { modifiedCount: 2 };
    },
  };
  const cleanupRes = await cleanupExpiredVoiceClips({
    retentionDays: 30,
    apiOverride: mockCloudApi,
    MessageModel: mockMsgModel,
  });
  assert.strictEqual(cleanupRes.deletedCount, 2, 'Must delete exactly the 2 expired voice clips');
  assert.strictEqual(cleanupRes.expiredMessages, 2);
  assert.strictEqual(dbCleared, 2);
  const allDeletedIds = deletedBatches.flatMap((b) => b.ids);
  assert(allDeletedIds.includes('jgm_fieldforce/voice/old_clip_1'));
  assert(allDeletedIds.includes('jgm_fieldforce/voice-broadcasts/old_bc_1'));
  assert(!allDeletedIds.includes('jgm_fieldforce/voice/fresh_clip_2'), 'Must NOT delete recent voice clips');
  assert.strictEqual(deletedBatches[0].opts.resource_type, 'video');
  console.log('[PASS] 18. Cloudinary automatic voice clip cleanup');

  // 19. Auth user cache hits, instant invalidation & newer-tokenVersion bypass
  clearAuthUserCache();
  const origFindById = User.findById;
  let authDbReads = 0;
  const cachedUserId = new mongoose.Types.ObjectId();
  let dbUserRecord = {
    _id: cachedUserId,
    name: 'Cached Agent',
    email: 'cached@jgm.in',
    phone: '9810000099',
    employeeCode: 'JGM-99',
    role: 'agent',
    guiderId: null,
    tokenVersion: 1,
    isActive: true,
  };
  User.findById = () => ({
    select() {
      return {
        async lean() {
          authDbReads += 1;
          return dbUserRecord ? { ...dbUserRecord } : null;
        },
      };
    },
  });
  try {
    const t1 = signToken(dbUserRecord);
    const runAuth = (tok) =>
      new Promise((resolve) => {
        const req = { headers: { authorization: `Bearer ${tok}` } };
        const res = {
          statusCode: 200,
          status(c) {
            this.statusCode = c;
            return this;
          },
          json(body) {
            resolve({ ok: false, status: this.statusCode, body });
          },
        };
        authenticate(req, res, (err) => resolve({ ok: !err, req, err }));
      });

    const r1 = await runAuth(t1);
    const r2 = await runAuth(t1);
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(authDbReads, 1, 'Second request must hit auth cache without DB query');

    // Instant invalidation after logout / admin deactivation
    dbUserRecord.tokenVersion = 2;
    invalidateAuthUserCache(cachedUserId);
    const r3 = await runAuth(t1);
    assert.strictEqual(r3.ok, false);
    assert.strictEqual(r3.status, 401, 'Revoked token must be rejected immediately after cache invalidation');
    assert.strictEqual(authDbReads, 2);

    // Newer tokenVersion bypasses stale cached version
    const t2 = signToken(dbUserRecord);
    const r4 = await runAuth(t2);
    assert.strictEqual(r4.ok, true);
  } finally {
    User.findById = origFindById;
    clearAuthUserCache();
  }
  console.log('[PASS] 19. Auth user cache hits, instant invalidation & tokenVersion bypass');

  // 20. Native CSV export escaping (zero xlsx load)
  const csvOut = rowsToCsv([
    { Name: 'A, "B"', Notes: 'Line1\nLine2', Km: 12.5 },
  ]);
  assert.strictEqual(csvOut, 'Name,Notes,Km\r\n"A, ""B""","Line1\nLine2",12.5\r\n');
  console.log('[PASS] 20. Native CSV export serialization');

  // 21. Telemetry stationary write suppression & empty-room Socket.io skip
  const optAgentId = new mongoose.Types.ObjectId();
  const optGuiderId = new mongoose.Types.ObjectId();
  const optAgent = {
    _id: optAgentId,
    id: optAgentId.toString(),
    name: 'Stationary Agent',
    email: 'stat@jgm.in',
    guiderId: optGuiderId.toString(),
  };
  const optT0 = Date.now() - 120000;
  telemetryEngine.activeAgents.clear();
  telemetryEngine.locationBuffer = [];
  telemetryEngine.dirtySummaries.clear();
  telemetryEngine.registerPunchIn(optAgent, {
    date: todayIST,
    punchIn: { time: new Date(optT0), lat: 28.61, lng: 77.21, accuracy: 10 },
    lastValidPoint: { lat: 28.61, lng: 77.21, timestamp: optT0, accuracy: 10 },
    liveDistanceMeters: 0,
    visitsCompleted: 0,
  });

  const emptyRoomEmits = [];
  const emptyRoomsIo = {
    sockets: { adapter: { rooms: new Map() } },
    to(room) {
      return {
        emit(event, payload) {
          emptyRoomEmits.push({ room, event, payload });
        },
      };
    },
  };

  // First stationary point queues initial summary, skips emit because no listeners in rooms
  await telemetryEngine.ingestBatch({
    agent: optAgent,
    io: emptyRoomsIo,
    points: [
      { lat: 28.61001, lng: 77.21, accuracy: 10, battery: 80, recordedAt: new Date(optT0 + 30000).toISOString() },
    ],
  });
  assert.strictEqual(emptyRoomEmits.length, 0, 'Must skip Socket.io emit when no watcher is connected');
  assert.strictEqual(telemetryEngine.dirtySummaries.size, 1);

  // Flush dirty summaries, then send unchanged stationary point -> must NOT re-dirty DailySummary
  telemetryEngine.dirtySummaries.clear();
  await telemetryEngine.ingestBatch({
    agent: optAgent,
    io: emptyRoomsIo,
    points: [
      { lat: 28.61002, lng: 77.21, accuracy: 10, battery: 80, recordedAt: new Date(optT0 + 60000).toISOString() },
    ],
  });
  assert.strictEqual(
    telemetryEngine.dirtySummaries.size,
    0,
    'Unchanged stationary batch must skip redundant DailySummary write'
  );
  console.log('[PASS] 21. Stationary summary suppression & empty-room Socket.io skip');

  // 22. Invalid calendar dates rejected in export & istDate helper (prevents 90-day OOM bypass)
  assert.strictEqual(isValidCalendarDateString('2026-02-28'), true);
  assert.strictEqual(isValidCalendarDateString('2026-02-30'), false);
  assert.strictEqual(isValidCalendarDateString('2026-99-99'), false);
  let exportRejected = false;
  try {
    await buildReportBuffer({ format: 'xlsx', startDate: '2020-01-01', endDate: '2026-99-99' });
  } catch (err) {
    exportRejected = err.statusCode === 400;
  }
  assert.strictEqual(exportRejected, true, 'Invalid calendar endDate must be rejected with 400');
  console.log('[PASS] 22. Calendar date validation blocks 90-day export OOM bypass');

  // 23. OSRM uses gaps=ignore and falls back when returned distance is implausibly low
  const origFetch23 = global.fetch;
  let capturedOsrmUrl = '';
  global.fetch = async (url) => {
    capturedOsrmUrl = url;
    return {
      ok: true,
      async json() {
        return {
          code: 'Ok',
          matchings: [{ distance: 100 }], // implausibly low vs 5000m live Haversine
          tracepoints: [{}, {}],
        };
      },
    };
  };
  try {
    const osrmTestRes = await computeRoadSnappedKm(
      [
        { lat: 28.61, lng: 77.21, accuracy: 10, recordedAt: new Date(Date.now() - 3600000).toISOString() },
        { lat: 28.65, lng: 77.21, accuracy: 10, recordedAt: new Date().toISOString() },
      ],
      5000
    );
    assert(capturedOsrmUrl.includes('gaps=ignore'), 'OSRM query must pass gaps=ignore');
    assert(!capturedOsrmUrl.includes('tidy=true'), 'OSRM query must not pass tidy=true');
    assert.strictEqual(osrmTestRes.mileageSource, 'haversine_fallback');
    assert.strictEqual(osrmTestRes.roadSnappedKm, 5);
  } finally {
    global.fetch = origFetch23;
  }
  console.log('[PASS] 23. OSRM gaps=ignore & implausibly-low distance fallback guard');

  // 24. Voice room same-room rejoin is idempotent and capacity check preserves current room
  const vrActor = { id: 'u-vr-1', name: 'VR Tester', role: 'admin', avatarUrl: '' };
  const j1 = voiceRooms.joinRoom('sock-vr-1', vrActor, voiceRooms.LOBBY_ROOM_ID, {});
  assert.strictEqual(j1.ok, true);
  assert.strictEqual(j1.rejoinedSameRoom, false);
  const j2 = voiceRooms.joinRoom('sock-vr-1', vrActor, voiceRooms.LOBBY_ROOM_ID, {});
  assert.strictEqual(j2.ok, true);
  assert.strictEqual(j2.rejoinedSameRoom, true);
  voiceRooms.leaveRoom('sock-vr-1');
  console.log('[PASS] 24. Voice room idempotent rejoin & capacity safety');

  // 25. Overnight punchOutAgents lock blocks ingestBatch even when agent is not in RAM
  const nonRamId = new mongoose.Types.ObjectId();
  telemetryEngine.activeAgents.delete(nonRamId.toString());
  telemetryEngine.beginPunchOut(nonRamId.toString());
  const blockedRes = await telemetryEngine.ingestBatch({
    agent: { _id: nonRamId, id: nonRamId.toString(), name: 'Punching Out', email: 'p@jgm.in', guiderId: null },
    io: mockIo,
    points: [{ lat: 28.61, lng: 77.21, accuracy: 10, recordedAt: new Date().toISOString() }],
  });
  assert.strictEqual(blockedRes.ignoredPostPunchOut, true);
  telemetryEngine.cancelPunchOut(nonRamId.toString());
  console.log('[PASS] 25. Dedicated punchingOutAgents lock works even without RAM entry');

  // 26. Web/mobile client role lock (agents app-only, admins & guiders web-only)
  assert.strictEqual(isRoleAllowedForClient('admin', 'web'), true);
  assert.strictEqual(isRoleAllowedForClient('guider', 'web'), true);
  assert.strictEqual(isRoleAllowedForClient('agent', 'web'), false);
  assert.strictEqual(isRoleAllowedForClient('agent', 'mobile'), true);
  assert.strictEqual(isRoleAllowedForClient('admin', 'mobile'), false);
  assert.strictEqual(isRoleAllowedForClient('guider', 'mobile'), false);
  assert.strictEqual(isRoleAllowedForClient('agent', undefined), false);
  assert.strictEqual(isRoleAllowedForClient('guider', 'ios'), false);

  const clientTestId = new mongoose.Types.ObjectId();
  const webGuiderToken = signToken(
    { _id: clientTestId, role: 'guider', guiderId: null, tokenVersion: 0 },
    'web'
  );
  assert.strictEqual(verifyToken(webGuiderToken).cl, 'web');
  const legacyToken = signToken({
    _id: clientTestId,
    role: 'guider',
    guiderId: null,
    tokenVersion: 0,
  });
  assert.strictEqual(verifyToken(legacyToken).cl, undefined);

  assert(getTokenClientError({ cl: 'mobile' }, 'guider'));
  assert(getTokenClientError({ cl: 'mobile' }, 'admin'));
  assert(getTokenClientError({ cl: 'web' }, 'agent'));
  assert(getTokenClientError({}, 'guider'));
  assert.strictEqual(getTokenClientError({ cl: 'web' }, 'guider'), null);
  assert.strictEqual(getTokenClientError({ cl: 'web' }, 'admin'), null);
  assert.strictEqual(getTokenClientError({ cl: 'mobile' }, 'agent'), null);
  assert.strictEqual(getTokenClientError({}, 'agent'), null);
  assert.strictEqual(getTokenClientError({}, 'admin'), null);

  clearAuthUserCache();
  const origFindById26 = User.findById;
  const guiderDbRecord = {
    _id: clientTestId,
    name: 'Web Guider',
    email: 'guider@jgm.in',
    phone: '9810000088',
    employeeCode: 'JGM-G8',
    role: 'guider',
    guiderId: null,
    tokenVersion: 1,
    isActive: true,
  };
  User.findById = () => ({
    select() {
      return {
        async lean() {
          return { ...guiderDbRecord };
        },
      };
    },
  });
  try {
    const runAuth26 = (tok) =>
      new Promise((resolve) => {
        const req = { headers: { authorization: `Bearer ${tok}` } };
        const res = {
          statusCode: 200,
          status(c) {
            this.statusCode = c;
            return this;
          },
          json(body) {
            resolve({ ok: false, status: this.statusCode, body });
          },
        };
        authenticate(req, res, (err) => resolve({ ok: !err, req, err }));
      });

    const mobileGuiderToken = signToken(guiderDbRecord, 'mobile');
    const blockedAuth = await runAuth26(mobileGuiderToken);
    assert.strictEqual(blockedAuth.ok, false);
    assert.strictEqual(blockedAuth.status, 401);
    assert.strictEqual(blockedAuth.body.code, 'CLIENT_NOT_ALLOWED');

    const validWebGuiderToken = signToken(guiderDbRecord, 'web');
    const allowedAuth = await runAuth26(validWebGuiderToken);
    assert.strictEqual(allowedAuth.ok, true);
    assert.strictEqual(allowedAuth.req.user.client, 'web');
  } finally {
    User.findById = origFindById26;
    clearAuthUserCache();
  }
  console.log('[PASS] 26. Web/mobile client role lock (agents app-only, admins & guiders web-only)');

  console.log('=== ALL 26 CORE, SECURITY, COST & RELIABILITY VERIFICATION TESTS PASSED ===');
}

runTests().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
