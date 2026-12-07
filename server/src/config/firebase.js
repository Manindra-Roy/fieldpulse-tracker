const fs = require('fs');
const path = require('path');

let initialized = false;
let firebaseApp = null;
let messagingClient = null;

function resolveServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON.trim();
    const decoded = raw.startsWith('{')
      ? raw
      : Buffer.from(raw, 'base64').toString('utf8');
    return JSON.parse(decoded);
  }
  if (process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
    const rawPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH.trim();
    const resolved = path.isAbsolute(rawPath)
      ? rawPath
      : path.resolve(__dirname, '../..', rawPath);
    if (fs.existsSync(resolved)) {
      return JSON.parse(fs.readFileSync(resolved, 'utf8'));
    }
  }
  return null;
}

function initFirebase() {
  if (initialized && firebaseApp) return firebaseApp;

  try {
    const serviceAccount = resolveServiceAccount();
    if (!serviceAccount) {
      console.warn('[Firebase] Service account not configured; FCM push notifications disabled');
      return null;
    }

    // Lazy-load modular firebase-admin/app only when credentials exist (avoids loading unused SDKs)
    const { initializeApp, cert, getApps } = require('firebase-admin/app');
    const existing = getApps();
    if (existing.length > 0) {
      firebaseApp = existing[0];
    } else {
      firebaseApp = initializeApp({
        credential: cert(serviceAccount),
      });
    }
    initialized = true;
    console.log('[Firebase] Admin SDK initialized for FCM push alerts');
  } catch (err) {
    console.error('[Firebase] Failed to initialize Admin SDK:', err.message);
  }

  return firebaseApp;
}

function isFirebaseReady() {
  return initialized && Boolean(firebaseApp);
}

function getMessagingClient() {
  if (!isFirebaseReady()) return null;
  if (!messagingClient) {
    const { getMessaging } = require('firebase-admin/messaging');
    messagingClient = getMessaging(firebaseApp);
  }
  return messagingClient;
}

module.exports = {
  initFirebase,
  isFirebaseReady,
  getMessagingClient,
};
