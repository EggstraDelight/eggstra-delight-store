export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  });
}

export function errorResponse(message, status = 400, detail = "") {
  const payload = { error: message };
  if (detail) payload.detail = detail;
  return jsonResponse(payload, status);
}

export function safeJsonParse(raw, fallback) {
  if (raw == null || raw === "") return fallback;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function normalizeMobile(input) {
  const digits = String(input || "").replace(/\D/g, "");
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

export function normalizeEmail(input) {
  return String(input || "").trim().toLowerCase();
}

export function generateSku(category = "DAY") {
  const cat = String(category || "").toLowerCase();
  let code = "EGG";
  if (cat.includes("daily")) code = "DAY";
  else if (cat.includes("tray") || cat.includes("bulk") || cat.includes("combo")) code = "TRY";
  else if (cat.includes("sub")) code = "SUB";
  else if (cat.includes("spec") || cat.includes("kadak")) code = "SPC";
  const num = Math.floor(1000 + Math.random() * 9000);
  return `ED-${code}-${num}`;
}

export function extractSkuFromText(raw) {
  const text = String(raw || "").trim();
  const match = text.match(/ED-[A-Z]{2,5}-\d{3,6}/i);
  return match ? match[0].toUpperCase() : text;
}

export function generateOrderId() {
  const year = new Date().getFullYear();
  const rand = Math.floor(1000 + Math.random() * 9000);
  const stamp = String(Date.now()).slice(-2);
  return `ED-${year}-${rand}${stamp}`;
}

export function generateOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

export function generateToken() {
  const arr = new Uint8Array(24);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    out[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return out;
}

export async function hashPassword(password, saltHex = null) {
  const saltBytes = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(String(password)),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations: 100000, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return {
    salt: bytesToHex(saltBytes),
    hash: bytesToHex(derived)
  };
}

export async function verifyPassword(password, expectedHash, saltHex) {
  const { hash } = await hashPassword(password, saltHex);
  if (hash.length !== expectedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) {
    diff |= hash.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  }
  return diff === 0;
}

export function effectivePrice(product) {
  const offer = Number(product.offer_price);
  const base = Number(product.price);
  if (product.offer_price != null && product.offer_price !== "" && !Number.isNaN(offer) && offer > 0 && offer < base) {
    return offer;
  }
  return base;
}

export function formatProductRow(row, ratingStats = null) {
  const highlights = safeJsonParse(row.highlights, []);
  const specs = safeJsonParse(row.specs, {});
  const images = safeJsonParse(row.images, []);
  const price = Number(row.price || 0);
  const offerPrice = row.offer_price != null && Number(row.offer_price) > 0 && Number(row.offer_price) < price
    ? Number(row.offer_price)
    : null;
  const effPrice = offerPrice ?? price;
  const discountPct = offerPrice ? Math.round(((price - offerPrice) / price) * 100) : 0;

  return {
    id: Number(row.id),
    sku: row.sku,
    title: row.title,
    brand: row.brand || "Eggstra Delight",
    category: row.category,
    pack_size: row.pack_size || "",
    egg_count: Number(row.egg_count || 6),
    hsn_code: row.hsn_code || "0407",
    price,
    offer_price: offerPrice,
    effective_price: effPrice,
    discount_pct: discountPct,
    stock: Number(row.stock || 0),
    low_stock_threshold: Number(row.low_stock_threshold || 10),
    badge: row.badge || "",
    description: row.description || "",
    highlights: Array.isArray(highlights) ? highlights : [],
    specs: specs && typeof specs === "object" && !Array.isArray(specs) ? specs : {},
    image: row.image || (images[0] || ""),
    images: Array.isArray(images) ? images : [],
    is_active: Number(row.is_active ?? 1) === 1,
    rating_avg: ratingStats ? Number(ratingStats.avg || 0) : 0,
    rating_count: ratingStats ? Number(ratingStats.count || 0) : 0,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export async function getSettingsMap(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings").all();
  const map = {};
  for (const row of results || []) {
    map[row.key] = row.value;
  }
  return map;
}

export async function sendBrevoEmail(env, { to, subject, html, text }) {
  const apiKey = (env.BREVO_API_KEY || "").trim();
  const senderEmail = (env.SENDER_EMAIL || "eggstradelight@gmail.com").trim();
  if (!apiKey) {
    return { sent: false, skipped: true, reason: "BREVO_API_KEY not configured" };
  }
  const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
      "Accept": "application/json"
    },
    body: JSON.stringify({
      sender: { name: "Eggstra Delight", email: senderEmail },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text || ""
    })
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    return { sent: false, skipped: false, status: resp.status, reason: errText.slice(0, 300) };
  }
  return { sent: true, status: resp.status };
}
