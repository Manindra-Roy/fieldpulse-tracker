const crypto = require('crypto');

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds
const MAX_VERIFY_ATTEMPTS = 5;
const PHONE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_REQUESTS_PER_PHONE_WINDOW = 5; // Protects Brevo/SMS credits from pumping
const MAX_ACTIVE_OTPS = 5000;
const PROVIDER_TIMEOUT_MS = 10000;

const REAL_PROVIDERS = new Set(['brevo', 'brevo_email', 'fast2sms', 'msg91', 'twilio']);

// Map<phone10, { otpHash, salt, devOtp, userId, name, role, phone10, createdAt, expiresAt, cooldownUntil, attempts }>
const activeOtps = new Map();
// Map<phone10, number[]> (request timestamps within PHONE_WINDOW_MS)
const phoneRequestHistory = new Map();
// Prevents parallel double-taps from firing multiple SMS/email API calls before cooldownUntil is stored
const inFlightOtpRequests = new Set();

function isProduction() {
  return process.env.NODE_ENV === 'production';
}

function getConfiguredProvider() {
  return (process.env.SMS_PROVIDER || '').trim().toLowerCase();
}

function isRealOtpProviderConfigured() {
  return REAL_PROVIDERS.has(getConfiguredProvider());
}

function normalizeIndianPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return digits;
  }
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]\d{9}$/.test(digits.slice(1))) {
    return digits.slice(1);
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return digits.slice(2);
  }
  return null;
}

function buildPhoneMatchRegex(phone10) {
  // Matches +91-9810001001, +91 98100 01001, 09810001001, 9810001001, etc.
  const spacedDigits = phone10.split('').join('[\\s\\-]*');
  return new RegExp(`^(?:\\+?91|0)?[\\s\\-]*${spacedDigits}$`);
}

function normalizeEmail(raw) {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned) && cleaned.length <= 254) {
    return cleaned;
  }
  return null;
}

function resolveOtpTarget(input) {
  if (!input) return null;
  if (typeof input === 'string') {
    const email = normalizeEmail(input);
    if (email) return { type: 'email', value: email, key: `email:${email}`, email, phone10: null };
    const phone10 = normalizeIndianPhone(input);
    if (phone10) return { type: 'phone', value: phone10, key: `phone:${phone10}`, email: null, phone10 };
    return null;
  }
  if (typeof input === 'object') {
    if (input.key && (input.email || input.phone10)) return input;
    const raw = input.identifier ?? input.email ?? input.phone;
    return resolveOtpTarget(typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '');
  }
  return null;
}

function maskPhone(phone10) {
  if (!phone10) return '';
  return `+91 ${phone10.slice(0, 2)}••••${phone10.slice(-4)}`;
}

function maskEmail(email) {
  if (!email || !email.includes('@')) return '';
  const [local, domain] = email.split('@');
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}•••@${domain}`;
}

function hashOtp(otp, salt) {
  return crypto.createHmac('sha256', salt).update(String(otp)).digest();
}

function pruneExpired() {
  const now = Date.now();
  for (const [key, entry] of activeOtps.entries()) {
    if (entry.expiresAt <= now) {
      activeOtps.delete(key);
    }
  }
  for (const [key, timestamps] of phoneRequestHistory.entries()) {
    const recent = timestamps.filter((ts) => now - ts < PHONE_WINDOW_MS);
    if (recent.length === 0) {
      phoneRequestHistory.delete(key);
    } else {
      phoneRequestHistory.set(key, recent);
    }
  }
}

function checkUserQuota(userId, now) {
  const history = (phoneRequestHistory.get(userId) || []).filter(
    (ts) => now - ts < PHONE_WINDOW_MS
  );
  if (history.length >= MAX_REQUESTS_PER_PHONE_WINDOW) {
    const oldest = history[0];
    const waitSec = Math.max(1, Math.ceil((oldest + PHONE_WINDOW_MS - now) / 1000));
    return { allowed: false, waitSec };
  }
  return { allowed: true, waitSec: 0 };
}

function recordUserQuota(userId, now) {
  const history = (phoneRequestHistory.get(userId) || []).filter(
    (ts) => now - ts < PHONE_WINDOW_MS
  );
  history.push(now);
  phoneRequestHistory.set(userId, history);
}

function findActiveOtpForUser(userId) {
  for (const entry of activeOtps.values()) {
    if (entry.userId === userId) return entry;
  }
  return null;
}

function deleteActiveOtpsForUser(userId) {
  for (const [key, entry] of activeOtps.entries()) {
    if (entry.userId === userId) {
      activeOtps.delete(key);
    }
  }
}

function renderSmsContent(otp) {
  const template =
    (process.env.BREVO_SMS_TEMPLATE || '').trim() ||
    'Your JGM ONE login OTP is {{otp}}. Valid for 5 minutes. Do not share with anyone.';
  return template.replace(/\{\{\s*otp\s*\}\}|\{#var#\}/gi, otp);
}

async function sendViaBrevoSms(phone10, otp) {
  const apiKey = (process.env.BREVO_API_KEY || '').trim();
  const sender = (process.env.BREVO_SMS_SENDER || 'JGMIND').trim();
  const countryCode = (process.env.BREVO_SMS_COUNTRY_CODE || '91').replace(/\D/g, '') || '91';
  if (!apiKey) {
    throw new Error('BREVO_API_KEY is not configured');
  }
  if (!sender || sender.length > 15) {
    throw new Error('BREVO_SMS_SENDER must be a valid sender ID (max 11 alphanumeric / 15 numeric chars)');
  }

  const templateIdRaw = (process.env.BREVO_SMS_TEMPLATE_ID || '').trim();
  const payload = {
    sender,
    recipient: `${countryCode}${phone10}`,
    type: 'transactional',
    tag: 'jgm-login-otp',
    unicodeEnabled: false,
  };

  if (templateIdRaw && Number.isInteger(Number(templateIdRaw)) && Number(templateIdRaw) > 0) {
    payload.templateId = Number(templateIdRaw);
    payload.params = { otp };
  } else {
    payload.content = renderSmsContent(otp);
  }

  const res = await fetch('https://api.brevo.com/v3/transactionalSMS/send', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': apiKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    console.error(`[OTP][Brevo SMS] Upstream error (${res.status}): ${txt.slice(0, 200)}`);
    throw new Error('Failed to send OTP SMS via Brevo');
  }
  return { deliveryMode: 'sms', provider: 'brevo' };
}

async function sendViaBrevoEmail(user, otp) {
  const apiKey = (process.env.BREVO_API_KEY || '').trim();
  const senderEmail = (process.env.BREVO_EMAIL_SENDER || '').trim();
  const senderName = (process.env.BREVO_EMAIL_SENDER_NAME || 'JGM ONE').trim();
  if (!apiKey || !senderEmail) {
    throw new Error('BREVO_API_KEY and BREVO_EMAIL_SENDER are required for brevo_email');
  }
  if (!user?.email) {
    throw new Error('User account does not have an email address configured');
  }

  const payload = {
    sender: { name: senderName, email: senderEmail },
    to: [{ email: user.email, name: user.name || 'JGM Member' }],
    subject: `${otp} is your JGM ONE login OTP`,
    textContent: `Your JGM ONE login OTP is ${otp}. Valid for 5 minutes. Do not share this code with anyone.`,
    htmlContent: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="margin:0 0 8px;color:#0f172a;">JGM ONE Verification</h2>
      <p style="color:#475569;font-size:14px;">Use the 6-digit code below to sign in. This code expires in <strong>5 minutes</strong>.</p>
      <div style="margin:20px 0;padding:16px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;text-align:center;font-size:28px;font-weight:800;letter-spacing:8px;color:#15803d;">${otp}</div>
      <p style="color:#64748b;font-size:12px;">Never share this OTP with anyone. If you did not request this code, ignore this email.</p>
    </div>`,
    tags: ['jgm-login-otp'],
  };

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': apiKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    console.error(`[OTP][Brevo Email] Upstream error (${res.status}): ${txt.slice(0, 200)}`);
    throw new Error('Failed to send OTP email via Brevo');
  }
  return { deliveryMode: 'email', provider: 'brevo_email', maskedEmail: maskEmail(user.email) };
}

async function sendViaFast2Sms(phone10, otp) {
  const apiKey = (process.env.FAST2SMS_API_KEY || '').trim();
  if (!apiKey) throw new Error('FAST2SMS_API_KEY is not configured');

  const route = (process.env.FAST2SMS_ROUTE || 'otp').trim();
  const body =
    route === 'otp'
      ? { route: 'otp', variables_values: otp, numbers: phone10 }
      : {
          route: 'q',
          message: `Your JGM ONE login OTP is ${otp}. Valid for 5 minutes. Do not share with anyone.`,
          language: 'english',
          numbers: phone10,
        };

  const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
    method: 'POST',
    headers: {
      authorization: apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    console.error(`[OTP][Fast2SMS] Upstream error (${res.status}): ${txt.slice(0, 200)}`);
    throw new Error('Failed to send OTP SMS via Fast2SMS');
  }
  const data = await res.json().catch(() => null);
  if (data && data.return === false) {
    console.error('[OTP][Fast2SMS] Provider rejected SMS:', JSON.stringify(data).slice(0, 200));
    throw new Error('Failed to send OTP SMS via Fast2SMS');
  }
  return { deliveryMode: 'sms', provider: 'fast2sms' };
}

async function sendViaMsg91(phone10, otp) {
  const authKey = (process.env.MSG91_AUTH_KEY || '').trim();
  const templateId = (process.env.MSG91_TEMPLATE_ID || '').trim();
  if (!authKey || !templateId) {
    throw new Error('MSG91_AUTH_KEY and MSG91_TEMPLATE_ID are required');
  }
  const url = `https://control.msg91.com/api/v5/otp?template_id=${encodeURIComponent(
    templateId
  )}&mobile=91${phone10}&otp=${encodeURIComponent(otp)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      authkey: authKey,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    console.error(`[OTP][MSG91] Upstream error (${res.status}): ${txt.slice(0, 200)}`);
    throw new Error('Failed to send OTP SMS via MSG91');
  }
  const data = await res.json().catch(() => null);
  if (data && String(data.type || '').toLowerCase() === 'error') {
    console.error('[OTP][MSG91] Provider rejected SMS:', JSON.stringify(data).slice(0, 200));
    throw new Error('Failed to send OTP SMS via MSG91');
  }
  return { deliveryMode: 'sms', provider: 'msg91' };
}

async function sendViaTwilio(phone10, otp) {
  const sid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const token = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const from = (process.env.TWILIO_FROM_NUMBER || '').trim();
  if (!sid || !token || !from) {
    throw new Error('TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER are required');
  }
  const params = new URLSearchParams({
    To: `+91${phone10}`,
    From: from,
    Body: `Your JGM ONE login OTP is ${otp}. Valid for 5 minutes.`,
  });
  const auth = Buffer.from(`${sid}:${token}`).toString('base64');
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    console.error(`[OTP][Twilio] Upstream error (${res.status}): ${txt.slice(0, 200)}`);
    throw new Error('Failed to send OTP SMS via Twilio');
  }
  return { deliveryMode: 'sms', provider: 'twilio' };
}

async function dispatchOtp(user, target, otp) {
  const provider = getConfiguredProvider();

  if (provider === 'brevo_email') {
    return sendViaBrevoEmail(user, otp);
  }
  if (provider === 'brevo') {
    // Allow zero-DLT Brevo Email if target is an email or BREVO_EMAIL_SENDER is set without BREVO_SMS_SENDER
    if (target.type === 'email' || (!process.env.BREVO_SMS_SENDER && process.env.BREVO_EMAIL_SENDER)) {
      return sendViaBrevoEmail(user, otp);
    }
    return sendViaBrevoSms(target.phone10, otp);
  }
  if (provider === 'fast2sms') {
    if (!target.phone10) throw new Error('A 10-digit mobile number is required for Fast2SMS');
    return sendViaFast2Sms(target.phone10, otp);
  }
  if (provider === 'msg91') {
    if (!target.phone10) throw new Error('A 10-digit mobile number is required for MSG91');
    return sendViaMsg91(target.phone10, otp);
  }
  if (provider === 'twilio') {
    if (!target.phone10) throw new Error('A 10-digit mobile number is required for Twilio');
    return sendViaTwilio(target.phone10, otp);
  }

  // Fail closed in production — never fall back to console/devOtp without a real SMS/email provider
  if (isProduction()) {
    const err = new Error('OTP delivery gateway is not configured. Please sign in with email and password.');
    err.statusCode = 503;
    throw err;
  }

  // Local development console fallback only
  const maskedDest = target.phone10 ? maskPhone(target.phone10) : maskEmail(target.email || user.email);
  console.log(`[OTP][DEV] Login code for ${user.name} (${maskedDest}): ${otp} (valid 5m)`);
  return { deliveryMode: 'dev_console', provider: 'console' };
}

async function createAndSendOtp(user, targetOrPhone10) {
  pruneExpired();
  const target = resolveOtpTarget(targetOrPhone10);
  if (!target) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid work email or 10-digit Indian mobile number.',
    };
  }

  const userId = user._id.toString();
  const now = Date.now();
  const existing = activeOtps.get(target.key) || findActiveOtpForUser(userId);

  if (existing && existing.cooldownUntil > now) {
    const waitSec = Math.ceil((existing.cooldownUntil - now) / 1000);
    return {
      ok: false,
      status: 429,
      error: `Please wait ${waitSec}s before requesting another OTP.`,
      resendAfterSec: waitSec,
    };
  }

  if (inFlightOtpRequests.has(userId)) {
    return {
      ok: false,
      status: 429,
      error: 'An OTP request is already being sent. Please wait a moment.',
      resendAfterSec: 15,
    };
  }

  // Fail closed early in production before consuming quota if no real provider is configured
  if (isProduction() && !isRealOtpProviderConfigured()) {
    return {
      ok: false,
      status: 503,
      error: 'OTP delivery gateway is not configured. Please sign in with email and password.',
    };
  }

  const quota = checkUserQuota(userId, now);
  if (!quota.allowed) {
    return {
      ok: false,
      status: 429,
      error: 'Too many OTP requests for this account. Please wait before trying again.',
      resendAfterSec: quota.waitSec,
    };
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  inFlightOtpRequests.add(userId);
  let delivery;
  try {
    delivery = await dispatchOtp(user, target, otp);
  } finally {
    inFlightOtpRequests.delete(userId);
  }

  recordUserQuota(userId, now);
  // Revoke any prior active OTP for the same user (prevents dual email+phone active codes)
  deleteActiveOtpsForUser(userId);

  if (activeOtps.size >= MAX_ACTIVE_OTPS) {
    const oldestKey = activeOtps.keys().next().value;
    if (oldestKey) activeOtps.delete(oldestKey);
  }

  const salt = crypto.randomBytes(16);
  const otpHash = hashOtp(otp, salt);
  const isDevConsole = !isProduction() && delivery.deliveryMode === 'dev_console';

  activeOtps.set(target.key, {
    otpHash,
    salt,
    devOtp: isDevConsole ? otp : null,
    userId,
    name: user.name,
    role: user.role,
    phone10: target.phone10 || '',
    email: target.email || user.email || '',
    createdAt: now,
    expiresAt: now + OTP_TTL_MS,
    cooldownUntil: now + RESEND_COOLDOWN_MS,
    attempts: 0,
  });

  // Never expose devOtp in production or when any real provider is active; default to false even in dev
  const exposeTestCode =
    isDevConsole &&
    String(process.env.OTP_SHOW_DEV_CODE || 'false').toLowerCase() === 'true';

  return {
    ok: true,
    ...(target.phone10 ? { phone10: target.phone10, maskedPhone: maskPhone(target.phone10) } : {}),
    ...(target.type === 'email' && delivery.maskedEmail ? { maskedEmail: delivery.maskedEmail } : {}),
    expiresInSec: Math.round(OTP_TTL_MS / 1000),
    resendAfterSec: Math.round(RESEND_COOLDOWN_MS / 1000),
    deliveryMode: delivery.deliveryMode,
    ...(exposeTestCode ? { devOtp: otp } : {}),
  };
}

function verifyOtpCode(targetOrPhone10, rawCode) {
  pruneExpired();
  const target = resolveOtpTarget(targetOrPhone10);
  if (!target) {
    return { ok: false, error: 'Valid work email or 10-digit mobile number is required.' };
  }

  const code = String(rawCode || '').replace(/\D/g, '');
  if (code.length !== 6) {
    return { ok: false, error: 'Enter the 6-digit verification code.' };
  }

  const entry = activeOtps.get(target.key);
  if (!entry) {
    return { ok: false, error: 'OTP expired or not requested. Tap Resend OTP.' };
  }

  if (entry.attempts >= MAX_VERIFY_ATTEMPTS) {
    activeOtps.delete(target.key);
    return { ok: false, error: 'Too many invalid attempts. Please request a new OTP.' };
  }

  const actualHash = hashOtp(code, entry.salt);
  const matched =
    entry.otpHash.length === actualHash.length && crypto.timingSafeEqual(entry.otpHash, actualHash);

  if (!matched) {
    entry.attempts += 1;
    const remaining = MAX_VERIFY_ATTEMPTS - entry.attempts;
    if (remaining <= 0) {
      activeOtps.delete(target.key);
      return { ok: false, error: 'Too many invalid attempts. Please request a new OTP.' };
    }
    return {
      ok: false,
      error: `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
    };
  }

  deleteActiveOtpsForUser(entry.userId);
  return { ok: true, userId: entry.userId };
}

function getActiveOtpsForAdmin() {
  // Never expose real SMS/email OTPs or any OTPs in production
  if (isProduction() || isRealOtpProviderConfigured()) {
    return [];
  }
  pruneExpired();
  const now = Date.now();
  return Array.from(activeOtps.values())
    .filter((entry) => Boolean(entry.devOtp))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((entry) => ({
      phone: entry.phone10,
      name: entry.name,
      role: entry.role,
      otp: entry.devOtp,
      expiresInSec: Math.max(0, Math.ceil((entry.expiresAt - now) / 1000)),
      createdAt: new Date(entry.createdAt).toISOString(),
    }));
}

function clearOtpStateForTests() {
  activeOtps.clear();
  phoneRequestHistory.clear();
  inFlightOtpRequests.clear();
}

module.exports = {
  normalizeIndianPhone,
  normalizeEmail,
  resolveOtpTarget,
  buildPhoneMatchRegex,
  isRealOtpProviderConfigured,
  createAndSendOtp,
  verifyOtpCode,
  getActiveOtpsForAdmin,
  clearOtpStateForTests,
};
