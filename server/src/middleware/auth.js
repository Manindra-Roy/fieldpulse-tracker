const jwt = require('jsonwebtoken');
const User = require('../models/User');

function parseNonNegativeInt(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

const AUTH_CACHE_TTL_MS = parseNonNegativeInt(process.env.AUTH_CACHE_TTL_MS, 60000);
const MAX_AUTH_CACHE_SIZE = 1000;
const USER_AUTH_SELECT = 'name email phone employeeCode avatarUrl role guiderId tokenVersion isActive';

const CLIENT_ALLOWED_ROLES = { web: ['admin', 'guider'], mobile: ['agent'] };
const CLIENT_ACCESS_ERRORS = {
  web: 'Field Agent accounts can only sign in on the JGM ONE Android app. Download it at https://track.jgmindustries.in/download.',
  mobile: 'The JGM ONE Android app is for Field Agents only. Admins and Guiders sign in on the web dashboard at https://track.jgmindustries.in.',
};

function normalizeClient(client) {
  return client === 'web' || client === 'mobile' ? client : null;
}

function isRoleAllowedForClient(role, client) {
  const c = normalizeClient(client);
  return Boolean(c && CLIENT_ALLOWED_ROLES[c].includes(role));
}

function getClientAccessError(client) {
  return CLIENT_ACCESS_ERRORS[normalizeClient(client)] || 'Unsupported client.';
}

// Returns an error string when the token's client may not be used by this role, else null.
function getTokenClientError(payload, role) {
  const cl = normalizeClient(payload && payload.cl);
  if (cl) return isRoleAllowedForClient(role, cl) ? null : getClientAccessError(cl);
  // Legacy tokens (issued before the `cl` claim): admin was already web-only and agent mobile-only.
  // A guider could be on either, so make guiders sign in again.
  if (role === 'guider') return 'Session expired. Please sign in again.';
  return null;
}

// Bounded short-TTL auth user cache: Map<userId, { user, expiresAt }>
const authUserCache = new Map();

function getCachedAuthUser(userId) {
  if (AUTH_CACHE_TTL_MS <= 0) return null;
  const entry = authUserCache.get(userId);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    authUserCache.delete(userId);
    return null;
  }
  return entry.user;
}

function setCachedAuthUser(userId, user) {
  if (AUTH_CACHE_TTL_MS <= 0 || !userId || !user) return;
  if (authUserCache.size >= MAX_AUTH_CACHE_SIZE && !authUserCache.has(userId)) {
    const oldestKey = authUserCache.keys().next().value;
    if (oldestKey) authUserCache.delete(oldestKey);
  }
  authUserCache.set(userId, {
    user,
    expiresAt: Date.now() + AUTH_CACHE_TTL_MS,
  });
}

function invalidateAuthUserCache(userId) {
  if (!userId) return;
  authUserCache.delete(userId.toString());
}

function clearAuthUserCache() {
  authUserCache.clear();
}

const WEAK_SECRET_PATTERNS = [
  'replace-with',
  'dev-jgm-secret',
  'changeme',
  'secret123',
  'your_jwt_secret',
];

function getJwtSecret() {
  const secret = (process.env.JWT_SECRET || '').trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (secret.length > 0) {
    if (isProd) {
      const lower = secret.toLowerCase();
      if (secret.length < 32 || WEAK_SECRET_PATTERNS.some((p) => lower.includes(p))) {
        throw new Error(
          'JWT_SECRET must be a strong random secret of at least 32 characters in production'
        );
      }
    }
    return secret;
  }

  if (isProd) {
    throw new Error('JWT_SECRET environment variable must be set in production');
  }
  return 'dev-jgm-secret-change-in-production';
}

function validateJwtSecretOnBoot() {
  return getJwtSecret();
}

function extractId(ref) {
  if (!ref) return null;
  if (typeof ref === 'object' && ref._id) return ref._id.toString();
  return ref.toString();
}

function signToken(user, client) {
  const secret = getJwtSecret();
  const expiresIn = process.env.JWT_EXPIRES_IN || '7d';
  const normalizedClient = normalizeClient(client);
  return jwt.sign(
    {
      sub: extractId(user._id),
      role: user.role,
      guiderId: extractId(user.guiderId),
      tv: Number(user.tokenVersion || 0),
      ...(normalizedClient ? { cl: normalizedClient } : {}),
    },
    secret,
    { expiresIn, algorithm: 'HS256' }
  );
}

function verifyToken(token) {
  const secret = getJwtSecret();
  return jwt.verify(token, secret, { algorithms: ['HS256'] });
}

async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (!token) {
      return res.status(401).json({ error: 'Authentication token required' });
    }

    let payload;
    try {
      payload = verifyToken(token);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    const userId = String(payload.sub);
    const tokenVersion = Number(payload.tv ?? 0);
    let user = getCachedAuthUser(userId);

    // Bypass cache on miss or if token carries a newer version (e.g. external password reset)
    if (!user || tokenVersion > Number(user.tokenVersion || 0)) {
      user = await User.findById(userId).select(USER_AUTH_SELECT).lean();
      if (user && user.isActive) {
        setCachedAuthUser(userId, user);
      } else {
        invalidateAuthUserCache(userId);
      }
    }

    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'Account inactive or not found' });
    }

    const expectedVersion = Number(user.tokenVersion || 0);
    if (tokenVersion !== expectedVersion) {
      return res.status(401).json({ error: 'Session revoked. Please sign in again.' });
    }

    const clientError = getTokenClientError(payload, user.role);
    if (clientError) {
      return res.status(401).json({ error: clientError, code: 'CLIENT_NOT_ALLOWED' });
    }

    req.user = {
      id: user._id.toString(),
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      employeeCode: user.employeeCode,
      avatarUrl: user.avatarUrl || '',
      role: user.role,
      guiderId: user.guiderId ? user.guiderId.toString() : null,
      tokenVersion: expectedVersion,
      client:
        normalizeClient(payload.cl) ||
        (user.role === 'agent' ? 'mobile' : user.role === 'admin' ? 'web' : null),
    };

    return next();
  } catch (err) {
    // Forward transient DB/runtime failures as 5xx instead of 401 so clients aren't mass-logged-out
    return next(err);
  }
}

function authorize(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Unauthenticated' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Requires role: ${roles.join(' or ')}` });
    }
    return next();
  };
}

module.exports = {
  validateJwtSecretOnBoot,
  signToken,
  verifyToken,
  authenticate,
  authorize,
  invalidateAuthUserCache,
  clearAuthUserCache,
  getCachedAuthUser,
  setCachedAuthUser,
  USER_AUTH_SELECT,
  normalizeClient,
  isRoleAllowedForClient,
  getClientAccessError,
  getTokenClientError,
};
