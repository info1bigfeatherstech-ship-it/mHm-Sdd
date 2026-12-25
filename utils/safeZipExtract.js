const path = require('path');
const fs = require('fs');

const MAX_ZIP_ENTRIES = 2000;
const MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB

function zipTooLargeError() {
  const err = new Error('ZIP uncompressed size exceeds the 1 GB limit');
  err.code = 'ZIP_TOO_LARGE';
  return err;
}

function measureExtractedBytes(dirPath) {
  let total = 0;
  if (!dirPath || !fs.existsSync(dirPath)) return 0;

  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    const names = fs.readdirSync(current);
    for (const name of names) {
      const fullPath = path.join(current, name);
      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        const err = new Error('ZIP contains an unsafe file path');
        err.code = 'ZIP_SLIP_BLOCKED';
        throw err;
      }
      if (stat.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      total += stat.size;
      if (total > MAX_UNCOMPRESSED_BYTES) {
        throw zipTooLargeError();
      }
    }
  }
  return total;
}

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
      throw zipTooLargeError();
    }
  }

  zip.extractAllTo(extractPath, true);

  // Header sizes can be wrong or spoofed. Recheck the bytes actually written to disk.
  measureExtractedBytes(extractPath);
}

module.exports = {
  extractZipSafely,
  isUnsafeZipEntry,
  MAX_ZIP_ENTRIES,
  MAX_UNCOMPRESSED_BYTES
};
