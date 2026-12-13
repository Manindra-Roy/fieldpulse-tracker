const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const fs = require('fs');
const http = require('http');
const net = require('net');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const { Server: SocketIOServer } = require('socket.io');

const { connectDB } = require('./config/db');
const { initFirebase } = require('./config/firebase');
const {
  isCloudinaryConfigured,
  cleanupExpiredVoiceClips,
  startVoiceCleanupScheduler,
  stopVoiceCleanupScheduler,
} = require('./config/cloudinary');
const { telemetryEngine } = require('./services/telemetryEngine');
const { isRealOtpProviderConfigured } = require('./services/otpService');
const { attachSocketHandlers } = require('./sockets/socketHandler');
const { getISTDateString } = require('./utils/istDate');
const { authenticate, authorize, validateJwtSecretOnBoot, verifyToken } = require('./middleware/auth');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

// Route modules
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const attendanceRoutes = require('./routes/attendance');
const locationRoutes = require('./routes/locations');
const pinRoutes = require('./routes/pins');
const geofenceRoutes = require('./routes/geofences');
const messageRoutes = require('./routes/messages');
const reportRoutes = require('./routes/reports');
const settingsRoutes = require('./routes/settings');

const PORT = Number(process.env.PORT) || 4000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const DASHBOARD_DIST_DIR = path.resolve(__dirname, '../../dashboard/dist');
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const DEFAULT_APK_PATH = path.resolve(PUBLIC_DIR, 'jgm-agent.apk');

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function stripMongoOperators(value, depth = 0) {
  if (depth > 20) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripMongoOperators(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith('$') || key.includes('.') || BLOCKED_KEYS.has(key)) continue;
      clean[key] = stripMongoOperators(val, depth + 1);
    }
    return clean;
  }
  return value;
}

function buildConnectSrc() {
  const publicUrl = (process.env.PUBLIC_URL || 'https://track.jgmindustries.in').replace(/\/+$/, '');
  const wsUrl = publicUrl.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  const sources = new Set([
    "'self'",
    publicUrl,
    wsUrl,
    'https://track.jgmindustries.in',
    'wss://track.jgmindustries.in',
    'https://tile.openstreetmap.org',
    'https://*.tile.openstreetmap.org',
    'https://router.project-osrm.org',
  ]);
  if (!IS_PRODUCTION) {
    sources.add('ws:');
    sources.add('wss:');
    sources.add('http://localhost:*');
    sources.add('http://127.0.0.1:*');
  }
  return Array.from(sources);
}

function buildAllowedOrigins() {
  const configured = (process.env.CORS_ORIGINS || 'https://track.jgmindustries.in')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (!configured.includes('https://track.jgmindustries.in')) {
    configured.push('https://track.jgmindustries.in');
  }
  return configured;
}

const allowedOrigins = buildAllowedOrigins();

const corsOptions = {
  origin(origin, callback) {
    // Allow same-origin, curl, mobile native clients (no Origin header)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    const err = new Error(`Origin not allowed by CORS: ${origin}`);
    err.statusCode = 403;
    return callback(err);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: corsOptions,
  pingTimeout: 25000,
  pingInterval: 45000, // 45s keepalive saves ~33% idle wakeups & mobile battery
  maxHttpBufferSize: 1e5, // 100 KB max socket frame (protects RAM)
  perMessageDeflate: false, // saves ~100 KB RAM per connected socket
});

const rawTrustProxy = process.env.TRUST_PROXY_HOPS;
const trustProxyHops =
  rawTrustProxy !== undefined && String(rawTrustProxy).trim() !== ''
    ? Number(rawTrustProxy)
    : NaN;
app.set('trust proxy', Number.isFinite(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : 1);
app.set('io', io);

// Security headers with strict CSP (no unsafe-inline scripts; OpenStreetMap & Cloudinary allowlisted)
app.use(
  helmet({
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'"],
        connectSrc: buildConnectSrc(),
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://tile.openstreetmap.org',
          'https://*.tile.openstreetmap.org',
          'https://res.cloudinary.com',
        ],
        mediaSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://res.cloudinary.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        scriptSrc: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(cors(corsOptions));
app.use(
  compression({
    threshold: 1024,
    filter(req, res) {
      // Skip already-compressed binaries (Android APK ZIP, images, audio) to save CPU
      if (req.path === '/download') return false;
      const contentType = res.getHeader('Content-Type') || '';
      if (/application\/vnd\.android\.package-archive|image\/|audio\/|video\//i.test(String(contentType))) {
        return false;
      }
      return compression.filter(req, res);
    },
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Sanitize query strings and JSON bodies against MongoDB operator injection ($ne, $gt, etc.)
app.use((req, _res, next) => {
  if (req.query && typeof req.query === 'object') {
    req.query = stripMongoOperators(req.query);
  }
  if (req.body && typeof req.body === 'object') {
    req.body = stripMongoOperators(req.body);
  }
  return next();
});

function expandIpv6(rawIpv6) {
  const clean = rawIpv6.split('%')[0].toLowerCase();
  const [headPart, tailPart] = clean.split('::');
  const parseGroupList = (str) => {
    if (!str) return [];
    const tokens = str.split(':').filter((t) => t.length > 0);
    const out = [];
    for (const tok of tokens) {
      if (tok.includes('.')) {
        const octets = tok.split('.').map((o) => Number(o));
        if (octets.length === 4 && octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
          out.push(((octets[0] << 8) | octets[1]).toString(16).padStart(4, '0'));
          out.push(((octets[2] << 8) | octets[3]).toString(16).padStart(4, '0'));
          continue;
        }
      }
      out.push(tok.padStart(4, '0'));
    }
    return out;
  };

  if (tailPart === undefined) {
    return parseGroupList(headPart);
  }
  const head = parseGroupList(headPart);
  const tail = parseGroupList(tailPart);
  const missing = Math.max(0, 8 - head.length - tail.length);
  return [...head, ...Array(missing).fill('0000'), ...tail];
}

// Normalize IPv6 to /64 subnet so single-host address rotation cannot bypass IP rate limits
function normalizeIpForRateLimit(rawIp) {
  const ip = String(rawIp || '').trim().replace(/^::ffff:/i, '');
  if (!ip) return 'unknown';
  if (net.isIPv6(ip)) {
    const groups = expandIpv6(ip);
    if (groups.length >= 4) {
      return `${groups.slice(0, 4).join(':')}::/64`;
    }
    return `${ip.toLowerCase().split(':').slice(0, 4).join(':')}::/64`;
  }
  return ip;
}

// Only trust CF-Connecting-IP when explicitly deployed behind a locked Cloudflare origin
const TRUST_CLOUDFLARE_PROXY = process.env.TRUST_CLOUDFLARE_PROXY === 'true';

function getRateLimitClientIp(req) {
  if (TRUST_CLOUDFLARE_PROXY) {
    const cfIp = String(req.headers['cf-connecting-ip'] || '').trim();
    if (cfIp && net.isIP(cfIp)) return normalizeIpForRateLimit(cfIp);
  }
  return normalizeIpForRateLimit(req.ip || req.socket?.remoteAddress || 'unknown');
}

function getUserOrIpRateLimitKey(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        const payload = verifyToken(token);
        if (payload?.sub) {
          return `user:${payload.sub}`;
        }
      } catch {
        // Invalid/expired token falls back to client IP bucket
      }
    }
  }
  return `ip:${getRateLimitClientIp(req)}`;
}

const ipOnlyKeyGenerator = (req) => `ip:${getRateLimitClientIp(req)}`;

// Layered rate limiters
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipOnlyKeyGenerator,
  message: { error: 'Too many authentication attempts. Please wait 15 minutes and try again.' },
});

const loginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return email ? `email:${email}` : ipOnlyKeyGenerator(req);
  },
  message: { error: 'Too many login attempts for this account. Please wait 15 minutes and try again.' },
});

const changePasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getUserOrIpRateLimitKey,
  message: { error: 'Too many password change attempts. Please wait 15 minutes and try again.' },
});

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getUserOrIpRateLimitKey,
  message: { error: 'Too many media upload requests. Please wait a few minutes and try again.' },
});

// Per-user cap on sending text messages (POST /api/messages only)
const messageSendLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getUserOrIpRateLimitKey,
  skip: (req) => req.method !== 'POST',
  message: { error: 'You are sending messages too fast. Please slow down.' },
});

const otpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipOnlyKeyGenerator,
  message: { error: 'Too many OTP requests from this IP. Please wait and try again.' },
});

const otpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipOnlyKeyGenerator,
  message: { error: 'Too many OTP verification attempts. Please wait and try again.' },
});

const exportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getUserOrIpRateLimitKey,
  message: { error: 'Too many report export requests. Please wait a few minutes.' },
});

const downloadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipOnlyKeyGenerator,
  message: { error: 'Too many APK download requests. Please try again shortly.' },
});

const telemetryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getUserOrIpRateLimitKey,
  message: { error: 'Telemetry batch rate limit exceeded.' },
});

const API_LIMITER_SKIP_PATHS = new Set([
  '/locations/batch',
  '/auth/login',
  '/auth/otp/request',
  '/auth/otp/verify',
  '/auth/change-password',
]);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1200,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: getUserOrIpRateLimitKey,
  skip: (req) => API_LIMITER_SKIP_PATHS.has(req.path),
  message: { error: 'Too many API requests. Please slow down and try again.' },
});

// Minimal Public Health Check Endpoint (GET /health) for Railway/uptime probes
app.get('/health', (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  return res.status(dbReady ? 200 : 503).json({
    status: dbReady ? 'ok' : 'degraded',
    service: 'jgm-one-tracker',
    timestamp: new Date().toISOString(),
  });
});

let cachedLocalApkSize = null;
function getLocalApkSizeBytes() {
  if (cachedLocalApkSize !== null) return cachedLocalApkSize;
  try {
    if (fs.existsSync(DEFAULT_APK_PATH)) {
      cachedLocalApkSize = fs.statSync(DEFAULT_APK_PATH).size;
      return cachedLocalApkSize;
    }
  } catch {
    // ignore stat error
  }
  return null;
}

const DEFAULT_APK_VERSION_CODE = 24;
const DEFAULT_APK_SIZE_BYTES = 44485266;
const DEFAULT_APK_SHA256 = '2e89f06d51a8aad548d47f86d5a51bffded51c38c2c201e618d6cca4b2d66cdd';
const DEFAULT_HIGHLIGHTS = [
  'Smart in-app updater with live download progress & SHA-256 integrity check',
  'Improved GPS anti-drift tracking, OSRM fallback & shift sync reliability',
  'Enhanced Team Radio voice quality & background location privacy disclosure',
];

function buildAppVersionPayload() {
  const publicUrl = (process.env.PUBLIC_URL || 'https://track.jgmindustries.in').replace(/\/+$/, '');
  const latestVersion = (process.env.LATEST_APP_VERSION || '2.0.0').trim();
  const parsedLatestCode = Number(process.env.LATEST_APP_VERSION_CODE);
  const latestVersionCode =
    Number.isFinite(parsedLatestCode) && parsedLatestCode > 0 ? Math.floor(parsedLatestCode) : 24;
  const parsedMinCode = Number(process.env.MIN_APP_VERSION_CODE);
  const minVersionCode =
    Number.isFinite(parsedMinCode) && parsedMinCode >= 0 ? Math.floor(parsedMinCode) : 0;
  const customReleaseNotes = (process.env.APP_UPDATE_NOTES || '').trim();
  const releaseNotes =
    customReleaseNotes ||
    'Final Launch v2.0.0: Smart in-app updater with live progress & SHA-256 verification, enhanced GPS & voice reliability, and Play Store privacy compliance.';

  const rawPriority = (process.env.APP_UPDATE_PRIORITY || '').trim().toLowerCase();
  const priority = ['optional', 'recommended', 'mandatory'].includes(rawPriority)
    ? rawPriority
    : minVersionCode > 0
      ? 'recommended'
      : 'optional';

  const rawHighlights = (process.env.APP_UPDATE_HIGHLIGHTS || '').trim();
  const parsedHighlights = rawHighlights
    ? rawHighlights
        .split(/\||\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
  const highlights =
    parsedHighlights.length > 0
      ? parsedHighlights
      : customReleaseNotes
        ? [releaseNotes]
        : DEFAULT_HIGHLIGHTS;

  const releaseDate = (process.env.APP_RELEASE_DATE || '').trim() || null;

  const parsedApkSize = Number(process.env.APP_APK_SIZE_BYTES);
  const apkSizeBytes =
    Number.isFinite(parsedApkSize) && parsedApkSize > 0
      ? Math.floor(parsedApkSize)
      : getLocalApkSizeBytes() ||
        (latestVersionCode === DEFAULT_APK_VERSION_CODE ? DEFAULT_APK_SIZE_BYTES : null);

  const rawSha = (process.env.APP_APK_SHA256 || '').trim().toLowerCase();
  const apkSha256 = rawSha
    ? /^[a-f0-9]{64}$/.test(rawSha)
      ? rawSha
      : null
    : latestVersionCode === DEFAULT_APK_VERSION_CODE
      ? DEFAULT_APK_SHA256
      : null;

  const parsedRollout = Number(process.env.APP_UPDATE_ROLLOUT_PERCENT);
  const rolloutPercent =
    Number.isFinite(parsedRollout) && parsedRollout >= 1
      ? Math.min(100, Math.floor(parsedRollout))
      : 100;

  const playStoreUrl = (
    process.env.PLAY_STORE_URL ||
    'https://play.google.com/store/apps/details?id=in.jgmindustries.fieldforce'
  ).trim();

  return {
    platform: 'android',
    latestVersion,
    latestVersionCode,
    minVersionCode,
    priority,
    releaseNotes,
    highlights,
    releaseDate,
    apkSizeBytes,
    apkSha256,
    rolloutPercent,
    downloadUrl: `${publicUrl}/download`,
    playStoreUrl,
  };
}

app.set('buildAppVersionPayload', buildAppVersionPayload);

// Public Lightweight Android App Version Check Endpoint (GET /api/app/version) — zero DB calls
app.get('/api/app/version', apiLimiter, (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.json(buildAppVersionPayload());
});

// Signed Android APK Distribution Endpoint (GET /download) per AGENTS.md Rule 5
app.get('/download', downloadLimiter, (req, res) => {
  const externalApkUrl = (process.env.APK_DOWNLOAD_URL || '').trim();
  const validExternalPattern = IS_PRODUCTION ? /^https:\/\//i : /^https?:\/\//i;
  if (externalApkUrl && validExternalPattern.test(externalApkUrl)) {
    return res.redirect(302, externalApkUrl);
  }

  const candidatePath = process.env.APK_FILE_PATH
    ? path.resolve(__dirname, '..', process.env.APK_FILE_PATH)
    : DEFAULT_APK_PATH;
  const apkPath =
    candidatePath.startsWith(PUBLIC_DIR + path.sep) || candidatePath === DEFAULT_APK_PATH
      ? candidatePath
      : DEFAULT_APK_PATH;

  if (!fs.existsSync(apkPath)) {
    return res.status(404).json({
      error: 'Android APK is not available yet.',
    });
  }

  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', 'attachment; filename="jgm-agent.apk"');
  res.setHeader('Cache-Control', 'public, max-age=300');
  return res.sendFile(apkPath);
});

// Mount REST API Routes with layered rate limiters
app.use('/api', apiLimiter);
app.use('/api/auth/login', loginLimiter, loginEmailLimiter);
app.use('/api/auth/otp/request', otpRequestLimiter);
app.use('/api/auth/otp/verify', otpVerifyLimiter);
app.use('/api/auth/change-password', changePasswordLimiter);
app.use('/api/auth/avatar', uploadLimiter);
app.use('/api/pins/:id/check-in', uploadLimiter);
app.use('/api/messages', messageSendLimiter);
app.use('/api/messages/voice', uploadLimiter);
app.use('/api/messages/voice-broadcast', uploadLimiter);
app.use('/api/locations/batch', telemetryLimiter);
app.use('/api/reports/export', exportLimiter);

// Detailed Diagnostics (Admin-only, behind apiLimiter)
app.get('/api/health/details', authenticate, authorize('admin'), (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  const mem = process.memoryUsage();
  return res.status(dbReady ? 200 : 503).json({
    status: dbReady ? 'ok' : 'degraded',
    service: 'jgm-one-tracker',
    domain: process.env.PUBLIC_URL || 'https://track.jgmindustries.in',
    istDate: getISTDateString(),
    uptimeSeconds: Math.round(process.uptime()),
    memoryMb: {
      rss: Math.round(mem.rss / 1048576),
      heapUsed: Math.round(mem.heapUsed / 1048576),
    },
    dbState: mongoose.connection.readyState,
    telemetry: telemetryEngine.getStats(),
    timestamp: new Date().toISOString(),
  });
});

// Admin-only on-demand Cloudinary voice cleanup trigger (behind apiLimiter)
app.post('/api/health/cleanup-voice', authenticate, authorize('admin'), async (req, res, next) => {
  try {
    const result = await cleanupExpiredVoiceClips();
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/locations', locationRoutes);
app.use('/api/pins', pinRoutes);
app.use('/api/geofences', geofenceRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/settings', settingsRoutes);

// API 404 handler (before SPA fallback)
app.use('/api', notFoundHandler);

function escapeHtmlText(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getPrivacyContactEmail() {
  return escapeHtmlText((process.env.PRIVACY_CONTACT_EMAIL || 'jgmindustriesofficial@gmail.com').trim());
}

// Public Google Play Store Compliance Pages (/privacy and /account-deletion)
app.get('/privacy', (req, res) => {
  const contactEmail = getPrivacyContactEmail();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>JGM ONE — Privacy Policy</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px 16px; line-height: 1.6; }
    main { max-width: 760px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; }
    h1 { margin: 0 0 6px; font-size: 24px; color: #0f172a; }
    h2 { margin: 24px 0 8px; font-size: 17px; color: #15803d; }
    p, li { font-size: 14.5px; color: #334155; }
    ul { padding-left: 20px; }
    .meta { font-size: 12.5px; color: #64748b; margin-bottom: 18px; }
    a { color: #16a34a; font-weight: 600; }
  </style>
</head>
<body>
  <main>
    <h1>JGM ONE Privacy Policy</h1>
    <p class="meta">JGM Industries · Enterprise Field Operations &amp; Workforce Tracking · Updated December 2026</p>
    <p>JGM ONE (package <code>in.jgmindustries.fieldforce</code>) is an authorized enterprise workforce application for JGM Industries field teams, guiders, and operations administrators.</p>

    <h2>1. Information We Collect</h2>
    <ul>
      <li><strong>Workforce Profile:</strong> Name, work email, mobile number, employee code, assigned team guider, and optional profile avatar provided by your administrator or updated in your profile.</li>
      <li><strong>Foreground &amp; Background Location Data:</strong> Precise GPS coordinates, accuracy, speed, heading, and device battery level are collected <strong>only during active shifts</strong> (from Punch-In until Punch-Out), including when the app is in the background or screen is locked, to support live route tracking, territory geofence alerts, geo-verified check-ins, and road-snapped mileage calculation. Location tracking stops immediately upon Punch-Out.</li>
      <li><strong>Camera Photos:</strong> Live camera photographs captured during dealer/site check-ins and optional profile avatar uploads.</li>
      <li><strong>Microphone Audio:</strong> Push-to-Talk voice clips and real-time Team Voice channel audio initiated explicitly by the user.</li>
      <li><strong>Device Push Token:</strong> Firebase Cloud Messaging (FCM) token used solely to deliver dispatched pin alerts and team chat notifications.</li>
    </ul>

    <h2>2. Data Sharing &amp; Third-Party Services</h2>
    <p>JGM ONE contains <strong>no advertising SDKs</strong> and never sells or rents employee data. Operational data is processed strictly through infrastructure providers used to operate JGM ONE: MongoDB Atlas (database), Cloudinary (check-in photo &amp; voice note hosting), Firebase Cloud Messaging (push alerts), and OSRM (road-snapped shift mileage calculation).</p>

    <h2>3. Data Retention &amp; Security</h2>
    <ul>
      <li>All traffic between the mobile app, web dashboard, and API server is encrypted in transit via HTTPS/TLS.</li>
      <li>Raw GPS breadcrumbs (<code>location_logs</code>) automatically expire and delete after <strong>60 days</strong>.</li>
      <li>Chat messages and voice notes automatically expire and delete after <strong>90 days</strong> (with Cloudinary voice clips purged after 30 days).</li>
    </ul>

    <h2>4. Account &amp; Data Deletion</h2>
    <p>Employees can request account deactivation and deletion of personal profile data at any time. See our <a href="/account-deletion">Account Deletion Policy</a> or email <a href="mailto:${contactEmail}">${contactEmail}</a>.</p>
  </main>
</body>
</html>`);
});

app.get('/account-deletion', (req, res) => {
  const contactEmail = getPrivacyContactEmail();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>JGM ONE — Account &amp; Data Deletion</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px 16px; line-height: 1.6; }
    main { max-width: 720px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; }
    h1 { margin: 0 0 8px; font-size: 24px; color: #0f172a; }
    h2 { margin: 22px 0 8px; font-size: 17px; color: #15803d; }
    p, li { font-size: 14.5px; color: #334155; }
    ul { padding-left: 20px; }
    a { color: #16a34a; font-weight: 600; }
  </style>
</head>
<body>
  <main>
    <h1>JGM ONE Account &amp; Data Deletion</h1>
    <p>Because JGM ONE accounts are provisioned for authorized JGM Industries field personnel, account deactivation and data removal are handled through your JGM Industries Operations Administrator.</p>

    <h2>How to Request Deletion</h2>
    <ul>
      <li>Send a request from your registered work email (or include your employee code and phone number) to <a href="mailto:${contactEmail}">${contactEmail}</a>, or contact your JGM Operations Admin directly.</li>
      <li>Upon verification, your account is deactivated immediately, active sessions and push tokens are revoked, and personal profile fields are removed within 7 business days.</li>
    </ul>

    <h2>Automated Retention Limits</h2>
    <p>GPS location logs automatically purge after 60 days, and team chat messages automatically purge after 90 days. Statutory shift attendance summaries may be retained where required for payroll or regulatory compliance. Return to the <a href="/privacy">Privacy Policy</a>.</p>
  </main>
</body>
</html>`);
});

// Self-hosted Leaflet assets for Mobile MapScreen WebView (eliminates unpkg.com runtime dependency)
const LEAFLET_PUBLIC_DIR = path.resolve(PUBLIC_DIR, 'leaflet');
if (fs.existsSync(LEAFLET_PUBLIC_DIR)) {
  app.use(
    '/leaflet',
    express.static(LEAFLET_PUBLIC_DIR, {
      maxAge: '30d',
      immutable: true,
    })
  );
}

// Serve built React dashboard at / (Single-Service Railway Deployment)
if (fs.existsSync(DASHBOARD_DIST_DIR)) {
  // Long-term immutable caching for Vite content-hashed assets (cuts Railway egress ~95%)
  app.use(
    '/assets',
    express.static(path.join(DASHBOARD_DIST_DIR, 'assets'), {
      maxAge: '365d',
      immutable: true,
    })
  );
  app.use(
    express.static(DASHBOARD_DIST_DIR, {
      maxAge: '1h',
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );
  app.get('*', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(path.join(DASHBOARD_DIST_DIR, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    return res.json({
      service: 'JGM ONE API',
      status: 'running',
      note: 'Dashboard build not found at /dashboard/dist. Run npm run build from repository root.',
      health: '/health',
      download: '/download',
    });
  });
}

// Global error handler
app.use(errorHandler);

// Attach Socket.io rooms & event listeners
attachSocketHandlers(io);

let shuttingDown = false;

async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[Server] Received ${signal}. Stopping intake and flushing telemetry buffers...`);

  // Safety timeout
  setTimeout(() => {
    console.error('[Server] Forced exit after graceful shutdown timeout.');
    process.exit(1);
  }, 10000).unref();

  telemetryEngine.stopFlushLoop();
  stopVoiceCleanupScheduler();

  // Stop accepting new HTTP & Socket.io traffic without letting keep-alive sockets starve telemetry flush
  if (typeof server.closeIdleConnections === 'function') {
    server.closeIdleConnections();
  }
  await Promise.race([
    new Promise((resolve) => {
      io.close(() => resolve());
    }),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }

  try {
    const flushResult = await telemetryEngine.flushBuffers();
    if (flushResult?.hadError) {
      console.error('[Server] Final telemetry flush encountered errors; some buffered records may not have persisted.');
    } else {
      console.log('[Server] Final telemetry flush complete.');
    }
  } catch (err) {
    console.error('[Server] Final flush failed:', err.message);
  }

  try {
    await mongoose.connection.close();
    console.log('[Server] MongoDB connection closed. Exiting cleanly.');
  } catch (err) {
    console.error('[Server] Error closing MongoDB:', err.message);
  }
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  console.error('[Server] Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[Server] Uncaught exception:', err);
  gracefulShutdown('UNCAUGHT_EXCEPTION');
});

async function start() {
  try {
    validateJwtSecretOnBoot();
    if (IS_PRODUCTION) {
      if (!isRealOtpProviderConfigured()) {
        console.warn('[Security] SMS_PROVIDER is not configured; OTP login endpoints will fail closed (503).');
      }
      if (!isCloudinaryConfigured) {
        console.warn('[Security] Cloudinary credentials are missing; photo/voice uploads will fail closed (503).');
      }
      const externalApk = (process.env.APK_DOWNLOAD_URL || '').trim();
      const hasValidApkUrl = /^https:\/\//i.test(externalApk);
      if (!hasValidApkUrl && !fs.existsSync(DEFAULT_APK_PATH)) {
        console.warn(
          '[Server] WARNING: Neither HTTPS APK_DOWNLOAD_URL nor local jgm-agent.apk is configured; GET /download will return 404.'
        );
      }
    }
    await connectDB();
    initFirebase();
    await telemetryEngine.hydrateFromDB();
    telemetryEngine.startFlushLoop();
    startVoiceCleanupScheduler();

    server.listen(PORT, () => {
      console.log(
        `[Server] JGM ONE listening on port ${PORT} (IST Date: ${getISTDateString()})`
      );
      if (fs.existsSync(DASHBOARD_DIST_DIR)) {
        console.log(`[Server] Serving dashboard static assets from ${DASHBOARD_DIST_DIR}`);
      }
    });
  } catch (err) {
    console.error('[Server] Failed to boot:', err);
    process.exit(1);
  }
}

if (require.main === module) {
  start();
}

module.exports = { app, server, io, normalizeIpForRateLimit, buildAppVersionPayload };
