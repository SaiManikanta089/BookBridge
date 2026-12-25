import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';

const STORAGE_KEY_REGEX = /^[a-f0-9-]{36}\.(jpg|png|pdf)$/i;
const ALLOWED_FOLDERS = new Set(['verifications', 'books']);

/**
 * Local private disk storage driver.
 * Stores files outside any Express static root using random UUID keys.
 * Can be replaced with a private cloud object store (S3 / R2 / GCS)
 * implementing the same { save, readBuffer, delete, exists, driverName } interface.
 */
export function createLocalPrivateStorage({ baseDir }) {
  const resolvedBase = path.resolve(baseDir);

  function resolveSafePath(storageKey, folder = 'verifications') {
    if (!ALLOWED_FOLDERS.has(folder)) {
      const err = new Error('Invalid storage namespace.');
      err.code = 'INVALID_STORAGE_FOLDER';
      err.statusCode = 400;
      throw err;
    }

    if (!STORAGE_KEY_REGEX.test(String(storageKey || ''))) {
      const err = new Error('Invalid document storage key.');
      err.code = 'INVALID_STORAGE_KEY';
      err.statusCode = 400;
      throw err;
    }

    const bucketRoot = path.resolve(resolvedBase, folder);
    const fullPath = path.resolve(bucketRoot, storageKey);
    if (!fullPath.startsWith(bucketRoot + path.sep)) {
      const err = new Error('Forbidden storage path.');
      err.code = 'INVALID_STORAGE_PATH';
      err.statusCode = 403;
      throw err;
    }
    return fullPath;
  }

  return {
    driverName: 'local',
    isConfigured: () => true,

    async save({ buffer, extension, folder = 'verifications' }) {
      const cleanExt = extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
      if (!['.jpg', '.png', '.pdf'].includes(cleanExt)) {
        throw new Error(`Unsupported storage extension: ${cleanExt}`);
      }
      const storageKey = `${crypto.randomUUID()}${cleanExt}`;
      const targetPath = resolveSafePath(storageKey, folder);

      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, buffer, { mode: 0o600 });

      return { storageKey };
    },

    async readBuffer(storageKey, folder = 'verifications') {
      const targetPath = resolveSafePath(storageKey, folder);
      return fs.readFile(targetPath);
    },

    async delete(storageKey, folder = 'verifications') {
      if (!storageKey) return;
      try {
        const targetPath = resolveSafePath(storageKey, folder);
        await fs.unlink(targetPath);
      } catch (err) {
        if (err.code !== 'ENOENT') {
          console.error('Failed to delete private document:', err.code || err.message);
        }
      }
    },

    async exists(storageKey, folder = 'verifications') {
      try {
        const targetPath = resolveSafePath(storageKey, folder);
        await fs.access(targetPath);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/**
 * Factory selecting storage driver from environment configuration.
 * Throws a clear operational error for cloud drivers that are not yet wired
 * with credentials and SDKs (never fakes storage success).
 */
export function createStorageService(config = env) {
  const driver = config.storage?.driver || 'local';
  if (driver === 'local') {
    return createLocalPrivateStorage({ baseDir: config.storage.localDir });
  }

  return {
    driverName: driver,
    isConfigured: () => false,
    async save() {
      const err = new Error(
        `Storage driver "${driver}" is not configured yet. Set STORAGE_DRIVER=local for local private storage or integrate your cloud object storage SDK.`
      );
      err.code = 'STORAGE_NOT_CONFIGURED';
      err.statusCode = 503;
      throw err;
    },
    async readBuffer() {
      const err = new Error(`Storage driver "${driver}" is not configured.`);
      err.code = 'STORAGE_NOT_CONFIGURED';
      err.statusCode = 503;
      throw err;
    },
    async delete() {},
    async exists() {
      return false;
    },
  };
}

export const defaultStorageService = createStorageService(env);
