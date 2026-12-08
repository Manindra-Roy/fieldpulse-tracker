const AppSetting = require('../models/AppSetting');

const DEFAULT_SETTINGS = Object.freeze({
  requireVisitOutcomeForm: false,
  updatedAt: null,
});

const CACHE_TTL_MS = 60 * 1000;
let cachedSettings = null;
let cacheExpiresAt = 0;

function formatSettings(doc) {
  if (!doc) {
    return { ...DEFAULT_SETTINGS };
  }
  return {
    requireVisitOutcomeForm: Boolean(doc.requireVisitOutcomeForm),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null,
  };
}

async function getAppSettings({ bypassCache = false } = {}) {
  const now = Date.now();
  if (!bypassCache && cachedSettings && now < cacheExpiresAt) {
    return cachedSettings;
  }

  try {
    const doc = await AppSetting.findOne({ key: 'global' }).lean();
    cachedSettings = formatSettings(doc);
    cacheExpiresAt = now + CACHE_TTL_MS;
    return cachedSettings;
  } catch (err) {
    console.warn('[AppSettings] Falling back to defaults:', err.message);
    return cachedSettings || { ...DEFAULT_SETTINGS };
  }
}

async function updateAppSettings(patch = {}, updatedBy = null) {
  const updateFields = {};
  if (typeof patch.requireVisitOutcomeForm === 'boolean') {
    updateFields.requireVisitOutcomeForm = patch.requireVisitOutcomeForm;
  }
  if (updatedBy) {
    updateFields.updatedBy = updatedBy;
  }

  const doc = await AppSetting.findOneAndUpdate(
    { key: 'global' },
    {
      $set: updateFields,
      $setOnInsert: { key: 'global' },
    },
    {
      new: true,
      upsert: true,
      setDefaultsOnInsert: true,
    }
  ).lean();

  cachedSettings = formatSettings(doc);
  cacheExpiresAt = Date.now() + CACHE_TTL_MS;
  return cachedSettings;
}

function clearAppSettingsCache() {
  cachedSettings = null;
  cacheExpiresAt = 0;
}

module.exports = {
  DEFAULT_SETTINGS,
  getAppSettings,
  updateAppSettings,
  clearAppSettingsCache,
};
