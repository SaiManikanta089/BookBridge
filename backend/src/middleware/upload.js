import multer from 'multer';
import { env } from '../config/env.js';

export function createDocumentUploadMiddleware(maxBytes = env.storage.maxUploadBytes) {
  const uploader = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxBytes,
      files: 2,
      fields: 10,
      fieldSize: 16 * 1024,
    },
  }).fields([
    { name: 'idDocument', maxCount: 1 },
    { name: 'supportingDocument', maxCount: 1 },
  ]);

  return function handleUpload(req, res, next) {
    uploader(req, res, (err) => {
      if (!err) return next();

      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
          return res.status(413).json({
            error: `Uploaded file exceeds the maximum allowed size of ${maxMb} MB.`,
            code: 'FILE_TOO_LARGE',
          });
        }
        return res.status(400).json({
          error: 'Invalid file upload request. Upload at most one ID card and one optional supporting document.',
          code: 'UPLOAD_ERROR',
        });
      }

      return next(err);
    });
  };
}

export function createBookCoverUploadMiddleware(maxBytes = env.storage.maxUploadBytes) {
  const uploader = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxBytes,
      files: 1,
      fields: 20,
      fieldSize: 32 * 1024,
    },
  }).single('coverImage');

  return function handleCoverUpload(req, res, next) {
    uploader(req, res, (err) => {
      if (!err) return next();

      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
          return res.status(413).json({
            error: `Book cover image exceeds the maximum allowed size of ${maxMb} MB.`,
            code: 'FILE_TOO_LARGE',
          });
        }
        return res.status(400).json({
          error: 'Invalid book cover upload. Upload at most one JPG, JPEG, or PNG image.',
          code: 'UPLOAD_ERROR',
        });
      }

      return next(err);
    });
  };
}
