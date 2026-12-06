const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');

let initialized = false;

function initFirebase() {
  if (initialized) return admin;
  if (admin.apps.length > 0) {
    initialized = true;
    return admin;
  }

  try {
    let serviceAccount = null;

    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON.trim();
      const decoded = raw.startsWith('{')
        ? raw
        : Buffer.from(raw, 'base64').toString('utf8');
      serviceAccount = JSON.parse(decoded);
    } else if (process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
      const rawPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH.trim();
      const resolved = path.isAbsolute(rawPath)
        ? rawPath
        : path.resolve(__dirname, '../..', rawPath);
      if (fs.existsSync(resolved)) {
        serviceAccount = JSON.parse(fs.readFileSync(resolved, 'utf8'));
      }
    }

    if (serviceAccount) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
      initialized = true;
      console.log('[Firebase] Admin SDK initialized for FCM push alerts');
    } else {
      console.warn('[Firebase] Service account not configured; FCM push notifications disabled');
    }
  } catch (err) {
    console.error('[Firebase] Failed to initialize Admin SDK:', err.message);
  }

  return admin;
}

function isFirebaseReady() {
  return initialized && admin.apps.length > 0;
}

module.exports = {
  admin,
  initFirebase,
  isFirebaseReady,
};
