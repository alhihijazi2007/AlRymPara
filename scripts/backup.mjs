import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const STORE_PATH = path.join(ROOT, 'data', 'store.json');
const BACKUP_DIR = path.join(ROOT, 'backups');

const arg = process.argv[2] || 'backup';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

if (arg === 'restore') {
  const fileArg = process.argv[3];
  if (!fileArg) {
    console.error('Usage: node scripts/backup.mjs restore <backup-file.json>');
    process.exit(1);
  }
  const srcPath = path.resolve(ROOT, fileArg);
  if (!srcPath.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(srcPath)) {
    console.error('Backup file not found inside backups/ directory.');
    process.exit(1);
  }
  const buf = fs.readFileSync(srcPath);
  const parsed = JSON.parse(buf.toString('utf8'));
  if (!Array.isArray(parsed.products) || !Array.isArray(parsed.orders)) {
    console.error('Invalid backup format.');
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  const tmp = `${STORE_PATH}.restore.tmp`;
  fs.writeFileSync(tmp, buf, { mode: 0o600 });
  fs.renameSync(tmp, STORE_PATH);
  console.log(`RESTORE_OK file=${path.basename(srcPath)} products=${parsed.products.length} orders=${parsed.orders.length} sha256=${sha256(buf).slice(0, 16)}`);
  process.exit(0);
}

if (!fs.existsSync(STORE_PATH)) {
  console.error('No data/store.json found to back up.');
  process.exit(1);
}

fs.mkdirSync(BACKUP_DIR, { recursive: true });
const raw = fs.readFileSync(STORE_PATH);
const parsed = JSON.parse(raw.toString('utf8'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outFile = `store-${stamp}.json`;
const outPath = path.join(BACKUP_DIR, outFile);
const sum = sha256(raw);

fs.writeFileSync(outPath, raw, { mode: 0o600 });
fs.writeFileSync(path.join(BACKUP_DIR, `${outFile}.sha256`), `${sum}  ${outFile}\n`, { mode: 0o600 });

// Keep latest 14 backups to prevent disk bloat
const all = fs.readdirSync(BACKUP_DIR).filter((f) => /^store-.*\.json$/.test(f)).sort();
if (all.length > 14) {
  for (const old of all.slice(0, all.length - 14)) {
    fs.unlinkSync(path.join(BACKUP_DIR, old));
    const sumFile = path.join(BACKUP_DIR, `${old}.sha256`);
    if (fs.existsSync(sumFile)) fs.unlinkSync(sumFile);
  }
}

// Verify backup integrity immediately
const verifySum = sha256(fs.readFileSync(outPath));
if (verifySum !== sum) {
  console.error('BACKUP_VERIFY_FAILED');
  process.exit(1);
}
console.log(`BACKUP_OK file=backups/${outFile} bytes=${raw.length} products=${parsed.products?.length || 0} orders=${parsed.orders?.length || 0} sha256=${sum.slice(0, 16)}`);
