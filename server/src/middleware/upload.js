const multer = require('multer');

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/3gpp',
  'audio/amr',
  'video/webm',
  'video/mp4',
  'application/octet-stream', // Mobile clients occasionally send this; verified via magic bytes below
]);

function badRequestError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

/**
 * Verifies actual image file signature (magic bytes) to prevent spoofed Content-Type / SVG uploads.
 */
function verifyImageBuffer(buffer) {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 12) {
    return { ok: false, mime: null };
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ok: true, mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ok: true, mime: 'image/png' };
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ok: true, mime: 'image/webp' };
  }
  return { ok: false, mime: null };
}

/**
 * Verifies actual audio/container magic bytes (MP4/M4A/3GP, WebM/EBML, Ogg, WAV, MP3/ID3, AAC/ADTS, AMR).
 */
function verifyAudioBuffer(buffer) {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 12) {
    return { ok: false };
  }
  const head4 = buffer.subarray(0, 4).toString('ascii');
  const box4 = buffer.subarray(4, 8).toString('ascii');
  // ISO BMFF (MP4 / M4A / 3GP): ....ftyp
  if (box4 === 'ftyp') return { ok: true };
  // WebM / Matroska (EBML): 1A 45 DF A3
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { ok: true };
  }
  // Ogg: OggS
  if (head4 === 'OggS') return { ok: true };
  // WAV: RIFF....WAVE
  if (head4 === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE') return { ok: true };
  // MP3 with ID3 tag
  if (buffer.subarray(0, 3).toString('ascii') === 'ID3') return { ok: true };
  // MP3 / AAC ADTS frame sync (0xFF followed by 0xE0..0xFF)
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) return { ok: true };
  // AMR: #!AMR
  if (buffer.subarray(0, 5).toString('ascii') === '#!AMR') return { ok: true };
  return { ok: false };
}

const uploadPhoto = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB safety ceiling (mobile compresses to ~150 KB)
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      return cb(badRequestError('Only JPEG, PNG, or WebP images are allowed'));
    }
    return cb(null, true);
  },
});

const uploadVoice = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB ceiling
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_AUDIO_MIMES.has(mime)) {
      return cb(badRequestError('Only audio files are allowed for voice messages'));
    }
    return cb(null, true);
  },
});

module.exports = {
  uploadPhoto,
  uploadVoice,
  verifyImageBuffer,
  verifyAudioBuffer,
};
