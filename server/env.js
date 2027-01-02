import fs from 'node:fs';
import path from 'node:path';

let loaded = false;

function parseEnvFile(filePath) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return;
  }
  if (!stat.isFile()) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

export function loadEnv(rootDir = process.cwd()) {
  if (loaded) return;
  loaded = true;

  // 1) Primary isolated secrets folder: .env/ (local only, strictly gitignored)
  const envDir = path.join(rootDir, '.env');
  if (fs.existsSync(envDir)) {
    let dirStat;
    try {
      dirStat = fs.statSync(envDir);
    } catch {
      dirStat = null;
    }
    if (dirStat && dirStat.isDirectory()) {
      const files = fs.readdirSync(envDir)
        .filter((f) => f.endsWith('.env') && !f.endsWith('.example'))
        .sort();
      for (const file of files) {
        parseEnvFile(path.join(envDir, file));
      }
      // Also support .env/secrets or .env/keys if named without extension
      for (const name of ['secrets.env', 'keys.env', 'api-keys.env']) {
        parseEnvFile(path.join(envDir, name));
      }
    } else if (dirStat && dirStat.isFile()) {
      parseEnvFile(envDir);
    }
  }

  // 2) Fallback for standard root .env.local (if present)
  parseEnvFile(path.join(rootDir, '.env.local'));
}
