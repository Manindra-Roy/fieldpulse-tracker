/**
 * 40-Agent Concurrent Telemetry Load Simulator
 * Tests HTTP-In (/api/locations/batch) -> RAM -> Turf.js Geofences -> Socket.io Out
 *
 * Usage:
 *   node scripts/simulate40Agents.js
 *   SIM_API_URL=http://localhost:4000 SIM_TICKS=30 node scripts/simulate40Agents.js --punch-out
 */
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { connectDB } = require('../src/config/db');
const User = require('../src/models/User');

const API_URL = (process.env.SIM_API_URL || `http://localhost:${process.env.PORT || 4000}`).replace(
  /\/+$/,
  ''
);
const AGENT_COUNT = Number(process.env.SIM_AGENT_COUNT) || 40;
const TICK_INTERVAL_MS = Number(process.env.SIM_INTERVAL_MS) || 3000;
const TOTAL_TICKS = process.argv.includes('--continuous')
  ? Infinity
  : Number(process.env.SIM_TICKS) || 15;
const PUNCH_OUT_ON_FINISH = process.argv.includes('--punch-out');
const PASSWORD = process.env.SEED_DEFAULT_PASSWORD || 'Jgm@2026!';

// North & South NCR base clusters
const CLUSTERS = [
  { lat: 28.65, lng: 77.20 }, // North Delhi Territory
  { lat: 28.545, lng: 77.25 }, // South NCR Territory
];

async function httpJson(path, { method = 'GET', token, body } = {}) {
  const start = Date.now();
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const latencyMs = Date.now() - start;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`${method} ${path} failed (${res.status}): ${data.error || 'Unknown error'}`);
  }
  return { data, latencyMs };
}

async function ensureSimulatedUsers() {
  await connectDB();
  const passwordHash = await bcrypt.hash(PASSWORD, 10);

  let guiders = await User.find({ role: 'guider', isActive: true }).sort({ email: 1 }).lean();
  if (guiders.length === 0) {
    const g1 = await User.findOneAndUpdate(
      { email: 'guider1@jgmindustries.in' },
      {
        $set: {
          name: 'Rajesh Sharma (North Guider)',
          role: 'guider',
          isActive: true,
          passwordHash,
        },
      },
      { upsert: true, new: true }
    ).lean();
    const g2 = await User.findOneAndUpdate(
      { email: 'guider2@jgmindustries.in' },
      {
        $set: {
          name: 'Priya Verma (South Guider)',
          role: 'guider',
          isActive: true,
          passwordHash,
        },
      },
      { upsert: true, new: true }
    ).lean();
    guiders = [g1, g2];
  }

  const agents = [];
  for (let i = 1; i <= AGENT_COUNT; i += 1) {
    const num = String(i).padStart(2, '0');
    const guider = guiders[(i - 1) % guiders.length];
    const cluster = CLUSTERS[(i - 1) % CLUSTERS.length];

    const email = `sim.agent${num}@jgmindustries.in`;
    await User.findOneAndUpdate(
      { email },
      {
        $set: {
          name: `Sim Agent ${num}`,
          phone: `+91-99000000${num}`,
          employeeCode: `JGM-SIM-${num}`,
          role: 'agent',
          guiderId: guider._id,
          isActive: true,
          passwordHash,
        },
      },
      { upsert: true, new: true }
    );

    // Deliberately position agents 38-40 near territory edge so they trigger geofence breach alerts
    const offsetLat = i >= 38 ? 0.08 : (Math.random() - 0.5) * 0.04;
    const offsetLng = i >= 38 ? 0.08 : (Math.random() - 0.5) * 0.04;

    agents.push({
      index: i,
      email,
      lat: cluster.lat + offsetLat,
      lng: cluster.lng + offsetLng,
      headingRad: Math.random() * Math.PI * 2,
      speedKmh: 18 + Math.random() * 24,
      battery: 65 + Math.floor(Math.random() * 35),
      lastSentTs: 0,
      token: null,
    });
  }

  await mongoose.connection.close();
  return agents;
}

function advancePosition(agent, dtSec) {
  // Slight heading wander
  agent.headingRad += (Math.random() - 0.5) * 0.45;
  const distMeters = (agent.speedKmh / 3.6) * dtSec;
  const dLat = (distMeters * Math.cos(agent.headingRad)) / 111320;
  const dLng =
    (distMeters * Math.sin(agent.headingRad)) /
    (111320 * Math.cos((agent.lat * Math.PI) / 180));

  agent.lat += dLat;
  agent.lng += dLng;
  agent.battery = Math.max(12, agent.battery - (Math.random() < 0.2 ? 1 : 0));
}

async function runSimulation() {
  if (process.env.NODE_ENV === 'production' && !process.argv.includes('--allow-production-sim')) {
    throw new Error(
      'Refusing to run 40-agent simulator in production. Pass --allow-production-sim only on an isolated staging DB.'
    );
  }
  console.log(`\n[Simulator] Preparing ${AGENT_COUNT} simulated field agents for ${API_URL}...`);
  const agents = await ensureSimulatedUsers();

  // Verify server health first
  const health = await httpJson('/health');
  console.log(`[Simulator] Server healthy: status=${health.data.status}`);

  // Login & Punch-In simulated agents (batched slightly to respect loginLimiter on single IP)
  console.log(`[Simulator] Logging in and punching in ${agents.length} agents...`);
  for (let i = 0; i < agents.length; i += 10) {
    const chunk = agents.slice(i, i + 10);
    await Promise.all(
      chunk.map(async (ag) => {
        const loginRes = await httpJson('/api/auth/login', {
          method: 'POST',
          body: { email: ag.email, password: PASSWORD, client: 'mobile' },
        });
        ag.token = loginRes.data.token;

        await httpJson('/api/attendance/punch-in', {
          method: 'POST',
          token: ag.token,
          body: {
            lat: ag.lat,
            lng: ag.lng,
            accuracy: 10,
            battery: ag.battery,
            address: 'Simulated NCR Field Start',
          },
        });
        ag.lastSentTs = Date.now();
      })
    );
  }

  console.log(
    `[Simulator] All ${agents.length} agents punched in! Starting telemetry loop (${
      TOTAL_TICKS === Infinity ? 'continuous' : `${TOTAL_TICKS} ticks`
    } @ ${TICK_INTERVAL_MS}ms)...\n`
  );

  let stopRequested = false;
  process.on('SIGINT', () => {
    console.log('\n[Simulator] SIGINT received, stopping loop...');
    stopRequested = true;
  });

  for (let tick = 1; tick <= TOTAL_TICKS && !stopRequested; tick += 1) {
    const tickStart = Date.now();
    let totalAccepted = 0;
    let totalDedup = 0;
    let totalBreaches = 0;
    let totalLatency = 0;
    let failures = 0;

    await Promise.all(
      agents.map(async (ag) => {
        try {
          const baseTs = Math.max(Date.now(), ag.lastSentTs + 1000);
          const points = [];

          // Include 1 intentional duplicate point from previous tick to test dedup engine
          if (tick > 1) {
            points.push({
              lat: ag.lat,
              lng: ag.lng,
              accuracy: 12,
              speedKmh: ag.speedKmh,
              battery: ag.battery,
              recordedAt: new Date(ag.lastSentTs).toISOString(),
            });
          }

          // Generate 3 realistic ordered points (shuffled slightly to verify server sorting)
          for (let step = 1; step <= 3; step += 1) {
            advancePosition(ag, 3);
            points.push({
              lat: Number(ag.lat.toFixed(6)),
              lng: Number(ag.lng.toFixed(6)),
              accuracy: 8 + Math.round(Math.random() * 14),
              speedKmh: Number(ag.speedKmh.toFixed(1)),
              heading: Math.round(((ag.headingRad * 180) / Math.PI + 360) % 360),
              battery: ag.battery,
              recordedAt: new Date(baseTs + step * 3000).toISOString(),
            });
          }
          ag.lastSentTs = baseTs + 9000;

          // Shuffle payload to verify server-side ascending sort
          points.reverse();

          const { data, latencyMs } = await httpJson('/api/locations/batch', {
            method: 'POST',
            token: ag.token,
            body: { points },
          });

          totalAccepted += data.accepted || 0;
          totalDedup += data.deduplicated || 0;
          totalBreaches += (data.breachAlerts || []).length;
          totalLatency += latencyMs;
        } catch (err) {
          failures += 1;
          console.error(`[Sim Agent ${ag.index}] Batch error:`, err.message);
        }
      })
    );

    const avgLatency = Math.round(totalLatency / Math.max(1, agents.length - failures));
    console.log(
      `[Tick ${String(tick).padStart(2, '0')}] 40 batches sent in ${Date.now() - tickStart}ms | ` +
        `avgLatency=${avgLatency}ms | accepted=${totalAccepted} | dedup=${totalDedup} | ` +
        `breaches=${totalBreaches} | failures=${failures}`
    );

    if (tick < TOTAL_TICKS && !stopRequested) {
      await new Promise((r) => setTimeout(r, TICK_INTERVAL_MS));
    }
  }

  if (PUNCH_OUT_ON_FINISH) {
    console.log(`\n[Simulator] Punching out ${agents.length} agents (exercising OSRM + fallback)...`);
    await Promise.all(
      agents.map((ag) =>
        httpJson('/api/attendance/punch-out', {
          method: 'POST',
          token: ag.token,
          body: { lat: ag.lat, lng: ag.lng, accuracy: 12, battery: ag.battery },
        }).catch((err) => console.warn(`[Sim Agent ${ag.index}] Punch-out warning:`, err.message))
      )
    );
  }

  const finalHealth = await httpJson('/health');
  console.log('\n[Simulator] Final Server Health:', finalHealth.data);
  console.log('[Simulator] Done.\n');
}

runSimulation().catch((err) => {
  console.error('[Simulator] Fatal error:', err);
  process.exit(1);
});
