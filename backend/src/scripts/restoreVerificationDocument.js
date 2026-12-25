import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';
import { getPool } from '../db/pool.js';
import {
  DEFAULT_MAX_FILE_BYTES,
  validateUploadedDocument,
} from '../utils/fileValidation.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORAGE_KEY_REGEX = /^[a-f0-9-]{36}\.(jpg|png|pdf)$/i;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--verification-id' && argv[i + 1]) {
      args.verificationId = argv[i + 1].trim();
      i += 1;
    } else if (token === '--file' && argv[i + 1]) {
      args.filePath = argv[i + 1].trim();
      i += 1;
    } else if (token === '--kind' && argv[i + 1]) {
      args.kind = argv[i + 1].trim().toLowerCase();
      i += 1;
    }
  }
  return args;
}

function guessMimeFromExt(ext) {
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.pdf') return 'application/pdf';
  return '';
}

async function main() {
  const { verificationId, filePath, kind = 'primary' } = parseArgs(
    process.argv.slice(2)
  );

  if (!verificationId || !UUID_REGEX.test(verificationId) || !filePath) {
    console.error(
      'Usage: node src/scripts/restoreVerificationDocument.js --verification-id <UUID> --file <LOCAL_FILE_PATH> [--kind primary|supporting]'
    );
    process.exit(1);
  }

  if (kind !== 'primary' && kind !== 'supporting') {
    console.error('ERROR: --kind must be either "primary" or "supporting".');
    process.exit(1);
  }

  const supabaseUrl = env.storage.supabaseUrl;
  const serviceRoleKey = env.storage.supabaseServiceRoleKey;
  const bucketName = env.storage.supabaseBucket || 'student-verifications';
  const maxBytes = env.storage.maxUploadBytes || DEFAULT_MAX_FILE_BYTES;

  if (!supabaseUrl || !serviceRoleKey || !bucketName) {
    console.error(
      'ERROR: Missing Supabase Storage configuration in backend/.env.'
    );
    console.error(
      'Required presence:',
      JSON.stringify({
        hasSupabaseUrl: Boolean(supabaseUrl),
        hasServiceRoleKey: Boolean(serviceRoleKey),
        hasBucket: Boolean(bucketName),
      })
    );
    process.exit(1);
  }

  // 1. Read and validate local file (size <= 5 MB + magic bytes + extension check)
  const resolvedFile = path.resolve(filePath);
  let buffer;
  try {
    buffer = await fs.readFile(resolvedFile);
  } catch (err) {
    console.error(`ERROR: Could not read local file at ${resolvedFile} (${err.code || err.message}).`);
    process.exit(1);
  }

  const ext = path.extname(resolvedFile).toLowerCase();
  const validation = validateUploadedDocument(
    {
      buffer,
      size: buffer.length,
      originalname: path.basename(resolvedFile),
      mimetype: guessMimeFromExt(ext),
    },
    maxBytes
  );

  if (!validation.valid) {
    console.error(`ERROR: Local file failed validation: ${validation.error}`);
    process.exit(1);
  }

  // 2. Read-only lookup of existing student_verifications record (NO DB writes!)
  const db = getPool();
  let record;
  try {
    const res = await db.query(
      `SELECT id, verification_status,
              document_storage_key, document_mime_type, document_size_bytes,
              supporting_document_storage_key, supporting_document_mime_type, supporting_document_size_bytes
         FROM student_verifications
        WHERE id = $1`,
      [verificationId]
    );
    record = res.rows[0];
  } finally {
    await db.end();
  }

  if (!record) {
    console.error(`ERROR: No student_verifications record found for ID ${verificationId}.`);
    process.exit(1);
  }

  const storageKey =
    kind === 'supporting'
      ? record.supporting_document_storage_key
      : record.document_storage_key;
  const expectedMime =
    kind === 'supporting'
      ? record.supporting_document_mime_type
      : record.document_mime_type;

  if (!storageKey || !STORAGE_KEY_REGEX.test(storageKey)) {
    console.error(
      `ERROR: Existing record does not have a valid ${kind} document_storage_key.`
    );
    process.exit(1);
  }

  if (expectedMime && validation.mimeType !== expectedMime) {
    console.error(
      `ERROR: File content type (${validation.mimeType}) does not match DB record MIME type (${expectedMime}).`
    );
    process.exit(1);
  }

  const folder = 'verifications';
  const objectPath = `${folder}/${storageKey}`;

  console.log(`Verification ID: ${record.id}`);
  console.log(`Status (unchanged): ${record.verification_status}`);
  console.log(`Bucket (private): ${bucketName}`);
  console.log(`Target object path: ${objectPath}`);
  console.log(`Validated file: ${validation.mimeType}, ${validation.sizeBytes} bytes`);

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 3. Check if object already exists — NEVER overwrite automatically!
  const { data: listData, error: listError } = await supabase.storage
    .from(bucketName)
    .list(folder, { search: storageKey, limit: 1 });

  if (listError) {
    console.error(
      'ERROR: Failed checking existing object in Supabase Storage:',
      listError.statusCode || listError.name || listError.message
    );
    process.exit(1);
  }

  if (Array.isArray(listData) && listData.some((item) => item.name === storageKey)) {
    console.error(
      `ABORTED: Object "${objectPath}" already exists in bucket "${bucketName}". Refusing to overwrite.`
    );
    process.exit(2);
  }

  // 4. Upload with upsert: false
  const { data: uploadData, error: uploadError } = await supabase.storage
    .from(bucketName)
    .upload(objectPath, buffer, {
      contentType: validation.mimeType,
      upsert: false,
      cacheControl: '0',
    });

  if (uploadError || !uploadData?.path) {
    console.error(
      'ERROR: Supabase Storage upload failed:',
      uploadError?.statusCode || uploadError?.name || uploadError?.message || 'unknown'
    );
    process.exit(1);
  }

  // 5. Verify download succeeds and byte length matches
  const { data: verifyBlob, error: verifyError } = await supabase.storage
    .from(bucketName)
    .download(objectPath);

  if (verifyError || !verifyBlob) {
    console.error(
      'ERROR: Upload completed, but verification download failed:',
      verifyError?.statusCode || verifyError?.name || verifyError?.message || 'unknown'
    );
    process.exit(1);
  }

  const downloadedBytes = Buffer.isBuffer(verifyBlob)
    ? verifyBlob.length
    : (await verifyBlob.arrayBuffer()).byteLength;

  if (downloadedBytes !== buffer.length) {
    console.error(
      `ERROR: Verification size mismatch (uploaded ${buffer.length} bytes, downloaded ${downloadedBytes} bytes).`
    );
    process.exit(1);
  }

  console.log('RESTORE SUCCESS: Document uploaded to private Supabase Storage and verified by download.');
  console.log(`Confirmed object size: ${downloadedBytes} bytes`);
  console.log('Database record was NOT modified (read-only lookup only).');
}

main().catch((err) => {
  console.error('Restoration failed:', err.code || err.name, err.message);
  process.exit(1);
});
