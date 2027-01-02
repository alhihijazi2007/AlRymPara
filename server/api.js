import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { loadEnv } from './env.js';
import { getStore, saveStore, recordVisitor, getLiveVisitorCount, todayKey } from './db.js';

loadEnv();

const ROOT_DIR = process.cwd();
const UPLOADS_DIR = path.join(ROOT_DIR, 'public', 'images', 'uploads');

const SESSION_COOKIE = 'alrym_admin_session';
const CSRF_COOKIE = 'alrym_csrf';
const VISITOR_COOKIE = 'alrym_vid';
const MY_ORDERS_COOKIE = 'alrym_my_orders';
const MY_ORDERS_TTL_SEC = 30 * 24 * 60 * 60; // 30 days for customer's own order receipts
const MAX_MY_ORDERS_COOKIE_IDS = 20;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours max active tab session
const MAX_FAILED_ATTEMPTS = 5;
const MAX_GLOBAL_FAILED_LOGINS = 25;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ORDERS_STORE = 5000;

const IS_PROD = () => Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production';

// In-memory brute-force, sliding-window rate limits & hard daily spend/quota caps
const loginAttempts = new Map();
const rateLimitBuckets = new Map();
let dailyQuotas = { day: todayKey(), requests: 0, orders: 0, uploads: 0 };
let globalLoginFails = { count: 0, firstAttempt: 0, lockedUntil: 0 };
let warnedLegacyPlaintext = false;

function getDailyQuotaCaps() {
  const toPos = (raw, fallback) => {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
  };
  return {
    maxRequests: toPos(process.env.API_DAILY_MAX_REQUESTS, 10000),
    maxOrders: toPos(process.env.API_DAILY_MAX_ORDERS, 200),
    maxUploads: toPos(process.env.API_DAILY_MAX_UPLOADS, 100)
  };
}

function getDailyQuotaBucket() {
  const day = todayKey();
  if (dailyQuotas.day !== day) {
    dailyQuotas = { day, requests: 0, orders: 0, uploads: 0 };
  }
  return dailyQuotas;
}

function secondsUntilUtcMidnight() {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0);
  return Math.max(60, Math.ceil((next - now.getTime()) / 1000));
}

function readOwnOrderIds(req) {
  const cookies = parseCookies(req);
  const raw = cookies[MY_ORDERS_COOKIE];
  const parsed = verifySignedPayload(raw);
  if (!parsed || parsed.typ !== 'my_orders' || !Array.isArray(parsed.ids)) return [];
  return parsed.ids.filter((id) => typeof id === 'string' && /^AR-[0-9]+$/.test(id)).slice(0, MAX_MY_ORDERS_COOKIE_IDS);
}

function signOwnOrderIds(ids) {
  const unique = [...new Set(ids.filter((id) => typeof id === 'string' && /^AR-[0-9]+$/.test(id)))].slice(0, MAX_MY_ORDERS_COOKIE_IDS);
  return signPayload({ typ: 'my_orders', ids: unique, exp: Date.now() + MY_ORDERS_TTL_SEC * 1000 });
}

// =========================================================================
// STRUCTURED SECURITY AUDIT LOGGER (NEVER logs passwords, cookies, or tokens)
// =========================================================================
export function logSecurityEvent(level, event, details = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(details)) {
    if (/pass|secret|token|cookie|auth|body/i.test(k)) continue;
    safe[k] = typeof v === 'string' ? v.slice(0, 180) : v;
  }
  const entry = JSON.stringify({ ts: new Date().toISOString(), level, event, ...safe });
  if (level === 'error' || level === 'warn') console.warn(entry);
  else console.log(entry);
}

// =========================================================================
// PASSWORD HASHING (salted scrypt — built-in Node crypto, zero native deps)
// =========================================================================
export function hashPasswordScrypt(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const N = 16384;
  const r = 8;
  const p = 1;
  const key = crypto.scryptSync(String(plain), salt, 64, { N, r, p }).toString('hex');
  return `scrypt$${N}$${r}$${p}$${salt}$${key}`;
}

function verifyScryptHash(input, stored) {
  if (typeof input !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!Number.isInteger(N) || N < 1024 || N > 65536 || !Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 4) return false;
  if (!/^[a-f0-9]{16,64}$/i.test(salt) || !/^[a-f0-9]{128}$/i.test(expectedHex)) return false;
  try {
    const derived = crypto.scryptSync(input, salt, expectedHex.length / 2, { N, r, p });
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function isAdminPasswordConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD_HASH || process.env.ADMIN_PASSWORD);
}

function verifyAdminPassword(input) {
  if (typeof input !== 'string' || !input.length) return false;
  if (process.env.ADMIN_PASSWORD_HASH) {
    return verifyScryptHash(input, process.env.ADMIN_PASSWORD_HASH.trim());
  }
  const plain = process.env.ADMIN_PASSWORD;
  if (typeof plain === 'string' && plain.length > 0) {
    if (!warnedLegacyPlaintext) {
      warnedLegacyPlaintext = true;
      logSecurityEvent('warn', 'auth.legacy_plaintext_env', { note: 'Prefer ADMIN_PASSWORD_HASH (scrypt) over plaintext ADMIN_PASSWORD.' });
    }
    const a = crypto.createHash('sha256').update(input).digest();
    const b = crypto.createHash('sha256').update(plain).digest();
    return crypto.timingSafeEqual(a, b);
  }
  return false;
}

// =========================================================================
// SESSION & CSRF TOKENS (HMAC-SHA256 signed, expiring, revocable)
// =========================================================================
function getSessionSecret() {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (IS_PROD()) {
    throw Object.assign(new Error('Server SESSION_SECRET is missing or too short (min 32 chars).'), { status: 500 });
  }
  if (s && s.length >= 16) return s;
  if (!globalThis.__alrymDevSecret) {
    globalThis.__alrymDevSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__alrymDevSecret;
}

function signPayload(obj) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySignedPayload(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const dot = rawToken.indexOf('.');
  if (dot <= 0) return null;
  const payload = rawToken.slice(0, dot);
  const sig = rawToken.slice(dot + 1);
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.exp || Number(data.exp) < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function signSessionToken(sessionId, expiresAt) {
  return signPayload({ sid: sessionId, exp: expiresAt, typ: 'sess' });
}

function verifySessionToken(rawToken) {
  const data = verifySignedPayload(rawToken);
  if (!data || data.typ !== 'sess' || !data.sid) return null;
  const store = getStore();
  if (store.revokedSessions && store.revokedSessions[data.sid]) return null;
  return data.sid;
}

function generateCsrfToken(sessionId = 'pre') {
  return signPayload({ sid: sessionId, nonce: crypto.randomBytes(12).toString('hex'), exp: Date.now() + SESSION_TTL_MS, typ: 'csrf' });
}

function verifyCsrfPair(req, expectedSid) {
  const cookies = parseCookies(req);
  const cookieToken = cookies[CSRF_COOKIE];
  const headerToken = String(req.headers['x-csrf-token'] || '');
  if (!cookieToken || !headerToken) return false;
  const a = Buffer.from(cookieToken, 'utf8');
  const b = Buffer.from(headerToken, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  const parsed = verifySignedPayload(cookieToken);
  if (!parsed || parsed.typ !== 'csrf') return false;
  if (expectedSid && parsed.sid !== expectedSid) return false;
  return true;
}

// =========================================================================
// COOKIES, HEADERS, CORS, CSRF ORIGIN CHECK & RATE LIMITING
// =========================================================================
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function isHttpsRequest(req) {
  if (req.socket && req.socket.encrypted) return true;
  const xf = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (xf === 'https') return true;
  return process.env.FORCE_SECURE_COOKIES === 'true';
}

function buildCookie(name, value, { maxAgeSec, httpOnly = true, req }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Strict'];
  if (httpOnly) parts.push('HttpOnly');
  if (maxAgeSec !== undefined) parts.push(`Max-Age=${maxAgeSec}`);
  if (isHttpsRequest(req) || IS_PROD()) parts.push('Secure');
  return parts.join('; ');
}

function getClientIp(req) {
  // Only trust forwarded IP headers behind a verified proxy (Vercel or explicit TRUST_PROXY=true)
  if (process.env.VERCEL || process.env.TRUST_PROXY === 'true') {
    const vIp = String(req.headers['x-vercel-forwarded-for'] || '').split(',')[0].trim();
    if (vIp) return vIp;
    const realIp = String(req.headers['x-real-ip'] || '').trim();
    if (realIp) return realIp;
    const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xf) return xf;
  }
  return req.socket?.remoteAddress || 'unknown';
}

function getAllowedOrigins(req) {
  const set = new Set(['https://al-rym-para.vercel.app']);
  if (process.env.VERCEL_URL) {
    set.add(`https://${process.env.VERCEL_URL}`);
  }
  if (process.env.VERCEL_BRANCH_URL) {
    set.add(`https://${process.env.VERCEL_BRANCH_URL}`);
  }
  if (process.env.ALLOWED_ORIGINS) {
    for (const o of process.env.ALLOWED_ORIGINS.split(',')) {
      const t = o.trim().replace(/\/+$/, '');
      if (t) set.add(t);
    }
  }
  const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  if (reqHost) {
    const proto = isHttpsRequest(req) ? 'https' : 'http';
    set.add(`${proto}://${reqHost}`);
    if (!IS_PROD()) set.add(`http://${reqHost}`);
  }
  if (!IS_PROD()) {
    set.add('http://localhost:4173');
    set.add('http://127.0.0.1:4173');
  }
  return set;
}

function checkOriginAndCors(req, res, isMutating) {
  const originHeader = req.headers.origin ? String(req.headers.origin).replace(/\/+$/, '') : '';
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const allowed = getAllowedOrigins(req);

  if (isMutating && secFetchSite === 'cross-site') {
    logSecurityEvent('warn', 'csrf.rejected', { ip: getClientIp(req), reason: 'sec-fetch-site', path: req.url });
    sendJson(req, res, 403, { error: 'Cross-site request blocked.' });
    return { blocked: true };
  }

  if (originHeader) {
    if (!allowed.has(originHeader)) {
      logSecurityEvent('warn', 'cors.rejected', { ip: getClientIp(req), origin: originHeader, path: req.url });
      sendJson(req, res, 403, { error: 'Origin not allowed.' });
      return { blocked: true };
    }
    return {
      blocked: false,
      corsHeaders: {
        'Access-Control-Allow-Origin': originHeader,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token',
        'Vary': 'Origin'
      }
    };
  }

  if (isMutating && req.headers.referer) {
    try {
      const refOrigin = new URL(String(req.headers.referer)).origin;
      if (!allowed.has(refOrigin)) {
        logSecurityEvent('warn', 'csrf.rejected', { ip: getClientIp(req), reason: 'referer', refOrigin, path: req.url });
        sendJson(req, res, 403, { error: 'Cross-site request blocked.' });
        return { blocked: true };
      }
    } catch {
      sendJson(req, res, 403, { error: 'Invalid referer header.' });
      return { blocked: true };
    }
  }

  return { blocked: false, corsHeaders: { 'Vary': 'Origin' } };
}

function checkRateLimit(bucketKey, maxHits, windowMs) {
  const now = Date.now();
  // Periodic pruning so the map stays small
  if (rateLimitBuckets.size > 2000) {
    for (const [k, v] of rateLimitBuckets.entries()) {
      if (v.resetAt <= now) rateLimitBuckets.delete(k);
    }
  }
  let entry = rateLimitBuckets.get(bucketKey);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 1, resetAt: now + windowMs };
    rateLimitBuckets.set(bucketKey, entry);
    return { allowed: true, retrySec: 0 };
  }
  entry.count += 1;
  if (entry.count > maxHits) {
    return { allowed: false, retrySec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retrySec: 0 };
}

function sendJson(req, res, status, data, extraHeaders = {}, isAdminRoute = false) {
  const payload = JSON.stringify(data);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=()',
    'X-DNS-Prefetch-Control': 'off',
    'X-Permitted-Cross-Domain-Policies': 'none',
    ...extraHeaders
  };
  if (isHttpsRequest(req) || IS_PROD()) {
    headers['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains; preload';
  }
  if (isAdminRoute) {
    headers['X-Robots-Tag'] = 'noindex, nofollow, noarchive';
  }
  res.writeHead(status, headers);
  res.end(payload);
}

function readJsonBody(req, maxBytes = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
        if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > maxBytes) {
          return reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        }
        return resolve(req.body);
      }
      const rawText = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
      if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
        return reject(Object.assign(new Error('Payload too large'), { status: 413 }));
      }
      if (!rawText) return resolve({});
      try {
        return resolve(JSON.parse(rawText));
      } catch {
        return reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    }
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', (err) => {
      if (!settled) { settled = true; reject(err); }
    });
  });
}

function requireAdmin(req, res, corsHeaders) {
  const cookies = parseCookies(req);
  const sessionId = verifySessionToken(cookies[SESSION_COOKIE]);
  if (!sessionId) {
    logSecurityEvent('warn', 'auth.unauthorized', { ip: getClientIp(req), method: req.method, path: req.url });
    sendJson(req, res, 401, { error: 'Unauthorized. Please log in.' }, corsHeaders, true);
    return null;
  }
  return sessionId;
}

function sanitizeControlChars(str) {
  return String(str || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

function hasValidImageMagicBytes(mime, buf) {
  if (!buf || !buf.length) return false;
  if (mime === 'image/png') return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'image/jpeg') return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/webp') return buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  return false;
}

function isSafeImagePath(val) {
  if (!val || typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//') && !trimmed.includes('..') && !trimmed.includes('\\');
  const dm = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
  if (dm) {
    if (trimmed.length > 2 * 1024 * 1024) return false;
    return hasValidImageMagicBytes(dm[1], Buffer.from(dm[2], 'base64'));
  }
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isSafeMapsUrl(val) {
  if (!val) return true;
  try {
    const u = new URL(val);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    const p = u.pathname.toLowerCase();
    if (host === 'maps.google.com' || host === 'maps.app.goo.gl' || host === 'maps.apple.com' || host === 'waze.com' || host === 'www.waze.com' || host === 'openstreetmap.org' || host === 'www.openstreetmap.org') {
      return true;
    }
    if ((host === 'google.com' || host === 'www.google.com' || host === 'goo.gl') && p.startsWith('/maps')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function safeDecodeId(raw) {
  try {
    const decoded = decodeURIComponent(raw);
    if (!decoded || decoded.length > 180 || /[\x00-\x1f\x7f]/.test(decoded)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function slugifyId(str) {
  return String(str || 'product')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'product';
}

// =========================================================================
// ZOD SCHEMAS (strict server-side validation & control-char sanitization)
// =========================================================================
const cleanText = (min, max, msg) =>
  z.string().transform(sanitizeControlChars).pipe(z.string().min(min, msg).max(max));

const optCleanText = (max) =>
  z.string().transform(sanitizeControlChars).pipe(z.string().max(max)).optional().default('');

const loginSchema = z.object({
  password: z.string().min(1, 'Password is required').max(200)
});

const trackSchema = z.object({
  pageView: z.boolean().optional().default(false)
});

const productSchema = z.object({
  name: cleanText(1, 140, 'Product name is required'),
  description: optCleanText(800),
  brand: cleanText(1, 60, 'Category / brand is required'),
  category: z.string().transform(sanitizeControlChars).pipe(z.string().max(60)).optional(),
  vol: optCleanText(40),
  price: z.coerce.number().finite().min(0, 'Price cannot be negative').max(100000),
  discountPrice: z.union([z.null(), z.literal(''), z.coerce.number().finite().min(0, 'Discount price cannot be negative').max(100000)]).optional(),
  stock: z.coerce.number().int('Stock must be a whole number').min(0, 'Stock cannot be negative').max(1000000),
  inStock: z.boolean().optional().default(true),
  image: z.string().trim().min(1, 'Product image is required').max(2 * 1024 * 1024).refine(isSafeImagePath, 'Image must be a valid relative path, PNG/JPEG/WebP data URI, or http(s) URL')
}).refine((val) => {
  if (val.discountPrice === null || val.discountPrice === undefined || val.discountPrice === '') return true;
  if (val.price <= 0) return Number(val.discountPrice) === 0;
  return Number(val.discountPrice) < val.price;
}, {
  message: 'Discount price must be lower than regular price',
  path: ['discountPrice']
});

const orderItemInputSchema = z.object({
  id: cleanText(1, 160, 'Invalid product id'),
  qty: z.coerce.number().int().min(1).max(99)
});

const publicOrderSchema = z.object({
  customerName: cleanText(2, 100, 'Please enter your full name'),
  customerPhone: z.string().transform(sanitizeControlChars).pipe(z.string().regex(/^[0-9+\s()-]{7,24}$/, 'Please enter a valid phone number')),
  fulfillment: z.enum(['delivery', 'pickup']).optional().default('delivery'),
  city: optCleanText(80),
  address: optCleanText(240),
  locationUrl: z.string().trim().max(320).optional().default('').refine(isSafeMapsUrl, 'Please enter a valid Google Maps, Apple Maps, or Waze link'),
  paymentMethod: z.enum(['Cash on Delivery', 'Cash on Pickup', 'Whish Money']).optional().default('Cash on Delivery'),
  paymentCurrency: z.enum(['USD', 'LBP']).optional().default('USD'),
  notes: optCleanText(400),
  items: z.array(orderItemInputSchema).min(1, 'Order must contain at least one item').max(50)
}).superRefine((data, ctx) => {
  if (data.fulfillment === 'delivery') {
    if (!data.city || data.city.length < 2) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Please select or enter your city / area', path: ['city'] });
    }
    if (!data.address || data.address.length < 4) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Please enter your street, building, or landmark', path: ['address'] });
    }
  }
});

const manualOrderSchema = z.object({
  customerName: cleanText(1, 100, 'Customer name is required'),
  customerPhone: optCleanText(32),
  notes: optCleanText(400),
  status: z.enum(['Pending', 'Processing', 'Completed', 'Cancelled']).optional().default('Pending'),
  items: z.array(z.object({
    id: z.string().transform(sanitizeControlChars).pipe(z.string().max(160)).optional(),
    name: cleanText(1, 140, 'Item name is required'),
    qty: z.coerce.number().int().min(1).max(99),
    unitPrice: z.coerce.number().finite().min(0).max(100000)
  })).min(1).max(50)
});

const orderStatusSchema = z.object({
  status: z.enum(['Pending', 'Processing', 'Completed', 'Cancelled'])
});

const settingsSchema = z.object({
  storeName: cleanText(1, 80, 'Store name is required'),
  whatsappNumber: z.string().transform(sanitizeControlChars).pipe(z.string().regex(/^[0-9+\s()-]{6,22}$/, 'Enter a valid WhatsApp number')),
  instagramHandle: z.string().transform(sanitizeControlChars).pipe(z.string().regex(/^[a-zA-Z0-9._]{1,60}$/, 'Enter a valid Instagram username')),
  mapsUrl: z.string().trim().url('Enter a valid Google Maps URL').refine((u) => u.startsWith('https://') || u.startsWith('http://'), 'URL must start with http:// or https://'),
  currency: z.enum(['$', '€', 'LBP']),
  deliveryFee: z.coerce.number().finite().min(0, 'Delivery fee cannot be negative').max(1000).optional().default(3),
  freeDeliveryThreshold: z.coerce.number().finite().min(0, 'Threshold cannot be negative').max(100000).optional().default(50),
  lowStockThreshold: z.coerce.number().int().min(1).max(100),
  storeNotice: optCleanText(240)
});

const uploadSchema = z.object({
  filename: z.string().trim().max(120).optional().default('image.png'),
  dataUrl: z.string().min(30).max(6 * 1024 * 1024)
});

function formatZodError(err) {
  const fieldErrors = {};
  for (const issue of err.issues || []) {
    const key = issue.path.join('.') || 'form';
    if (!fieldErrors[key]) fieldErrors[key] = issue.message;
  }
  const firstMsg = (err.issues && err.issues[0]?.message) || 'Validation failed';
  return { error: firstMsg, fields: fieldErrors };
}

function effectivePrice(item) {
  const p = Number(item.price) || 0;
  const d = item.discountPrice !== null && item.discountPrice !== undefined ? Number(item.discountPrice) : null;
  if (d !== null && d > 0 && d < p) return d;
  return p;
}

function buildOverviewData(range = '7d') {
  const store = getStore();
  const now = new Date();
  const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const prevMonth = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
  const today = todayKey(now);

  let totalSales = 0;
  let monthSales = 0;
  let prevMonthSales = 0;
  let todaySales = 0;
  let pendingOrders = 0;
  let processingOrders = 0;
  let completedOrders = 0;
  let cancelledOrders = 0;

  const salesByDay = {};
  const ordersByDay = {};

  for (const o of store.orders) {
    const dKey = String(o.createdAt || '').slice(0, 10);
    const mKey = dKey.slice(0, 7);
    const amt = Number(o.total) || 0;
    if (o.status === 'Pending') pendingOrders++;
    else if (o.status === 'Processing') processingOrders++;
    else if (o.status === 'Completed') completedOrders++;
    else if (o.status === 'Cancelled') cancelledOrders++;

    if (o.status !== 'Cancelled') {
      totalSales += amt;
      if (mKey === currentMonth) monthSales += amt;
      if (mKey === prevMonth) prevMonthSales += amt;
      if (dKey === today) todaySales += amt;
      salesByDay[dKey] = (salesByDay[dKey] || 0) + amt;
      ordersByDay[dKey] = (ordersByDay[dKey] || 0) + 1;
    }
  }

  let salesDeltaPct = 0;
  if (prevMonthSales > 0) {
    salesDeltaPct = Math.round(((monthSales - prevMonthSales) / prevMonthSales) * 100);
  } else if (monthSales > 0) {
    salesDeltaPct = 100;
  }

  const dailyMap = store.visitors.daily || {};
  let keys = [];
  if (range === 'all') {
    const allKeys = new Set([...Object.keys(dailyMap), ...Object.keys(salesByDay), today]);
    const sorted = [...allKeys].filter(Boolean).sort();
    if (sorted.length < 7) {
      for (let i = 6; i >= 0; i--) {
        const dt = new Date(now.getTime() - i * 86400000);
        allKeys.add(todayKey(dt));
      }
    }
    keys = [...allKeys].filter(Boolean).sort();
  } else {
    const days = range === '30d' ? 30 : 7;
    for (let i = days - 1; i >= 0; i--) {
      const dt = new Date(now.getTime() - i * 86400000);
      keys.push(todayKey(dt));
    }
  }

  const series = keys.map((day) => ({
    date: day,
    label: day.slice(5),
    visitors: Number(dailyMap[day]?.visitors) || 0,
    views: Number(dailyMap[day]?.views) || 0,
    sales: Number((salesByDay[day] || 0).toFixed(2)),
    orders: ordersByDay[day] || 0
  }));

  const lowThresh = Number(store.settings.lowStockThreshold) || 5;
  const totalProducts = store.products.length;
  let inStockProducts = 0;
  let lowStockProducts = 0;
  let outOfStockProducts = 0;
  for (const p of store.products) {
    if (!p.inStock || p.stock <= 0) outOfStockProducts++;
    else {
      inStockProducts++;
      if (p.stock <= lowThresh) lowStockProducts++;
    }
  }

  const recentOrders = [...store.orders]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 8);

  return {
    kpis: {
      liveVisitors: getLiveVisitorCount(),
      totalVisitors: store.visitors.total || 0,
      todayVisitors: Number(dailyMap[today]?.visitors) || 0,
      totalSales: Number(totalSales.toFixed(2)),
      monthSales: Number(monthSales.toFixed(2)),
      prevMonthSales: Number(prevMonthSales.toFixed(2)),
      todaySales: Number(todaySales.toFixed(2)),
      salesDeltaPct,
      totalOrders: store.orders.length,
      pendingOrders,
      processingOrders,
      completedOrders,
      cancelledOrders,
      totalProducts,
      inStockProducts,
      lowStockProducts,
      outOfStockProducts
    },
    series,
    recentOrders,
    settings: store.settings
  };
}

function validateAndSaveImageUpload(dataUrl, filename = 'image.png') {
  const baseName = path.basename(String(filename || 'image.png')).toLowerCase();
  if (baseName.includes('.')) {
    const extParts = baseName.split('.').slice(1);
    const allowedExt = new Set(['png', 'jpg', 'jpeg', 'webp']);
    // Reject double extensions like shell.php.png or executable extensions
    if (extParts.length !== 1 || !allowedExt.has(extParts[0])) {
      throw Object.assign(new Error('Invalid file extension. Only .png, .jpg, .jpeg, or .webp files are allowed.'), { status: 400 });
    }
  }

  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    throw Object.assign(new Error('Only PNG, JPEG, or WebP images are supported.'), { status: 400 });
  }
  const mime = match[1];
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length === 0 || buf.length > 4 * 1024 * 1024) {
    throw Object.assign(new Error('Image size must be under 4 MB.'), { status: 400 });
  }

  // Strict magic-byte signature verification
  const isPng = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isWebp = buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';

  let ext = null;
  if (mime === 'image/png' && isPng) ext = '.png';
  else if (mime === 'image/jpeg' && isJpg) ext = '.jpg';
  else if (mime === 'image/webp' && isWebp) ext = '.webp';

  if (!ext) {
    throw Object.assign(new Error('Uploaded file signature does not match an image format.'), { status: 400 });
  }

  if (process.env.VERCEL) {
    if (buf.length > 1.2 * 1024 * 1024) {
      throw Object.assign(new Error('Image must be under 1.2 MB on serverless hosting (or paste an image URL).'), { status: 400 });
    }
    return dataUrl;
  }

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const fileName = `upload-${crypto.randomUUID()}${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, fileName), buf, { mode: 0o600 });
  return `/images/uploads/${fileName}`;
}

export async function handleApiRequest(req, res) {
  loadEnv();
  const parsedUrl = new URL(req.url || '/', 'http://localhost');
  const pathname = parsedUrl.pathname;
  const method = (req.method || 'GET').toUpperCase();
  const isAdminRoute = pathname.startsWith('/api/admin/');
  const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  const ip = getClientIp(req);

  // Enforce HTTPS behind TLS-terminating proxies in production
  const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (IS_PROD() && xfProto === 'http') {
    logSecurityEvent('warn', 'http.rejected', { ip, path: pathname });
    return sendJson(req, res, 403, { error: 'HTTPS is required.' }, {}, isAdminRoute);
  }

  // Strict CORS + Cross-Site CSRF Origin Check
  const corsCheck = checkOriginAndCors(req, res, isMutating);
  if (corsCheck.blocked) return true;
  const corsHeaders = corsCheck.corsHeaders;

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      ...corsHeaders,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    });
    res.end();
    return true;
  }

  // Require application/json strictly on body-bearing mutating routes (exempt bodyless logout)
  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && pathname !== '/api/admin/logout') {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (!ct.includes('application/json')) {
      logSecurityEvent('warn', 'content_type.rejected', { ip, path: pathname, ct: ct || 'missing' });
      return sendJson(req, res, 415, { error: 'Content-Type must be application/json.' }, corsHeaders, isAdminRoute);
    }
  }

  try {
    // Hard global daily API request quota cap (prevents runaway traffic/billing spikes)
    const quota = getDailyQuotaBucket();
    const caps = getDailyQuotaCaps();
    quota.requests += 1;
    if (quota.requests > caps.maxRequests) {
      logSecurityEvent('warn', 'quota.daily_exceeded', { ip, kind: 'requests', count: quota.requests, cap: caps.maxRequests });
      return sendJson(req, res, 429, { error: 'Daily API request limit reached. Please try again tomorrow.' }, { ...corsHeaders, 'Retry-After': String(secondsUntilUtcMidnight()) }, isAdminRoute);
    }

    // -----------------------------------------------------------------------
    // PUBLIC STOREFRONT ENDPOINTS (ZERO cross-user personal data exposed!)
    // -----------------------------------------------------------------------
    if (pathname === '/api/my-orders' && method === 'GET') {
      const rl = checkRateLimit(`pub-my-orders:${ip}`, 30, 60 * 1000);
      if (!rl.allowed) {
        logSecurityEvent('warn', 'rate_limit.exceeded', { ip, path: pathname });
        return sendJson(req, res, 429, { error: 'Too many requests.' }, { ...corsHeaders, 'Retry-After': String(rl.retrySec) });
      }
      // Strictly reject any attempt to query another user's order via URL params
      for (const forbidden of ['id', 'orderId', 'order_id', 'phone', 'customerPhone', 'name', 'customerName', 'email']) {
        if (parsedUrl.searchParams.has(forbidden)) {
          logSecurityEvent('warn', 'isolation.rejected', { ip, path: pathname, param: forbidden });
          return sendJson(req, res, 403, { error: 'You can only view orders placed from your own browser.' }, corsHeaders);
        }
      }
      const ownIds = new Set(readOwnOrderIds(req));
      if (ownIds.size === 0) {
        return sendJson(req, res, 200, { orders: [] }, corsHeaders);
      }
      const store = getStore();
      const mine = store.orders
        .filter((o) => ownIds.has(o.id))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return sendJson(req, res, 200, { orders: mine }, corsHeaders);
    }

    if (pathname === '/api/orders' && method === 'GET') {
      logSecurityEvent('warn', 'isolation.rejected', { ip, path: pathname });
      return sendJson(req, res, 403, { error: 'Access denied. Orders are private.' }, corsHeaders);
    }

    if (pathname.startsWith('/api/orders/') && method === 'GET') {
      logSecurityEvent('warn', 'isolation.rejected', { ip, path: pathname });
      return sendJson(req, res, 403, { error: 'Access denied. Orders are private.' }, corsHeaders);
    }

    if (pathname === '/api/products' && method === 'GET') {
      const rl = checkRateLimit(`pub-products:${ip}`, 120, 60 * 1000);
      if (!rl.allowed) {
        logSecurityEvent('warn', 'rate_limit.exceeded', { ip, path: pathname });
        return sendJson(req, res, 429, { error: 'Too many requests. Please slow down.' }, { ...corsHeaders, 'Retry-After': String(rl.retrySec) });
      }
      const store = getStore();
      return sendJson(req, res, 200, {
        products: store.products,
        settings: {
          storeName: store.settings.storeName,
          whatsappNumber: store.settings.whatsappNumber,
          instagramHandle: store.settings.instagramHandle,
          mapsUrl: store.settings.mapsUrl,
          currency: store.settings.currency,
          deliveryFee: Number(store.settings.deliveryFee ?? 3),
          freeDeliveryThreshold: Number(store.settings.freeDeliveryThreshold ?? 50),
          storeNotice: store.settings.storeNotice
        }
      }, corsHeaders);
    }

    if (pathname === '/api/track' && method === 'POST') {
      const rl = checkRateLimit(`pub-track:${ip}`, 60, 60 * 1000);
      if (!rl.allowed) {
        return sendJson(req, res, 429, { error: 'Rate limit exceeded.' }, { ...corsHeaders, 'Retry-After': String(rl.retrySec) });
      }
      const raw = await readJsonBody(req, 8 * 1024).catch(() => ({}));
      const parsed = trackSchema.safeParse(raw);
      const pageView = parsed.success ? Boolean(parsed.data.pageView) : false;

      const cookies = parseCookies(req);
      let vid = cookies[VISITOR_COOKIE];
      const headers = { ...corsHeaders };
      if (!vid || !/^[a-f0-9-]{8,64}$/i.test(vid)) {
        vid = crypto.randomUUID();
        headers['Set-Cookie'] = buildCookie(VISITOR_COOKIE, vid, { maxAgeSec: 60 * 60 * 24 * 365, httpOnly: true, req });
      }
      const result = recordVisitor(vid, pageView);
      return sendJson(req, res, 200, { ok: true, ...result }, headers);
    }

    if (pathname === '/api/orders' && method === 'POST') {
      const rl = checkRateLimit(`pub-orders:${ip}`, 10, 10 * 60 * 1000);
      if (!rl.allowed) {
        logSecurityEvent('warn', 'rate_limit.exceeded', { ip, path: pathname });
        return sendJson(req, res, 429, { error: 'Too many orders submitted recently. Please wait a few minutes.' }, { ...corsHeaders, 'Retry-After': String(rl.retrySec) });
      }
      const quota = getDailyQuotaBucket();
      const caps = getDailyQuotaCaps();
      if (quota.orders >= caps.maxOrders) {
        logSecurityEvent('warn', 'quota.daily_exceeded', { ip, kind: 'orders', count: quota.orders, cap: caps.maxOrders });
        return sendJson(req, res, 429, { error: 'Daily online order limit reached. Please send your order on WhatsApp.' }, { ...corsHeaders, 'Retry-After': String(secondsUntilUtcMidnight()) });
      }
      const raw = await readJsonBody(req, 64 * 1024);
      const parsed = publicOrderSchema.safeParse(raw);
      if (!parsed.success) {
        logSecurityEvent('warn', 'validation.failed', { ip, path: pathname });
        return sendJson(req, res, 400, formatZodError(parsed.error), corsHeaders);
      }

      const store = getStore();
      // Aggregate duplicate SKUs so total qty per product can never exceed 99
      const qtyBySku = new Map();
      for (const reqItem of parsed.data.items) {
        qtyBySku.set(reqItem.id, (qtyBySku.get(reqItem.id) || 0) + reqItem.qty);
      }

      const orderItems = [];
      let subtotal = 0;
      let hasUnpricedItems = false;
      for (const [skuId, qty] of qtyBySku.entries()) {
        if (qty > 99) {
          return sendJson(req, res, 400, { error: 'Maximum quantity per product is 99.' }, corsHeaders);
        }
        const prod = store.products.find((p) => p.id === skuId);
        if (!prod) continue;
        if (prod.inStock === false || (typeof prod.stock === 'number' && prod.stock <= 0)) {
          return sendJson(req, res, 400, { error: `"${prod.name}" is currently out of stock.` }, corsHeaders);
        }
        const regularPrice = Math.max(0, Number(prod.price) || 0);
        const unitPrice = Math.max(0, effectivePrice(prod));
        const lineTotal = Number((unitPrice * qty).toFixed(2));
        if (unitPrice <= 0) hasUnpricedItems = true;
        orderItems.push({
          id: prod.id,
          name: prod.name,
          brand: prod.brand || '',
          vol: prod.vol || '',
          qty,
          regularPrice,
          unitPrice,
          lineTotal
        });
        subtotal += lineTotal;
      }
      if (orderItems.length === 0) {
        return sendJson(req, res, 400, { error: 'No valid products found in order.' }, corsHeaders);
      }

      subtotal = Number(subtotal.toFixed(2));
      const baseFee = Math.max(0, Number(store.settings.deliveryFee ?? 3));
      const freeThresh = Math.max(0, Number(store.settings.freeDeliveryThreshold ?? 50));
      const isPickup = parsed.data.fulfillment === 'pickup';
      const deliveryFee = isPickup
        ? 0
        : (freeThresh > 0 && subtotal >= freeThresh && !hasUnpricedItems ? 0 : baseFee);
      const total = Number((subtotal + deliveryFee).toFixed(2));

      const paymentMethod = isPickup && parsed.data.paymentMethod === 'Cash on Delivery'
        ? 'Cash on Pickup'
        : parsed.data.paymentMethod;

      const orderId = `AR-${String(Date.now()).slice(-5)}${crypto.randomInt(10, 99)}`;
      const order = {
        id: orderId,
        customerName: parsed.data.customerName,
        customerPhone: parsed.data.customerPhone,
        fulfillment: parsed.data.fulfillment,
        city: isPickup ? 'In-Store Pickup' : parsed.data.city,
        address: isPickup ? 'Al-Rym Para, Lebanon' : parsed.data.address,
        locationUrl: isPickup ? (store.settings.mapsUrl || '') : parsed.data.locationUrl,
        paymentMethod,
        paymentCurrency: parsed.data.paymentCurrency,
        notes: parsed.data.notes,
        items: orderItems,
        subtotal,
        deliveryFee: Number(deliveryFee.toFixed(2)),
        hasUnpricedItems,
        currency: store.settings.currency || '$',
        total,
        status: 'Pending',
        source: isPickup ? 'Online Pickup' : 'Online Delivery',
        createdAt: new Date().toISOString()
      };
      store.orders.unshift(order);
      if (store.orders.length > MAX_ORDERS_STORE) {
        logSecurityEvent('warn', 'store.orders.capped', { count: store.orders.length });
        store.orders.length = MAX_ORDERS_STORE;
      }
      saveStore(store);
      quota.orders += 1;
      // Bind this order ID strictly to the submitting browser's signed HttpOnly cookie
      const existingOwnIds = readOwnOrderIds(req);
      const ownToken = signOwnOrderIds([order.id, ...existingOwnIds]);
      logSecurityEvent('info', 'order.created', { ip, orderId, fulfillment: order.fulfillment, itemCount: orderItems.length, total });
      return sendJson(req, res, 201, { ok: true, order }, {
        ...corsHeaders,
        'Set-Cookie': buildCookie(MY_ORDERS_COOKIE, ownToken, { maxAgeSec: MY_ORDERS_TTL_SEC, httpOnly: true, req })
      });
    }

    // -----------------------------------------------------------------------
    // AUTH ENDPOINTS (scrypt hashing + brute-force lockout + CSRF token issue)
    // -----------------------------------------------------------------------
    if (pathname === '/api/admin/session' && method === 'GET') {
      const rl = checkRateLimit(`admin-sess:${ip}`, 60, 60 * 1000);
      if (!rl.allowed) return sendJson(req, res, 429, { error: 'Too many requests.' }, corsHeaders, true);
      const cookies = parseCookies(req);
      const sid = verifySessionToken(cookies[SESSION_COOKIE]);
      const csrfToken = generateCsrfToken(sid || 'pre');
      return sendJson(
        req,
        res,
        200,
        { authenticated: Boolean(sid), csrfToken },
        {
          ...corsHeaders,
          'Set-Cookie': buildCookie(CSRF_COOKIE, csrfToken, { httpOnly: false, req })
        },
        true
      );
    }

    if (pathname === '/api/admin/login' && method === 'POST') {
      const loginRl = checkRateLimit(`admin-login:${ip}`, 15, 15 * 60 * 1000);
      if (!loginRl.allowed) {
        logSecurityEvent('warn', 'rate_limit.exceeded', { ip, path: pathname });
        return sendJson(req, res, 429, { error: 'Too many login requests. Please try again later.' }, { ...corsHeaders, 'Retry-After': String(loginRl.retrySec) }, true);
      }
      if (!isAdminPasswordConfigured()) {
        logSecurityEvent('error', 'auth.misconfigured', { ip });
        return sendJson(req, res, 500, { error: 'Server authentication is not configured.' }, corsHeaders, true);
      }

      const now = Date.now();
      if (loginAttempts.size > 5000) {
        for (const [k, v] of loginAttempts.entries()) {
          if ((!v.lockedUntil || v.lockedUntil <= now) && now - v.firstAttempt > ATTEMPT_WINDOW_MS) {
            loginAttempts.delete(k);
          }
        }
      }
      if (globalLoginFails.lockedUntil > now) {
        const retrySec = Math.ceil((globalLoginFails.lockedUntil - now) / 1000);
        logSecurityEvent('warn', 'auth.login.global_locked', { ip, retrySec });
        return sendJson(req, res, 429, { error: 'Login temporarily locked due to suspicious activity. Try again later.' }, { ...corsHeaders, 'Retry-After': String(retrySec) }, true);
      }
      const attempt = loginAttempts.get(ip);
      if (attempt && attempt.lockedUntil && attempt.lockedUntil > now) {
        const retrySec = Math.ceil((attempt.lockedUntil - now) / 1000);
        logSecurityEvent('warn', 'auth.login.locked', { ip, retrySec });
        return sendJson(
          req,
          res,
          429,
          { error: `Too many failed attempts. Try again in ${Math.ceil(retrySec / 60)} min.` },
          { ...corsHeaders, 'Retry-After': String(retrySec) },
          true
        );
      }

      const raw = await readJsonBody(req, 16 * 1024);
      const parsed = loginSchema.safeParse(raw);
      if (!parsed.success) return sendJson(req, res, 400, formatZodError(parsed.error), corsHeaders, true);

      if (!verifyAdminPassword(parsed.data.password)) {
        // Track global failed attempts across all IPs to stop distributed / spoofed-IP brute force
        if (now - globalLoginFails.firstAttempt > ATTEMPT_WINDOW_MS) {
          globalLoginFails = { count: 1, firstAttempt: now, lockedUntil: 0 };
        } else {
          globalLoginFails.count += 1;
          if (globalLoginFails.count >= MAX_GLOBAL_FAILED_LOGINS) {
            globalLoginFails.lockedUntil = now + LOCKOUT_MS;
          }
        }

        const current = (!attempt || now - attempt.firstAttempt > ATTEMPT_WINDOW_MS)
          ? { count: 1, firstAttempt: now, lockedUntil: 0 }
          : { ...attempt, count: attempt.count + 1 };

        if (current.count >= MAX_FAILED_ATTEMPTS) {
          current.lockedUntil = now + LOCKOUT_MS;
          loginAttempts.set(ip, current);
          logSecurityEvent('warn', 'auth.login.locked', { ip, attempts: current.count });
          return sendJson(
            req,
            res,
            429,
            { error: 'Too many failed attempts. Locked for 15 minutes.' },
            { ...corsHeaders, 'Retry-After': String(LOCKOUT_MS / 1000) },
            true
          );
        }
        loginAttempts.set(ip, current);
        const remaining = MAX_FAILED_ATTEMPTS - current.count;
        logSecurityEvent('warn', 'auth.login.failed', { ip, attempts: current.count, remaining });
        return sendJson(req, res, 401, { error: `Incorrect password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.` }, corsHeaders, true);
      }

      loginAttempts.delete(ip);
      globalLoginFails = { count: 0, firstAttempt: 0, lockedUntil: 0 };
      const sessionId = crypto.randomBytes(24).toString('hex');
      const expiresAt = now + SESSION_TTL_MS;
      const signed = signSessionToken(sessionId, expiresAt);
      const csrfToken = generateCsrfToken(sessionId);
      logSecurityEvent('info', 'auth.login.success', { ip });
      return sendJson(
        req,
        res,
        200,
        { ok: true, authenticated: true, csrfToken },
        {
          ...corsHeaders,
          'Set-Cookie': [
            buildCookie(SESSION_COOKIE, signed, { httpOnly: true, req }),
            buildCookie(CSRF_COOKIE, csrfToken, { httpOnly: false, req })
          ]
        },
        true
      );
    }

    // -----------------------------------------------------------------------
    // PROTECTED ADMIN ENDPOINTS (requireAdmin + rate limit + double-submit CSRF)
    // -----------------------------------------------------------------------
    if (isAdminRoute) {
      const rl = checkRateLimit(
        pathname === '/api/admin/upload' ? `admin-upload:${ip}` : `admin-api:${ip}`,
        pathname === '/api/admin/upload' ? 20 : 120,
        pathname === '/api/admin/upload' ? 10 * 60 * 1000 : 60 * 1000
      );
      if (!rl.allowed) {
        logSecurityEvent('warn', 'rate_limit.exceeded', { ip, path: pathname });
        return sendJson(req, res, 429, { error: 'Too many requests.' }, { ...corsHeaders, 'Retry-After': String(rl.retrySec) }, true);
      }

      const sid = requireAdmin(req, res, corsHeaders);
      if (!sid) return true;

      if (isMutating && !verifyCsrfPair(req, sid)) {
        logSecurityEvent('warn', 'csrf.rejected', { ip, reason: 'missing_or_invalid_token', path: pathname, method });
        return sendJson(req, res, 403, { error: 'Invalid or missing CSRF token. Refresh the page and try again.' }, corsHeaders, true);
      }

      if (pathname === '/api/admin/logout' && method === 'POST') {
        const store = getStore();
        if (!store.revokedSessions) store.revokedSessions = {};
        store.revokedSessions[sid] = Date.now() + SESSION_TTL_MS;
        for (const [k, exp] of Object.entries(store.revokedSessions)) {
          if (exp < Date.now()) delete store.revokedSessions[k];
        }
        saveStore(store);
        logSecurityEvent('info', 'auth.logout', { ip });
        return sendJson(
          req,
          res,
          200,
          { ok: true, authenticated: false },
          {
            ...corsHeaders,
            'Set-Cookie': [
              buildCookie(SESSION_COOKIE, '', { maxAgeSec: 0, httpOnly: true, req }),
              buildCookie(CSRF_COOKIE, '', { maxAgeSec: 0, httpOnly: false, req })
            ]
          },
          true
        );
      }

      if (pathname === '/api/admin/overview' && method === 'GET') {
        const range = parsedUrl.searchParams.get('range') || '7d';
        const safeRange = (range === '30d' || range === 'all') ? range : '7d';
        return sendJson(req, res, 200, buildOverviewData(safeRange), corsHeaders, true);
      }

      if (pathname === '/api/admin/products' && method === 'GET') {
        const store = getStore();
        const search = sanitizeControlChars(parsedUrl.searchParams.get('search') || '').slice(0, 100).toLowerCase();
        const category = sanitizeControlChars(parsedUrl.searchParams.get('category') || '').slice(0, 60);
        const stockFilter = sanitizeControlChars(parsedUrl.searchParams.get('stock') || '').slice(0, 16);
        const lowThresh = Number(store.settings.lowStockThreshold) || 5;

        const filtered = store.products.filter((p) => {
          if (search && !p.name.toLowerCase().includes(search) && !p.brand.toLowerCase().includes(search)) return false;
          if (category && category !== 'All' && p.brand !== category && p.category !== category) return false;
          if (stockFilter === 'in' && (!p.inStock || p.stock <= 0)) return false;
          if (stockFilter === 'low' && (!p.inStock || p.stock <= 0 || p.stock > lowThresh)) return false;
          if (stockFilter === 'out' && p.inStock && p.stock > 0) return false;
          return true;
        });

        const brands = [...new Set(store.products.map((p) => p.brand).filter(Boolean))].sort();
        return sendJson(req, res, 200, { products: filtered, total: store.products.length, brands }, corsHeaders, true);
      }

      if (pathname === '/api/admin/products' && method === 'POST') {
        const raw = await readJsonBody(req);
        const parsed = productSchema.safeParse(raw);
        if (!parsed.success) return sendJson(req, res, 400, formatZodError(parsed.error), corsHeaders, true);

        const data = parsed.data;
        const store = getStore();
        const now = new Date().toISOString();
        const disc = (data.discountPrice === '' || data.discountPrice === undefined || data.discountPrice === null) ? null : Number(data.discountPrice);
        const id = `${slugifyId(data.brand)}-${slugifyId(data.name)}-${crypto.randomBytes(2).toString('hex')}`;
        const product = {
          id,
          name: data.name,
          description: data.description || '',
          brand: data.brand,
          category: data.category || data.brand,
          vol: data.vol || data.brand,
          price: Number(data.price.toFixed(2)),
          discountPrice: disc !== null ? Number(disc.toFixed(2)) : null,
          stock: data.stock,
          inStock: Boolean(data.inStock && data.stock > 0),
          image: data.image,
          createdAt: now,
          updatedAt: now
        };
        store.products.unshift(product);
        saveStore(store);
        logSecurityEvent('info', 'admin.product.created', { ip, productId: id, brand: product.brand });
        return sendJson(req, res, 201, { ok: true, product }, corsHeaders, true);
      }

      if (pathname.startsWith('/api/admin/products/') && method === 'PUT') {
        const id = safeDecodeId(pathname.slice('/api/admin/products/'.length));
        if (!id) return sendJson(req, res, 400, { error: 'Invalid product ID.' }, corsHeaders, true);
        const raw = await readJsonBody(req);
        const parsed = productSchema.safeParse(raw);
        if (!parsed.success) return sendJson(req, res, 400, formatZodError(parsed.error), corsHeaders, true);

        const store = getStore();
        const idx = store.products.findIndex((p) => p.id === id);
        if (idx === -1) return sendJson(req, res, 404, { error: 'Product not found.' }, corsHeaders, true);

        const data = parsed.data;
        const disc = (data.discountPrice === '' || data.discountPrice === undefined || data.discountPrice === null) ? null : Number(data.discountPrice);
        const updated = {
          ...store.products[idx],
          name: data.name,
          description: data.description || '',
          brand: data.brand,
          category: data.category || data.brand,
          vol: data.vol || data.brand,
          price: Number(data.price.toFixed(2)),
          discountPrice: disc !== null ? Number(disc.toFixed(2)) : null,
          stock: data.stock,
          inStock: Boolean(data.inStock && data.stock > 0),
          image: data.image,
          updatedAt: new Date().toISOString()
        };
        store.products[idx] = updated;
        saveStore(store);
        logSecurityEvent('info', 'admin.product.updated', { ip, productId: id });
        return sendJson(req, res, 200, { ok: true, product: updated }, corsHeaders, true);
      }

      if (pathname.startsWith('/api/admin/products/') && method === 'DELETE') {
        const id = safeDecodeId(pathname.slice('/api/admin/products/'.length));
        if (!id) return sendJson(req, res, 400, { error: 'Invalid product ID.' }, corsHeaders, true);
        const store = getStore();
        const idx = store.products.findIndex((p) => p.id === id);
        if (idx === -1) return sendJson(req, res, 404, { error: 'Product not found.' }, corsHeaders, true);
        const [removed] = store.products.splice(idx, 1);
        saveStore(store);
        logSecurityEvent('info', 'admin.product.deleted', { ip, productId: removed.id });
        return sendJson(req, res, 200, { ok: true, deletedId: removed.id }, corsHeaders, true);
      }

      if (pathname === '/api/admin/upload' && method === 'POST') {
        const quota = getDailyQuotaBucket();
        const caps = getDailyQuotaCaps();
        if (quota.uploads >= caps.maxUploads) {
          logSecurityEvent('warn', 'quota.daily_exceeded', { ip, kind: 'uploads', count: quota.uploads, cap: caps.maxUploads });
          return sendJson(req, res, 429, { error: 'Daily upload limit reached. Try again tomorrow.' }, { ...corsHeaders, 'Retry-After': String(secondsUntilUtcMidnight()) }, true);
        }
        const raw = await readJsonBody(req, 6 * 1024 * 1024);
        const parsed = uploadSchema.safeParse(raw);
        if (!parsed.success) return sendJson(req, res, 400, formatZodError(parsed.error), corsHeaders, true);
        try {
          const url = validateAndSaveImageUpload(parsed.data.dataUrl, parsed.data.filename);
          quota.uploads += 1;
          logSecurityEvent('info', 'admin.upload.ok', { ip });
          return sendJson(req, res, 201, { ok: true, url }, corsHeaders, true);
        } catch (err) {
          logSecurityEvent('warn', 'upload.rejected', { ip, reason: err.message });
          throw err;
        }
      }

      if (pathname === '/api/admin/orders' && method === 'GET') {
        const store = getStore();
        const sorted = [...store.orders].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        return sendJson(req, res, 200, { orders: sorted }, corsHeaders, true);
      }

      if (pathname === '/api/admin/orders' && method === 'POST') {
        const raw = await readJsonBody(req, 64 * 1024);
        const parsed = manualOrderSchema.safeParse(raw);
        if (!parsed.success) return sendJson(req, res, 400, formatZodError(parsed.error), corsHeaders, true);

        const total = parsed.data.items.reduce((acc, it) => acc + it.qty * it.unitPrice, 0);
        const order = {
          id: `AR-${String(Date.now()).slice(-5)}${crypto.randomInt(10, 99)}`,
          customerName: parsed.data.customerName,
          customerPhone: parsed.data.customerPhone,
          notes: parsed.data.notes || '',
          items: parsed.data.items,
          total: Number(total.toFixed(2)),
          status: parsed.data.status,
          source: 'In-Store / Manual',
          createdAt: new Date().toISOString()
        };
        const store = getStore();
        store.orders.unshift(order);
        saveStore(store);
        logSecurityEvent('info', 'admin.order.created', { ip, orderId: order.id });
        return sendJson(req, res, 201, { ok: true, order }, corsHeaders, true);
      }

      if (pathname.startsWith('/api/admin/orders/') && method === 'PATCH') {
        const id = safeDecodeId(pathname.slice('/api/admin/orders/'.length));
        if (!id) return sendJson(req, res, 400, { error: 'Invalid order ID.' }, corsHeaders, true);
        const raw = await readJsonBody(req, 16 * 1024);
        const parsed = orderStatusSchema.safeParse(raw);
        if (!parsed.success) return sendJson(req, res, 400, formatZodError(parsed.error), corsHeaders, true);

        const store = getStore();
        const order = store.orders.find((o) => o.id === id);
        if (!order) return sendJson(req, res, 404, { error: 'Order not found.' }, corsHeaders, true);
        order.status = parsed.data.status;
        order.updatedAt = new Date().toISOString();
        saveStore(store);
        logSecurityEvent('info', 'admin.order.updated', { ip, orderId: id, status: order.status });
        return sendJson(req, res, 200, { ok: true, order }, corsHeaders, true);
      }

      if (pathname.startsWith('/api/admin/orders/') && method === 'DELETE') {
        const id = safeDecodeId(pathname.slice('/api/admin/orders/'.length));
        if (!id) return sendJson(req, res, 400, { error: 'Invalid order ID.' }, corsHeaders, true);
        const store = getStore();
        const idx = store.orders.findIndex((o) => o.id === id);
        if (idx === -1) return sendJson(req, res, 404, { error: 'Order not found.' }, corsHeaders, true);
        store.orders.splice(idx, 1);
        saveStore(store);
        logSecurityEvent('info', 'admin.order.deleted', { ip, orderId: id });
        return sendJson(req, res, 200, { ok: true, deletedId: id }, corsHeaders, true);
      }

      if (pathname === '/api/admin/settings' && method === 'GET') {
        return sendJson(req, res, 200, { settings: getStore().settings }, corsHeaders, true);
      }

      if (pathname === '/api/admin/settings' && method === 'PUT') {
        const raw = await readJsonBody(req, 32 * 1024);
        const parsed = settingsSchema.safeParse(raw);
        if (!parsed.success) return sendJson(req, res, 400, formatZodError(parsed.error), corsHeaders, true);

        const store = getStore();
        store.settings = { ...store.settings, ...parsed.data };
        saveStore(store);
        logSecurityEvent('info', 'admin.settings.updated', { ip });
        return sendJson(req, res, 200, { ok: true, settings: store.settings }, corsHeaders, true);
      }

      return sendJson(req, res, 404, { error: 'Admin endpoint not found.' }, corsHeaders, true);
    }

    return false;
  } catch (err) {
    const status = Number(err?.status) || 500;
    logSecurityEvent(status >= 500 ? 'error' : 'warn', 'server.error', { ip, method, path: pathname, status, message: String(err?.message || 'error') });
    return sendJson(req, res, status, { error: status >= 500 ? 'Internal server error' : err.message }, corsHeaders, isAdminRoute);
  }
}
