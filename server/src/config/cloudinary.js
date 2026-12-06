const { v2: cloudinary } = require('cloudinary');

const isCloudinaryConfigured = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
);

function assertDevFallbackAllowed() {
  if (process.env.NODE_ENV === 'production') {
    const err = new Error('Media storage service is not configured');
    err.statusCode = 503;
    throw err;
  }
}

if (isCloudinaryConfigured) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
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
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        format: 'webp',
        transformation: [{ width: 1024, crop: 'limit', quality: 'auto:good' }],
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
    const uploadStream = cloudinary.uploader.upload_stream(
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
    const uploadStream = cloudinary.uploader.upload_stream(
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
    await cloudinary.uploader.destroy(match[1], { resource_type: 'image' });
  } catch (err) {
    console.warn('[Cloudinary] Cleanup skipped:', err.message);
  }
}

module.exports = {
  cloudinary,
  isCloudinaryConfigured,
  uploadCheckInPhoto,
  uploadAvatarPhoto,
  uploadVoiceClip,
  destroyCloudinaryAssetByUrl,
};
