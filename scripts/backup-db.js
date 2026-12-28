/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const BACKUP_ROOT = path.resolve(__dirname, '../backups');
const RETENTION_DAYS = Math.max(1, Number(process.env.BACKUP_RETENTION_DAYS || 14));

function timestampLabel() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function pruneOldBackups() {
  if (!fs.existsSync(BACKUP_ROOT)) return 0;
  const cutoffMs = Date.now() - RETENTION_DAYS * 86400000;
  let removed = 0;
  for (const name of fs.readdirSync(BACKUP_ROOT)) {
    const full = path.join(BACKUP_ROOT, name);
    try {
      const stat = fs.statSync(full);
      if (stat.mtimeMs < cutoffMs) {
        fs.rmSync(full, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // ignore entry errors
    }
  }
  return removed;
}

function tryMongodump(mongoUri, outDir) {
  const res = spawnSync('mongodump', [`--uri=${mongoUri}`, `--out=${outDir}`, '--gzip'], {
    stdio: 'inherit',
  });
  return res.status === 0;
}

async function runJsonGzipBackup(mongoUri, stamp) {
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;
  const collections = await db.listCollections().toArray();
  const payload = {};
  const counts = {};

  for (const col of collections) {
    if (col.name.startsWith('system.')) continue;
    const docs = await db.collection(col.name).find({}).toArray();
    payload[col.name] = docs;
    counts[col.name] = docs.length;
  }

  const rawBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
  const gzBuffer = zlib.gzipSync(rawBuffer, { level: 9 });
  const fileName = `sci-backup-${stamp}.json.gz`;
  const filePath = path.join(BACKUP_ROOT, fileName);
  fs.writeFileSync(filePath, gzBuffer);

  const sha256 = crypto.createHash('sha256').update(gzBuffer).digest('hex');
  const manifest = {
    createdAt: new Date().toISOString(),
    database: db.databaseName,
    format: 'json.gz',
    file: fileName,
    bytes: gzBuffer.length,
    sha256,
    collections: counts,
  };
  fs.writeFileSync(
    path.join(BACKUP_ROOT, `sci-backup-${stamp}.manifest.json`),
    JSON.stringify(manifest, null, 2)
  );

  await mongoose.disconnect();
  return manifest;
}

async function main() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error('[Backup] MONGODB_URI is not set. Aborting backup.');
    process.exit(1);
  }

  fs.mkdirSync(BACKUP_ROOT, { recursive: true });
  const stamp = timestampLabel();
  const dumpDir = path.join(BACKUP_ROOT, `mongodump-${stamp}`);

  console.log(`[Backup] Starting database backup (${stamp})...`);
  if (tryMongodump(mongoUri, dumpDir)) {
    console.log(`[Backup] Completed via mongodump -> ${dumpDir}`);
  } else {
    console.log('[Backup] mongodump unavailable or failed; using pure-Node gzipped JSON fallback...');
    const manifest = await runJsonGzipBackup(mongoUri, stamp);
    console.log(
      `[Backup] Completed -> ${manifest.file} (${manifest.bytes} bytes, sha256: ${manifest.sha256.slice(0, 12)}...)`
    );
  }

  const pruned = pruneOldBackups();
  console.log(`[Backup] Retention check complete (${RETENTION_DAYS}d). Pruned ${pruned} old backup(s).`);
}

main().catch((err) => {
  console.error('[Backup] Failed:', err.message);
  process.exit(1);
});
