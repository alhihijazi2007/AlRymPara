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
const VISITOR_COOKIE = 'alrym_vid';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

// In-memory brute-force tracker: ip -> { count, firstAttempt, lockedUntil }
const loginAttempts = new Map();

function getSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  // Derived from ADMIN_PASSWORD on serverless if SESSION_SECRET wasn't separately set (still never hardcoded!)
  if (process.env.ADMIN_PASSWORD) {
    return crypto.createHash('sha256').update(`alrym-session::${process.env.ADMIN_PASSWORD}`).digest('hex');
  }
  if (!globalThis.__alrymTempSecret) {
    globalThis.__alrymTempSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__alrymTempSecret;
}

function signToken(sessionId, expiresAt) {
  const payload = Buffer.from(JSON.stringify({ sid: sessionId, exp: expiresAt }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const dot = rawToken.indexOf('.');
  if (dot <= 0) return null;
  const payload = rawToken.slice(0, dot);
  const sig = rawToken.slice(dot + 1);
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let data = null;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!data || !data.sid || !data.exp || Number(data.exp) < Date.now()) return null;

  const store = getStore();
  if (store.revokedSessions && store.revokedSessions[data.sid]) return null;
  return data.sid;
}

function safeComparePassword(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string' || !expected.length) return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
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
  // Include Secure on HTTPS / production reverse proxies so LAN HTTP testing on phone still works cleanly
  if (isHttpsRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function getClientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || req.socket?.remoteAddress || 'unknown';
}

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(payload);
}

function readJsonBody(req, maxBytes = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    // Support Vercel serverless pre-parsed req.body without hanging on consumed stream
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return resolve(req.body);
      const rawText = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
      if (!rawText) return resolve({});
      try {
        return resolve(JSON.parse(rawText));
      } catch {
        return reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    }
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function requireAdmin(req, res) {
  const cookies = parseCookies(req);
  const sessionId = verifyToken(cookies[SESSION_COOKIE]);
  if (!sessionId) {
    sendJson(res, 401, { error: 'Unauthorized. Please log in.' });
    return null;
  }
  return sessionId;
}

function isSafeImagePath(val) {
  if (!val || typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//') && !trimmed.includes('..');
  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return trimmed.length <= 2 * 1024 * 1024;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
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
// ZOD SCHEMAS (strict server-side validation)
// =========================================================================
const loginSchema = z.object({
  password: z.string().min(1, 'Password is required').max(200)
});

const productSchema = z.object({
  name: z.string().trim().min(1, 'Product name is required').max(140),
  description: z.string().trim().max(800).optional().default(''),
  brand: z.string().trim().min(1, 'Category / brand is required').max(60),
  category: z.string().trim().max(60).optional(),
  vol: z.string().trim().max(40).optional().default(''),
  price: z.coerce.number().finite().min(0, 'Price cannot be negative').max(100000),
  discountPrice: z.union([z.null(), z.literal(''), z.coerce.number().finite().min(0, 'Discount price cannot be negative').max(100000)]).optional(),
  stock: z.coerce.number().int('Stock must be a whole number').min(0, 'Stock cannot be negative').max(1000000),
  inStock: z.boolean().optional().default(true),
  image: z.string().trim().min(1, 'Product image is required').max(600).refine(isSafeImagePath, 'Image must be a valid relative path or http(s) URL')
}).refine((val) => {
  if (val.discountPrice === null || val.discountPrice === undefined || val.discountPrice === '') return true;
  if (val.price <= 0) return Number(val.discountPrice) === 0;
  return Number(val.discountPrice) < val.price;
}, {
  message: 'Discount price must be lower than regular price',
  path: ['discountPrice']
});

const orderItemInputSchema = z.object({
  id: z.string().trim().min(1).max(160),
  qty: z.coerce.number().int().min(1).max(99)
});

const publicOrderSchema = z.object({
  customerName: z.string().trim().min(2, 'Please enter your full name').max(100),
  customerPhone: z.string().trim().regex(/^[0-9+\s()-]{7,24}$/, 'Please enter a valid phone number'),
  fulfillment: z.enum(['delivery', 'pickup']).optional().default('delivery'),
  city: z.string().trim().max(80).optional().default(''),
  address: z.string().trim().max(240).optional().default(''),
  locationUrl: z.string().trim().max(320).optional().default('').refine((val) => {
    if (!val) return true;
    try {
      const u = new URL(val);
      return u.protocol === 'https:' || u.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'Location link must be a valid URL'),
  paymentMethod: z.enum(['Cash on Delivery', 'Cash on Pickup', 'Whish Money', 'Card on Delivery']).optional().default('Cash on Delivery'),
  paymentCurrency: z.enum(['USD', 'LBP']).optional().default('USD'),
  notes: z.string().trim().max(400).optional().default(''),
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
  customerName: z.string().trim().min(1, 'Customer name is required').max(100),
  customerPhone: z.string().trim().max(32).optional().default(''),
  status: z.enum(['Pending', 'Processing', 'Completed', 'Cancelled']).optional().default('Pending'),
  items: z.array(z.object({
    id: z.string().trim().optional(),
    name: z.string().trim().min(1).max(140),
    qty: z.coerce.number().int().min(1).max(99),
    unitPrice: z.coerce.number().finite().min(0).max(100000)
  })).min(1).max(50)
});

const orderStatusSchema = z.object({
  status: z.enum(['Pending', 'Processing', 'Completed', 'Cancelled'])
});

const settingsSchema = z.object({
  storeName: z.string().trim().min(1, 'Store name is required').max(80),
  whatsappNumber: z.string().trim().regex(/^[0-9+\s()-]{6,22}$/, 'Enter a valid WhatsApp number'),
  instagramHandle: z.string().trim().min(1).max(60),
  mapsUrl: z.string().trim().url('Enter a valid Google Maps URL').refine((u) => u.startsWith('https://') || u.startsWith('http://'), 'URL must start with http:// or https://'),
  currency: z.enum(['$', '€', 'LBP']),
  deliveryFee: z.coerce.number().finite().min(0, 'Delivery fee cannot be negative').max(1000).optional().default(3),
  freeDeliveryThreshold: z.coerce.number().finite().min(0, 'Threshold cannot be negative').max(100000).optional().default(50),
  lowStockThreshold: z.coerce.number().int().min(1).max(100),
  storeNotice: z.string().trim().max(240).optional().default('')
});

const uploadSchema = z.object({
  filename: z.string().trim().max(120).optional().default('image'),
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

  // Time-series points
  const dailyMap = store.visitors.daily || {};
  let keys = [];
  if (range === 'all') {
    const allKeys = new Set([...Object.keys(dailyMap), ...Object.keys(salesByDay), today]);
    const sorted = [...allKeys].filter(Boolean).sort();
    // Ensure at least 7 points so the chart always draws cleanly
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

function validateAndSaveImageUpload(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    throw Object.assign(new Error('Only PNG, JPEG, or WebP images are supported.'), { status: 400 });
  }
  const mime = match[1];
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length === 0 || buf.length > 4 * 1024 * 1024) {
    throw Object.assign(new Error('Image size must be under 4 MB.'), { status: 400 });
  }

  // Strict magic-byte verification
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
  const fileName = `upload-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, fileName), buf);
  return `/images/uploads/${fileName}`;
}

export async function handleApiRequest(req, res) {
  loadEnv();
  const parsedUrl = new URL(req.url || '/', 'http://localhost');
  const pathname = parsedUrl.pathname;
  const method = (req.method || 'GET').toUpperCase();

  try {
    // -----------------------------------------------------------------------
    // PUBLIC STOREFRONT ENDPOINTS
    // -----------------------------------------------------------------------
    if (pathname === '/api/products' && method === 'GET') {
      const store = getStore();
      return sendJson(res, 200, {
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
      });
    }

    if (pathname === '/api/track' && method === 'POST') {
      const body = await readJsonBody(req, 16 * 1024).catch(() => ({}));
      const cookies = parseCookies(req);
      let vid = cookies[VISITOR_COOKIE];
      const headers = {};
      if (!vid || !/^[a-f0-9-]{8,64}$/i.test(vid)) {
        vid = crypto.randomUUID();
        headers['Set-Cookie'] = buildCookie(VISITOR_COOKIE, vid, { maxAgeSec: 60 * 60 * 24 * 365, httpOnly: true, req });
      }
      const result = recordVisitor(vid, Boolean(body.pageView));
      return sendJson(res, 200, { ok: true, ...result }, headers);
    }

    if (pathname === '/api/orders' && method === 'POST') {
      const raw = await readJsonBody(req, 64 * 1024);
      const parsed = publicOrderSchema.safeParse(raw);
      if (!parsed.success) return sendJson(res, 400, formatZodError(parsed.error));

      const store = getStore();
      const orderItems = [];
      let subtotal = 0;
      let hasUnpricedItems = false;
      for (const reqItem of parsed.data.items) {
        const prod = store.products.find((p) => p.id === reqItem.id);
        if (!prod) continue;
        const regularPrice = Number(prod.price) || 0;
        const unitPrice = effectivePrice(prod);
        const lineTotal = Number((unitPrice * reqItem.qty).toFixed(2));
        if (unitPrice <= 0) hasUnpricedItems = true;
        orderItems.push({
          id: prod.id,
          name: prod.name,
          brand: prod.brand || '',
          vol: prod.vol || '',
          qty: reqItem.qty,
          regularPrice,
          unitPrice,
          lineTotal
        });
        subtotal += lineTotal;
      }
      if (orderItems.length === 0) {
        return sendJson(res, 400, { error: 'No valid products found in order.' });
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
      saveStore(store);
      return sendJson(res, 201, { ok: true, order });
    }

    // -----------------------------------------------------------------------
    // AUTH ENDPOINTS (server-side env verification + brute-force protection)
    // -----------------------------------------------------------------------
    if (pathname === '/api/admin/session' && method === 'GET') {
      const cookies = parseCookies(req);
      const sid = verifyToken(cookies[SESSION_COOKIE]);
      return sendJson(res, 200, { authenticated: Boolean(sid) });
    }

    if (pathname === '/api/admin/login' && method === 'POST') {
      const adminPassword = process.env.ADMIN_PASSWORD;
      if (!adminPassword) {
        return sendJson(res, 500, { error: 'Server ADMIN_PASSWORD is not configured in .env.local.' });
      }

      const ip = getClientIp(req);
      const now = Date.now();
      const attempt = loginAttempts.get(ip);

      if (attempt && attempt.lockedUntil && attempt.lockedUntil > now) {
        const retrySec = Math.ceil((attempt.lockedUntil - now) / 1000);
        return sendJson(
          res,
          429,
          { error: `Too many failed attempts. Try again in ${Math.ceil(retrySec / 60)} min.` },
          { 'Retry-After': String(retrySec) }
        );
      }

      const raw = await readJsonBody(req, 16 * 1024);
      const parsed = loginSchema.safeParse(raw);
      if (!parsed.success) return sendJson(res, 400, formatZodError(parsed.error));

      if (!safeComparePassword(parsed.data.password, adminPassword)) {
        const current = (!attempt || now - attempt.firstAttempt > ATTEMPT_WINDOW_MS)
          ? { count: 1, firstAttempt: now, lockedUntil: 0 }
          : { ...attempt, count: attempt.count + 1 };

        if (current.count >= MAX_FAILED_ATTEMPTS) {
          current.lockedUntil = now + LOCKOUT_MS;
          loginAttempts.set(ip, current);
          return sendJson(
            res,
            429,
            { error: 'Too many failed attempts. Locked for 15 minutes.' },
            { 'Retry-After': String(LOCKOUT_MS / 1000) }
          );
        }
        loginAttempts.set(ip, current);
        const remaining = MAX_FAILED_ATTEMPTS - current.count;
        return sendJson(res, 401, { error: `Incorrect password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.` });
      }

      loginAttempts.delete(ip);
      const sessionId = crypto.randomBytes(24).toString('hex');
      const expiresAt = now + SESSION_TTL_MS;
      const signed = signToken(sessionId, expiresAt);
      return sendJson(
        res,
        200,
        { ok: true, authenticated: true },
        { 'Set-Cookie': buildCookie(SESSION_COOKIE, signed, { maxAgeSec: SESSION_TTL_MS / 1000, httpOnly: true, req }) }
      );
    }

    if (pathname === '/api/admin/logout' && method === 'POST') {
      const cookies = parseCookies(req);
      const sid = verifyToken(cookies[SESSION_COOKIE]);
      if (sid) {
        const store = getStore();
        if (!store.revokedSessions) store.revokedSessions = {};
        store.revokedSessions[sid] = Date.now() + SESSION_TTL_MS;
        // Prune expired revocations
        for (const [k, exp] of Object.entries(store.revokedSessions)) {
          if (exp < Date.now()) delete store.revokedSessions[k];
        }
        saveStore(store);
      }
      return sendJson(
        res,
        200,
        { ok: true, authenticated: false },
        { 'Set-Cookie': buildCookie(SESSION_COOKIE, '', { maxAgeSec: 0, httpOnly: true, req }) }
      );
    }

    // -----------------------------------------------------------------------
    // PROTECTED ADMIN ENDPOINTS (EVERY ONE CHECKS requireAdmin!)
    // -----------------------------------------------------------------------
    if (pathname.startsWith('/api/admin/')) {
      const sid = requireAdmin(req, res);
      if (!sid) return true;

      if (pathname === '/api/admin/overview' && method === 'GET') {
        const range = parsedUrl.searchParams.get('range') || '7d';
        return sendJson(res, 200, buildOverviewData(range));
      }

      if (pathname === '/api/admin/products' && method === 'GET') {
        const store = getStore();
        const search = (parsedUrl.searchParams.get('search') || '').trim().toLowerCase();
        const category = (parsedUrl.searchParams.get('category') || '').trim();
        const stockFilter = (parsedUrl.searchParams.get('stock') || '').trim();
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
        return sendJson(res, 200, { products: filtered, total: store.products.length, brands });
      }

      if (pathname === '/api/admin/products' && method === 'POST') {
        const raw = await readJsonBody(req);
        const parsed = productSchema.safeParse(raw);
        if (!parsed.success) return sendJson(res, 400, formatZodError(parsed.error));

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
        return sendJson(res, 201, { ok: true, product });
      }

      if (pathname.startsWith('/api/admin/products/') && method === 'PUT') {
        const id = decodeURIComponent(pathname.slice('/api/admin/products/'.length));
        const raw = await readJsonBody(req);
        const parsed = productSchema.safeParse(raw);
        if (!parsed.success) return sendJson(res, 400, formatZodError(parsed.error));

        const store = getStore();
        const idx = store.products.findIndex((p) => p.id === id);
        if (idx === -1) return sendJson(res, 404, { error: 'Product not found.' });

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
        return sendJson(res, 200, { ok: true, product: updated });
      }

      if (pathname.startsWith('/api/admin/products/') && method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/admin/products/'.length));
        const store = getStore();
        const idx = store.products.findIndex((p) => p.id === id);
        if (idx === -1) return sendJson(res, 404, { error: 'Product not found.' });
        const [removed] = store.products.splice(idx, 1);
        saveStore(store);
        return sendJson(res, 200, { ok: true, deletedId: removed.id });
      }

      if (pathname === '/api/admin/upload' && method === 'POST') {
        const raw = await readJsonBody(req, 6 * 1024 * 1024);
        const parsed = uploadSchema.safeParse(raw);
        if (!parsed.success) return sendJson(res, 400, formatZodError(parsed.error));
        const url = validateAndSaveImageUpload(parsed.data.dataUrl);
        return sendJson(res, 201, { ok: true, url });
      }

      if (pathname === '/api/admin/orders' && method === 'GET') {
        const store = getStore();
        const sorted = [...store.orders].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        return sendJson(res, 200, { orders: sorted });
      }

      if (pathname === '/api/admin/orders' && method === 'POST') {
        const raw = await readJsonBody(req, 64 * 1024);
        const parsed = manualOrderSchema.safeParse(raw);
        if (!parsed.success) return sendJson(res, 400, formatZodError(parsed.error));

        const total = parsed.data.items.reduce((acc, it) => acc + it.qty * it.unitPrice, 0);
        const order = {
          id: `AR-${String(Date.now()).slice(-6)}`,
          customerName: parsed.data.customerName,
          customerPhone: parsed.data.customerPhone,
          items: parsed.data.items,
          total: Number(total.toFixed(2)),
          status: parsed.data.status,
          source: 'In-Store / Manual',
          createdAt: new Date().toISOString()
        };
        const store = getStore();
        store.orders.unshift(order);
        saveStore(store);
        return sendJson(res, 201, { ok: true, order });
      }

      if (pathname.startsWith('/api/admin/orders/') && method === 'PATCH') {
        const id = decodeURIComponent(pathname.slice('/api/admin/orders/'.length));
        const raw = await readJsonBody(req, 16 * 1024);
        const parsed = orderStatusSchema.safeParse(raw);
        if (!parsed.success) return sendJson(res, 400, formatZodError(parsed.error));

        const store = getStore();
        const order = store.orders.find((o) => o.id === id);
        if (!order) return sendJson(res, 404, { error: 'Order not found.' });
        order.status = parsed.data.status;
        order.updatedAt = new Date().toISOString();
        saveStore(store);
        return sendJson(res, 200, { ok: true, order });
      }

      if (pathname.startsWith('/api/admin/orders/') && method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/admin/orders/'.length));
        const store = getStore();
        const idx = store.orders.findIndex((o) => o.id === id);
        if (idx === -1) return sendJson(res, 404, { error: 'Order not found.' });
        store.orders.splice(idx, 1);
        saveStore(store);
        return sendJson(res, 200, { ok: true, deletedId: id });
      }

      if (pathname === '/api/admin/settings' && method === 'GET') {
        return sendJson(res, 200, { settings: getStore().settings });
      }

      if (pathname === '/api/admin/settings' && method === 'PUT') {
        const raw = await readJsonBody(req, 32 * 1024);
        const parsed = settingsSchema.safeParse(raw);
        if (!parsed.success) return sendJson(res, 400, formatZodError(parsed.error));

        const store = getStore();
        store.settings = { ...store.settings, ...parsed.data };
        saveStore(store);
        return sendJson(res, 200, { ok: true, settings: store.settings });
      }

      return sendJson(res, 404, { error: 'Admin endpoint not found.' });
    }

    return false;
  } catch (err) {
    const status = Number(err?.status) || 500;
    console.error('[api]', method, pathname, err.message);
    return sendJson(res, status, { error: status === 500 ? 'Internal server error' : err.message });
  }
}
