import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT_DIR = process.cwd();
const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = IS_VERCEL ? path.join(os.tmpdir(), 'alrym-data') : path.join(ROOT_DIR, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const SEED_PATH = path.join(ROOT_DIR, 'server', 'seed.json');

const DEFAULT_SETTINGS = {
  storeName: 'AL-RYM PARA',
  whatsappNumber: '96181865489',
  instagramHandle: 'alrym_parapharmacy',
  mapsUrl: 'https://maps.app.goo.gl/hSMYk6un1inzMHaT6',
  currency: '$',
  deliveryFee: 3,
  freeDeliveryThreshold: 50,
  lowStockThreshold: 5,
  storeNotice: ''
};

// In-memory active visitor tracking (visitorId -> lastSeenMs)
const activeVisitors = new Map();
const ACTIVE_TTL_MS = 90 * 1000;

export function todayKey(date = new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function readSeedProducts() {
  try {
    if (fs.existsSync(SEED_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.error('[db] Failed to read seed.json:', err.message);
  }
  return [];
}

function buildInitialStore() {
  return {
    version: 1,
    products: readSeedProducts(),
    orders: [],
    visitors: {
      total: 0,
      daily: {},
      seenByDay: {}
    },
    settings: { ...DEFAULT_SETTINGS },
    sessions: {},
    revokedSessions: {}
  };
}

let cache = null;

export function getStore() {
  if (cache) return cache;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STORE_PATH)) {
    cache = buildInitialStore();
    saveStore(cache);
    return cache;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    cache = {
      version: 1,
      products: Array.isArray(raw.products) ? raw.products : readSeedProducts(),
      orders: Array.isArray(raw.orders) ? raw.orders : [],
      visitors: raw.visitors && typeof raw.visitors === 'object'
        ? {
            total: Number(raw.visitors.total) || 0,
            daily: raw.visitors.daily && typeof raw.visitors.daily === 'object' ? raw.visitors.daily : {},
            seenByDay: raw.visitors.seenByDay && typeof raw.visitors.seenByDay === 'object' ? raw.visitors.seenByDay : {}
          }
        : { total: 0, daily: {}, seenByDay: {} },
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
      sessions: raw.sessions && typeof raw.sessions === 'object' ? raw.sessions : {},
      revokedSessions: raw.revokedSessions && typeof raw.revokedSessions === 'object' ? raw.revokedSessions : {}
    };
  } catch (err) {
    console.error('[db] Corrupt store.json, rebuilding:', err.message);
    cache = buildInitialStore();
    saveStore(cache);
  }
  return cache;
}

export function saveStore(next = cache) {
  if (!next) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Prune old seenByDay sets beyond 45 days so store.json stays compact
  const dayKeys = Object.keys(next.visitors.seenByDay || {}).sort();
  if (dayKeys.length > 45) {
    for (const k of dayKeys.slice(0, dayKeys.length - 45)) {
      delete next.visitors.seenByDay[k];
    }
  }
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, STORE_PATH);
  try { fs.chmodSync(STORE_PATH, 0o600); } catch {}
  cache = next;
}

export function recordVisitor(visitorId, isPageView = false) {
  const store = getStore();
  const now = Date.now();
  activeVisitors.set(visitorId, now);

  // Prune expired active visitors
  for (const [vid, ts] of activeVisitors.entries()) {
    if (now - ts > ACTIVE_TTL_MS) activeVisitors.delete(vid);
  }

  const day = todayKey();
  if (!store.visitors.daily[day]) {
    store.visitors.daily[day] = { visitors: 0, views: 0 };
  }
  if (!Array.isArray(store.visitors.seenByDay[day])) {
    store.visitors.seenByDay[day] = [];
  }

  // Hash visitor ID so raw session/tracking cookies are never stored on disk
  const hashedVid = crypto.createHash('sha256').update(String(visitorId)).digest('hex').slice(0, 20);

  let dirty = false;
  if (isPageView) {
    store.visitors.daily[day].views = (store.visitors.daily[day].views || 0) + 1;
    dirty = true;
  }

  if (store.visitors.seenByDay[day].length < 20000 && !store.visitors.seenByDay[day].includes(hashedVid)) {
    store.visitors.seenByDay[day].push(hashedVid);
    store.visitors.daily[day].visitors = (store.visitors.daily[day].visitors || 0) + 1;
    store.visitors.total = (store.visitors.total || 0) + 1;
    dirty = true;
  }

  if (dirty) saveStore(store);

  return {
    liveVisitors: Math.max(1, activeVisitors.size),
    totalVisitors: store.visitors.total
  };
}

export function getLiveVisitorCount() {
  const now = Date.now();
  for (const [vid, ts] of activeVisitors.entries()) {
    if (now - ts > ACTIVE_TTL_MS) activeVisitors.delete(vid);
  }
  return activeVisitors.size;
}
