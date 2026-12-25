import path from 'node:path';

export const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.pdf']);
export const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png']);
export const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Detect true file format from magic bytes (file signature).
 * Never trusts browser-supplied MIME types or extensions alone.
 */
export function detectMagicFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: '.jpg', family: 'jpeg' };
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
    return { mimeType: 'image/png', extension: '.png', family: 'png' };
  }

  // PDF: %PDF- (25 50 44 46 2D)
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return { mimeType: 'application/pdf', extension: '.pdf', family: 'pdf' };
  }

  return null;
}

function extensionFamily(ext) {
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
  if (ext === '.png') return 'png';
  if (ext === '.pdf') return 'pdf';
  return null;
}

function declaredMimeFamily(mime) {
  const normalized = String(mime || '').toLowerCase().trim();
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'jpeg';
  if (normalized === 'image/png') return 'png';
  if (normalized === 'application/pdf') return 'pdf';
  return null;
}

export function sanitizeDisplayFilename(originalName) {
  const base = path.basename(String(originalName || 'document'));
  // Strip control characters, quotes, path separators, keep readable ASCII/Unicode
  const cleaned = base.replace(/[\r\n\t\0"<>|:*?\\/]/g, '_').trim();
  return (cleaned || 'document').slice(0, 200);
}

export function validateUploadedDocument(file, maxBytes = DEFAULT_MAX_FILE_BYTES) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    return { valid: false, error: 'Verification document file is required.' };
  }

  if (file.size === 0 || file.buffer.length === 0) {
    return { valid: false, error: 'The uploaded file is empty.' };
  }

  if (file.buffer.length > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
    return {
      valid: false,
      error: `File exceeds the maximum allowed size of ${maxMb} MB.`,
      code: 'FILE_TOO_LARGE',
    };
  }

  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: 'Only JPG, JPEG, PNG, and PDF files are accepted.',
      code: 'INVALID_FILE_TYPE',
    };
  }

  const detected = detectMagicFormat(file.buffer);
  if (!detected) {
    return {
      valid: false,
      error: 'File content could not be verified as a valid JPG, PNG, or PDF document.',
      code: 'INVALID_FILE_CONTENT',
    };
  }

  const extFam = extensionFamily(ext);
  if (detected.family !== extFam) {
    return {
      valid: false,
      error: 'File extension does not match the actual file content.',
      code: 'FILE_TYPE_MISMATCH',
    };
  }

  const clientMimeFam = declaredMimeFamily(file.mimetype);
  if (clientMimeFam && clientMimeFam !== detected.family) {
    return {
      valid: false,
      error: 'Uploaded MIME type does not match the actual file content.',
      code: 'FILE_MIME_MISMATCH',
    };
  }

  return {
    valid: true,
    mimeType: detected.mimeType,
    extension: detected.extension,
    sizeBytes: file.buffer.length,
    safeOriginalName: sanitizeDisplayFilename(file.originalname),
  };
}

export function validateUploadedImage(file, maxBytes = DEFAULT_MAX_FILE_BYTES) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    return { valid: false, error: 'Image file is required.' };
  }

  if (file.size === 0 || file.buffer.length === 0) {
    return { valid: false, error: 'The uploaded image is empty.' };
  }

  if (file.buffer.length > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
    return {
      valid: false,
      error: `Cover image exceeds the maximum allowed size of ${maxMb} MB.`,
      code: 'FILE_TOO_LARGE',
    };
  }

  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: 'Book cover image must be a JPG, JPEG, or PNG file.',
      code: 'INVALID_FILE_TYPE',
    };
  }

  const detected = detectMagicFormat(file.buffer);
  if (!detected || (detected.family !== 'jpeg' && detected.family !== 'png')) {
    return {
      valid: false,
      error: 'File content could not be verified as a valid JPG or PNG image.',
      code: 'INVALID_FILE_CONTENT',
    };
  }

  const extFam = extensionFamily(ext);
  if (detected.family !== extFam) {
    return {
      valid: false,
      error: 'Image extension does not match the actual file content.',
      code: 'FILE_TYPE_MISMATCH',
    };
  }

  const clientMimeFam = declaredMimeFamily(file.mimetype);
  if (clientMimeFam && clientMimeFam !== detected.family) {
    return {
      valid: false,
      error: 'Uploaded MIME type does not match the actual image content.',
      code: 'FILE_MIME_MISMATCH',
    };
  }

  return {
    valid: true,
    mimeType: detected.mimeType,
    extension: detected.extension,
    sizeBytes: file.buffer.length,
    safeOriginalName: sanitizeDisplayFilename(file.originalname),
  };
}

export function normalizeStudentId(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}
