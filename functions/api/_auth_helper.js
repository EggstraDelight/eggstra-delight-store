import { errorResponse, normalizeEmail } from "./_utils.js";

const DEFAULT_SUPER_ADMIN = "eggstradelight@gmail.com";
let cachedJwks = null;
let cachedJwksExpiry = 0;

function base64UrlToUint8Array(b64url) {
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64url.length / 4) * 4, "=");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeJwtPart(b64url) {
  const text = new TextDecoder().decode(base64UrlToUint8Array(b64url));
  return JSON.parse(text);
}

async function fetchGoogleJwks() {
  const now = Date.now();
  if (cachedJwks && now < cachedJwksExpiry) return cachedJwks;

  const resp = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
  if (!resp.ok) throw new Error("Failed to fetch Firebase public keys.");
  const cc = resp.headers.get("cache-control") || "";
  const match = cc.match(/max-age=(\d+)/i);
  const ttlSec = match ? Number(match[1]) : 3600;
  const data = await resp.json();
  cachedJwks = data.keys || [];
  cachedJwksExpiry = now + Math.max(300, ttlSec) * 1000;
  return cachedJwks;
}

export async function verifyFirebaseToken(token, projectId) {
  if (!token || !projectId) throw new Error("Missing token or FIREBASE_PROJECT_ID.");
  const parts = String(token).split(".");
  if (parts.length !== 3) throw new Error("Malformed ID token.");

  const header = decodeJwtPart(parts[0]);
  const payload = decodeJwtPart(parts[1]);
  if (header.alg !== "RS256" || !header.kid) throw new Error("Invalid token algorithm.");

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${projectId}`;
  if (payload.iss !== expectedIss) throw new Error("Token issuer mismatch.");
  if (payload.aud !== projectId) throw new Error("Token audience mismatch.");
  if (!payload.sub || typeof payload.sub !== "string") throw new Error("Invalid token subject.");
  if (Number(payload.exp) <= nowSec) throw new Error("Session token expired. Please sign in again.");
  if (Number(payload.iat) > nowSec + 60) throw new Error("Token issued-at time invalid.");

  const keys = await fetchGoogleJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("Matching Firebase signing key not found.");

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const sigBytes = base64UrlToUint8Array(parts[2]);
  const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, sigBytes, signedData);
  if (!valid) throw new Error("Invalid token signature.");

  return payload;
}

export async function requireAdmin(request, env, requiredRole = "any") {
  const projectId = (env.FIREBASE_PROJECT_ID || "").trim();
  if (!projectId) {
    return {
      ok: false,
      response: errorResponse("FIREBASE_PROJECT_ID is not configured on Cloudflare Pages.", 503)
    };
  }

  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return { ok: false, response: errorResponse("Admin sign-in required.", 401) };
  }
  const token = authHeader.slice(7).trim();

  let claims;
  try {
    claims = await verifyFirebaseToken(token, projectId);
  } catch (err) {
    return { ok: false, response: errorResponse(err?.message || "Invalid admin token.", 401) };
  }

  const email = normalizeEmail(claims.email);
  if (!email) return { ok: false, response: errorResponse("Token missing email claim.", 403) };

  const adminRow = await env.DB.prepare(
    "SELECT email, name, role, admin_code, is_active FROM admins WHERE lower(email) = ? LIMIT 1"
  ).bind(email).first();

  let role = null;
  let adminCode = "";
  let name = claims.name || "";

  if (email === DEFAULT_SUPER_ADMIN) {
    role = "super_admin";
    adminCode = adminRow?.admin_code || "ED-SUPER-01";
    name = adminRow?.name || "A.S. Karnish";
  } else if (adminRow && Number(adminRow.is_active) === 1) {
    role = adminRow.role;
    adminCode = adminRow.admin_code || "";
    name = adminRow.name || email.split("@")[0];
  }

  if (!role) {
    return { ok: false, response: errorResponse("Your account is not authorized as an admin.", 403) };
  }

  if (requiredRole === "super_admin" && role !== "super_admin") {
    return { ok: false, response: errorResponse("Super Admin privileges required.", 403) };
  }

  return {
    ok: true,
    admin: { email, name, role, admin_code: adminCode, uid: claims.sub }
  };
}
