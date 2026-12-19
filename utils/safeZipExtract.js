const path = require('path');

const MAX_ZIP_ENTRIES = 2000;
const MAX_UNCOMPRESSED_BYTES = 250 * 1024 * 1024;

function isUnsafeZipEntry(entryName) {
  const normalized = String(entryName || '').replace(/\\/g, '/');
  if (!normalized || normalized.includes('\0')) return true;
  if (path.isAbsolute(normalized)) return true;
  const parts = normalized.split('/');
  return parts.some((part) => part === '..');
}

function extractZipSafely(zip, extractPath) {
  const entries = zip.getEntries();
  if (entries.length > MAX_ZIP_ENTRIES) {
    const err = new Error(`ZIP contains too many files (max ${MAX_ZIP_ENTRIES})`);
    err.code = 'ZIP_TOO_MANY_ENTRIES';
    throw err;
  }

  let uncompressed = 0;
  for (const entry of entries) {
    if (isUnsafeZipEntry(entry.entryName)) {
      const err = new Error('ZIP contains an unsafe file path');
      err.code = 'ZIP_SLIP_BLOCKED';
      throw err;
    }
    uncompressed += Number(entry.header?.size || 0);
    if (uncompressed > MAX_UNCOMPRESSED_BYTES) {
      const err = new Error('ZIP uncompressed size exceeds the allowed limit');
      err.code = 'ZIP_TOO_LARGE';
      throw err;
    }
  }

  zip.extractAllTo(extractPath, true);
}

module.exports = {
  extractZipSafely,
  isUnsafeZipEntry,
  MAX_ZIP_ENTRIES,
  MAX_UNCOMPRESSED_BYTES
};
