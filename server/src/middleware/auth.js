const jwt = require('jsonwebtoken');
const User = require('../models/User');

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

function signToken(user) {
  const secret = getJwtSecret();
  const expiresIn = process.env.JWT_EXPIRES_IN || '7d';
  return jwt.sign(
    {
      sub: extractId(user._id),
      role: user.role,
      guiderId: extractId(user.guiderId),
      tv: Number(user.tokenVersion || 0),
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

    const user = await User.findById(payload.sub).lean();
    if (!user || !user.isActive) {
      return res.status(401).json({ error: 'Account inactive or not found' });
    }

    const expectedVersion = Number(user.tokenVersion || 0);
    const tokenVersion = Number(payload.tv ?? 0);
    if (tokenVersion !== expectedVersion) {
      return res.status(401).json({ error: 'Session revoked. Please sign in again.' });
    }

    req.user = {
      id: user._id.toString(),
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      employeeCode: user.employeeCode,
      role: user.role,
      guiderId: user.guiderId ? user.guiderId.toString() : null,
      tokenVersion: expectedVersion,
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
};
