import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

const STORAGE_KEY_REGEX = /^[a-f0-9-]{36}\.(jpg|png|pdf)$/i;
const ALLOWED_FOLDERS = new Set(['verifications', 'books']);
const EXT_TO_MIME = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
};

function validateStorageKeyAndFolder(storageKey, folder = 'verifications') {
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
}

/**
 * Local private disk storage driver (development fallback).
 * Stores files outside any Express static root using random UUID keys.
 */
export function createLocalPrivateStorage({ baseDir }) {
  const resolvedBase = path.resolve(baseDir);

  function resolveSafePath(storageKey, folder = 'verifications') {
    validateStorageKeyAndFolder(storageKey, folder);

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
    getConfigStatus: () => ({
      hasLocalDir: Boolean(resolvedBase),
    }),

    async save({ buffer, extension, folder = 'verifications' }) {
      const cleanExt = extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
      if (!EXT_TO_MIME[cleanExt]) {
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
 * Private Supabase Storage driver (backend-only using service role / secret key).
 * Never exposes service role keys or public URLs to clients.
 * Fails closed with 503 if SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, or bucket is missing.
 */
export function createSupabasePrivateStorage({
  supabaseUrl,
  serviceRoleKey,
  bucketName = 'student-verifications',
  client: injectedClient = null,
}) {
  const configured = Boolean(
    injectedClient || (supabaseUrl && serviceRoleKey && bucketName)
  );
  let cachedClient = injectedClient;

  function getClient() {
    if (!configured) {
      const err = new Error(
        'Supabase Storage is not configured. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET in backend/.env.'
      );
      err.code = 'STORAGE_NOT_CONFIGURED';
      err.statusCode = 503;
      throw err;
    }

    if (!cachedClient) {
      cachedClient = createClient(supabaseUrl, serviceRoleKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });
    }
    return cachedClient;
  }

  function objectPath(storageKey, folder = 'verifications') {
    validateStorageKeyAndFolder(storageKey, folder);
    return `${folder}/${storageKey}`;
  }

  return {
    driverName: 'supabase',
    isConfigured: () => configured,
    // Strictly boolean presence flags — never exposes URLs, bucket secrets, or keys
    getConfigStatus: () => ({
      hasSupabaseUrl: Boolean(supabaseUrl),
      hasServiceRoleKey: Boolean(serviceRoleKey),
      hasBucket: Boolean(bucketName),
    }),

    async save({ buffer, extension, mimeType, folder = 'verifications' }) {
      const cleanExt = extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
      if (!EXT_TO_MIME[cleanExt]) {
        const err = new Error(`Unsupported storage extension: ${cleanExt}`);
        err.code = 'INVALID_FILE_TYPE';
        err.statusCode = 400;
        throw err;
      }

      const supabase = getClient();
      const storageKey = `${crypto.randomUUID()}${cleanExt}`;
      const targetKey = objectPath(storageKey, folder);
      const contentType = mimeType || EXT_TO_MIME[cleanExt];

      const { data, error } = await supabase.storage
        .from(bucketName)
        .upload(targetKey, buffer, {
          contentType,
          upsert: false,
          cacheControl: '0',
        });

      if (error || !data?.path) {
        console.error('Supabase Storage upload failed:', error?.statusCode || error?.name || 'unknown');
        const uploadErr = new Error(
          'Unable to store verification document securely right now. Please try again later.'
        );
        uploadErr.code = 'STORAGE_UPLOAD_FAILED';
        uploadErr.statusCode = 502;
        throw uploadErr;
      }

      return { storageKey };
    },

    async readBuffer(storageKey, folder = 'verifications') {
      const supabase = getClient();
      const targetKey = objectPath(storageKey, folder);

      const { data, error } = await supabase.storage
        .from(bucketName)
        .download(targetKey);

      if (error || !data) {
        const status = Number(error?.statusCode || error?.status || 0);
        const msg = String(error?.message || '').toLowerCase();
        if (status === 404 || status === 400 || msg.includes('not found')) {
          const notFound = new Error('Document file could not be located in private storage.');
          notFound.code = 'ENOENT';
          notFound.statusCode = 404;
          throw notFound;
        }
        console.error('Supabase Storage download failed:', error?.statusCode || error?.name || 'unknown');
        const dlErr = new Error('Unable to retrieve document from private storage.');
        dlErr.code = 'STORAGE_READ_FAILED';
        dlErr.statusCode = 502;
        throw dlErr;
      }

      if (Buffer.isBuffer(data)) return data;
      const arrayBuf = await data.arrayBuffer();
      return Buffer.from(arrayBuf);
    },

    async delete(storageKey, folder = 'verifications') {
      if (!storageKey || !configured) return;
      try {
        const supabase = getClient();
        const targetKey = objectPath(storageKey, folder);
        const { error } = await supabase.storage
          .from(bucketName)
          .remove([targetKey]);
        if (error) {
          console.error('Supabase Storage delete failed:', error?.statusCode || error?.name || 'unknown');
        }
      } catch (err) {
        console.error('Failed to delete private Supabase document:', err.code || err.name);
      }
    },

    async exists(storageKey, folder = 'verifications') {
      if (!storageKey || !configured) return false;
      try {
        validateStorageKeyAndFolder(storageKey, folder);
        const supabase = getClient();
        const { data, error } = await supabase.storage
          .from(bucketName)
          .list(folder, { search: storageKey, limit: 1 });
        if (error || !Array.isArray(data)) return false;
        return data.some((item) => item.name === storageKey);
      } catch {
        return false;
      }
    },
  };
}

/**
 * Factory selecting storage driver from environment configuration.
 * - STORAGE_DRIVER=supabase -> private Supabase Storage (fails closed if env vars missing)
 * - STORAGE_DRIVER=local -> local private disk storage
 * - STORAGE_DRIVER unset -> automatically uses Supabase when SUPABASE_URL + key + bucket are set, else local
 */
export function createStorageService(config = env) {
  const s = config.storage || {};
  const explicitDriver = (s.driver || '').trim().toLowerCase();
  const hasSupabaseCreds = Boolean(
    s.supabaseUrl && s.supabaseServiceRoleKey && s.supabaseBucket
  );

  if (explicitDriver === 'supabase' || (!explicitDriver && hasSupabaseCreds)) {
    return createSupabasePrivateStorage({
      supabaseUrl: s.supabaseUrl,
      serviceRoleKey: s.supabaseServiceRoleKey,
      bucketName: s.supabaseBucket || 'student-verifications',
    });
  }

  if (!explicitDriver || explicitDriver === 'local') {
    return createLocalPrivateStorage({ baseDir: s.localDir });
  }

  return {
    driverName: explicitDriver,
    isConfigured: () => false,
    getConfigStatus: () => ({ hasSupportedDriver: false }),
    async save() {
      const err = new Error(
        `Storage driver "${explicitDriver}" is not configured. Use STORAGE_DRIVER=supabase or STORAGE_DRIVER=local.`
      );
      err.code = 'STORAGE_NOT_CONFIGURED';
      err.statusCode = 503;
      throw err;
    },
    async readBuffer() {
      const err = new Error(`Storage driver "${explicitDriver}" is not configured.`);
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
