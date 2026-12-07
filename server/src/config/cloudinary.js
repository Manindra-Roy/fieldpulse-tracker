const VOICE_CLEANUP_FOLDERS = ['jgm_fieldforce/voice', 'jgm_fieldforce/voice-broadcasts'];
const DEFAULT_VOICE_RETENTION_DAYS = 30;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000; // Once per day
const INITIAL_CLEANUP_DELAY_MS = 2 * 60 * 1000; // Wait 2 min after boot

let voiceCleanupStartupTimer = null;
let voiceCleanupIntervalTimer = null;
let isCleaningVoice = false;
let cloudinaryClient = null;

const isCloudinaryConfigured = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
);

function getCloudinary() {
  if (!cloudinaryClient) {
    const { v2 } = require('cloudinary');
    if (isCloudinaryConfigured) {
      v2.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
        secure: true,
      });
    }
    cloudinaryClient = v2;
  }
  return cloudinaryClient;
}

function assertDevFallbackAllowed() {
  if (process.env.NODE_ENV === 'production') {
    const err = new Error('Media storage service is not configured');
    err.statusCode = 503;
    throw err;
  }
}

/**
 * Uploads an image buffer to Cloudinary under jgm_fieldforce/checkins.
 * Falls back to a compact data URL if Cloudinary credentials are not set in local dev.
 */
async function uploadCheckInPhoto(buffer, mimeType = 'image/jpeg', folder = 'jgm_fieldforce/checkins') {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new Error('Invalid image buffer');
  }

  if (!isCloudinaryConfigured) {
    assertDevFallbackAllowed();
    console.warn('[Cloudinary] Credentials missing; returning inline data URI fallback for dev/test');
    const base64 = buffer.toString('base64');
    return {
      url: `data:${mimeType};base64,${base64}`,
      publicId: null,
      fallback: true,
    };
  }

  return new Promise((resolve, reject) => {
    const uploadStream = getCloudinary().uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        format: 'webp',
        transformation: [{ width: 1024, crop: 'limit', quality: 'auto:eco' }],
      },
      (err, result) => {
        if (err) return reject(err);
        return resolve({
          url: result.secure_url,
          publicId: result.public_id,
          fallback: false,
        });
      }
    );
    uploadStream.end(buffer);
  });
}

/**
 * Uploads a recorded voice clip buffer to Cloudinary under jgm_fieldforce/voice,
 * transcoding to universal MP3 so both browsers and Android play every clip reliably.
 * Falls back to a data URI if Cloudinary credentials are missing.
 */
async function uploadVoiceClip(buffer, mimeType = 'audio/mp4', folder = 'jgm_fieldforce/voice') {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new Error('Invalid audio buffer');
  }

  if (!isCloudinaryConfigured) {
    assertDevFallbackAllowed();
    console.warn('[Cloudinary] Credentials missing; returning inline audio data URI fallback');
    const base64 = buffer.toString('base64');
    return {
      url: `data:${mimeType};base64,${base64}`,
      publicId: null,
      mimeType,
      fallback: true,
    };
  }

  return new Promise((resolve, reject) => {
    const uploadStream = getCloudinary().uploader.upload_stream(
      {
        folder,
        resource_type: 'video', // Cloudinary handles audio under video resource_type
        format: 'mp3',
        audio_codec: 'mp3',
        bit_rate: '48k', // Clear human speech at ~70% lower storage & mobile bandwidth
      },
      (err, result) => {
        if (err) return reject(err);
        return resolve({
          url: result.secure_url,
          publicId: result.public_id,
          mimeType: 'audio/mpeg',
          duration: result.duration || null,
          fallback: false,
        });
      }
    );
    uploadStream.end(buffer);
  });
}

/**
 * Uploads a square profile avatar to Cloudinary under jgm_fieldforce/avatars.
 * Falls back to a compact data URI if Cloudinary credentials are not set in local dev.
 */
async function uploadAvatarPhoto(buffer, mimeType = 'image/jpeg', folder = 'jgm_fieldforce/avatars') {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new Error('Invalid avatar image buffer');
  }

  if (!isCloudinaryConfigured) {
    assertDevFallbackAllowed();
    console.warn('[Cloudinary] Credentials missing; returning inline avatar data URI fallback');
    const base64 = buffer.toString('base64');
    return {
      url: `data:${mimeType};base64,${base64}`,
      publicId: null,
      fallback: true,
    };
  }

  return new Promise((resolve, reject) => {
    const uploadStream = getCloudinary().uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        format: 'webp',
        transformation: [
          { width: 320, height: 320, crop: 'fill', gravity: 'face', quality: 'auto:eco' },
        ],
      },
      (err, result) => {
        if (err) return reject(err);
        return resolve({
          url: result.secure_url,
          publicId: result.public_id,
          fallback: false,
        });
      }
    );
    uploadStream.end(buffer);
  });
}

/**
 * Best-effort cleanup of an old Cloudinary image URL to avoid orphaned storage on free/low tiers.
 */
async function destroyCloudinaryAssetByUrl(url) {
  if (!isCloudinaryConfigured || typeof url !== 'string' || !url.includes('res.cloudinary.com')) {
    return;
  }
  try {
    const match = url.match(/\/upload\/(?:v\d+\/)?(.+)\.[a-z0-9]+(?:\?.*)?$/i);
    if (!match || !match[1]) return;
    await getCloudinary().uploader.destroy(match[1], { resource_type: 'image' });
  } catch (err) {
    console.warn('[Cloudinary] Cleanup skipped:', err.message);
  }
}

function getVoiceRetentionDays() {
  const parsed = Number(process.env.VOICE_RETENTION_DAYS);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 365) {
    return Math.floor(parsed);
  }
  return DEFAULT_VOICE_RETENTION_DAYS;
}

/**
 * Deletes Cloudinary voice clips (1-to-1 voice notes and team broadcasts) older than
 * VOICE_RETENTION_DAYS (default: 30 days) and clears stale audioUrl links in MongoDB.
 */
async function cleanupExpiredVoiceClips({ retentionDays = getVoiceRetentionDays(), apiOverride = null, MessageModel = null } = {}) {
  if (!apiOverride && !isCloudinaryConfigured) {
    return { skipped: true, reason: 'cloudinary_not_configured', deletedCount: 0, expiredMessages: 0 };
  }
  const api = apiOverride || getCloudinary().api;
  if (isCleaningVoice) {
    return { skipped: true, reason: 'already_running', deletedCount: 0, expiredMessages: 0 };
  }

  isCleaningVoice = true;
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  let deletedCount = 0;
  let scannedCount = 0;

  try {
    for (const folder of VOICE_CLEANUP_FOLDERS) {
      let nextCursor = undefined;
      let pages = 0;
      const toDelete = [];

      // Scan oldest-first (direction: 'asc') and stop as soon as we reach unexpired assets
      // Capped at 25 pages (2,500 assets/folder/run) to stay within Cloudinary Admin API hourly quota
      let reachedRecent = false;
      do {
        const res = await api.resources({
          type: 'upload',
          resource_type: 'video',
          prefix: `${folder}/`,
          direction: 'asc',
          max_results: 100,
          ...(nextCursor ? { next_cursor: nextCursor } : {}),
        });

        const items = Array.isArray(res?.resources) ? res.resources : [];
        scannedCount += items.length;
        for (const item of items) {
          const createdMs = new Date(item.created_at).getTime();
          if (item.public_id && Number.isFinite(createdMs)) {
            if (createdMs < cutoffMs) {
              toDelete.push(item.public_id);
            } else {
              reachedRecent = true;
            }
          }
        }
        nextCursor = !reachedRecent && res?.next_cursor ? res.next_cursor : undefined;
        pages += 1;
      } while (nextCursor && pages < 25);

      for (let i = 0; i < toDelete.length; i += 100) {
        const batch = toDelete.slice(i, i + 100);
        await api.delete_resources(batch, { resource_type: 'video', type: 'upload' });
        deletedCount += batch.length;
      }
    }

    let expiredMessages = 0;
    try {
      const Message = MessageModel || require('../models/Message');
      const cutoffDate = new Date(cutoffMs);
      const updateRes = await Message.updateMany(
        { type: 'voice', createdAt: { $lt: cutoffDate }, audioUrl: { $ne: null } },
        { $set: { audioUrl: null, text: 'Voice message expired' } }
      );
      expiredMessages = updateRes?.modifiedCount || 0;
    } catch (dbErr) {
      if (!MessageModel) {
        console.warn('[Cloudinary] MongoDB voice link cleanup skipped:', dbErr.message);
      }
    }

    if (deletedCount > 0 || expiredMessages > 0) {
      console.log(
        `[Cloudinary] Voice cleanup complete (>${retentionDays}d): deleted ${deletedCount} clips, updated ${expiredMessages} messages`
      );
    }

    return { skipped: false, retentionDays, scannedCount, deletedCount, expiredMessages };
  } catch (err) {
    console.warn('[Cloudinary] Scheduled voice cleanup failed:', err.message);
    return { skipped: false, error: err.message, deletedCount, expiredMessages: 0 };
  } finally {
    isCleaningVoice = false;
  }
}

function startVoiceCleanupScheduler() {
  if (!isCloudinaryConfigured) return;
  stopVoiceCleanupScheduler();

  const days = getVoiceRetentionDays();
  console.log(`[Cloudinary] Automatic voice cleanup scheduled daily (retention: ${days} days)`);

  voiceCleanupStartupTimer = setTimeout(() => {
    cleanupExpiredVoiceClips().catch(() => {});
  }, INITIAL_CLEANUP_DELAY_MS);
  if (voiceCleanupStartupTimer.unref) voiceCleanupStartupTimer.unref();

  voiceCleanupIntervalTimer = setInterval(() => {
    cleanupExpiredVoiceClips().catch(() => {});
  }, CLEANUP_INTERVAL_MS);
  if (voiceCleanupIntervalTimer.unref) voiceCleanupIntervalTimer.unref();
}

function stopVoiceCleanupScheduler() {
  if (voiceCleanupStartupTimer) {
    clearTimeout(voiceCleanupStartupTimer);
    voiceCleanupStartupTimer = null;
  }
  if (voiceCleanupIntervalTimer) {
    clearInterval(voiceCleanupIntervalTimer);
    voiceCleanupIntervalTimer = null;
  }
}

module.exports = {
  get cloudinary() {
    return getCloudinary();
  },
  getCloudinary,
  isCloudinaryConfigured,
  uploadCheckInPhoto,
  uploadAvatarPhoto,
  uploadVoiceClip,
  destroyCloudinaryAssetByUrl,
  cleanupExpiredVoiceClips,
  startVoiceCleanupScheduler,
  stopVoiceCleanupScheduler,
};
