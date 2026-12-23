import {
  jsonResponse, errorResponse, normalizeMobile, normalizeEmail,
  hashPassword, verifyPassword, generateToken
} from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";
import { logUsageEvent } from "./_usage_logger.js";

function sanitizeCustomer(row) {
  return {
    id: Number(row.id),
    name: row.name,
    mobile: row.mobile,
    email: row.email || "",
    address: row.address || "",
    city: row.city || "",
    pincode: row.pincode || "",
    created_at: row.created_at
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const { results } = await env.DB.prepare(
    `SELECT c.id, c.name, c.mobile, c.email, c.address, c.city, c.pincode, c.created_at,
            COUNT(o.id) AS order_count,
            COALESCE(SUM(CASE WHEN o.status != 'Cancelled' THEN o.total ELSE 0 END), 0) AS total_spent
     FROM customers c
     LEFT JOIN orders o ON o.customer_mobile = c.mobile
     GROUP BY c.id
     ORDER BY c.created_at DESC`
  ).all();

  return jsonResponse({ customers: results || [] });
}

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON payload.");

  const action = String(body.action || "login").toLowerCase();

  if (action === "signup") {
    const name = String(body.name || "").trim();
    const mobile = normalizeMobile(body.mobile);
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");
    const otpCode = String(body.otp_code || "").trim();

    if (!name) return errorResponse("Full name is required.");
    if (mobile.length !== 10) return errorResponse("Valid 10-digit mobile number is required.");
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return errorResponse("Valid email address is required.");
    if (password.length < 6) return errorResponse("Password must be at least 6 characters.");

    const existingMob = await env.DB.prepare("SELECT id FROM customers WHERE mobile = ? LIMIT 1").bind(mobile).first();
    if (existingMob) return errorResponse("An account with this mobile number already exists. Please sign in.", 409);

    const otpRow = await env.DB.prepare(
      "SELECT * FROM email_otps WHERE email = ? AND purpose = 'signup' ORDER BY created_at DESC LIMIT 1"
    ).bind(email).first();

    if (!otpRow || (Number(otpRow.verified) !== 1 && otpRow.otp_code !== otpCode) || new Date(otpRow.expires_at).getTime() <= Date.now()) {
      return errorResponse("Valid verified Email OTP is required to complete Sign Up.", 400);
    }

    const { salt, hash } = await hashPassword(password);
    const ins = await env.DB.prepare(
      `INSERT INTO customers (name, mobile, email, password_hash, password_salt, city, pincode)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(name, mobile, email, hash, salt, String(body.city || "").trim(), String(body.pincode || "").trim()).run();

    const token = generateToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    await env.DB.prepare(
      "INSERT INTO customer_sessions (token, customer_id, mobile, expires_at) VALUES (?, ?, ?, ?)"
    ).bind(token, ins.meta.last_row_id, mobile, expiresAt).run();

    await logUsageEvent(env.DB, { service: "d1", event_type: "customer_signup", d1_writes_est: 2 });
    const row = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(ins.meta.last_row_id).first();
    return jsonResponse({ customer: sanitizeCustomer(row), token }, 201);
  }

  if (action === "login") {
    const mobile = normalizeMobile(body.mobile);
    const password = String(body.password || "");
    if (mobile.length !== 10 || !password) return errorResponse("Enter your 10-digit mobile number and password.");

    const row = await env.DB.prepare("SELECT * FROM customers WHERE mobile = ? LIMIT 1").bind(mobile).first();
    if (!row) return errorResponse("Invalid mobile number or password.", 401);

    const valid = await verifyPassword(password, row.password_hash, row.password_salt);
    if (!valid) return errorResponse("Invalid mobile number or password.", 401);

    const token = generateToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    await env.DB.prepare(
      "INSERT INTO customer_sessions (token, customer_id, mobile, expires_at) VALUES (?, ?, ?, ?)"
    ).bind(token, row.id, row.mobile, expiresAt).run();

    return jsonResponse({ customer: sanitizeCustomer(row), token });
  }

  if (action === "reset_password") {
    const email = normalizeEmail(body.email);
    const otpCode = String(body.otp_code || "").trim();
    const newPassword = String(body.new_password || "");
    if (!email || newPassword.length < 6) return errorResponse("Valid email and password (6+ chars) required.");

    const otpRow = await env.DB.prepare(
      "SELECT * FROM email_otps WHERE email = ? AND purpose = 'reset' ORDER BY created_at DESC LIMIT 1"
    ).bind(email).first();
    if (!otpRow || (Number(otpRow.verified) !== 1 && otpRow.otp_code !== otpCode) || new Date(otpRow.expires_at).getTime() <= Date.now()) {
      return errorResponse("Invalid or expired Email OTP.", 400);
    }

    const cust = await env.DB.prepare("SELECT id FROM customers WHERE lower(email) = ? LIMIT 1").bind(email).first();
    if (!cust) return errorResponse("Account not found.", 404);

    const { salt, hash } = await hashPassword(newPassword);
    await env.DB.prepare(
      "UPDATE customers SET password_hash = ?, password_salt = ?, updated_at = datetime('now') WHERE id = ?"
    ).bind(hash, salt, cust.id).run();
    await env.DB.prepare("DELETE FROM customer_sessions WHERE customer_id = ?").bind(cust.id).run();
    return jsonResponse({ ok: true, message: "Password updated! You can now sign in with your mobile number." });
  }

  if (action === "logout") {
    const token = String(body.token || "").trim();
    if (token) await env.DB.prepare("DELETE FROM customer_sessions WHERE token = ?").bind(token).run();
    return jsonResponse({ ok: true });
  }

  return errorResponse("Unsupported action.");
}

export async function onRequestPut({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON payload.");

  const mobile = normalizeMobile(body.mobile);
  const token = String(body.token || "").trim();
  if (!mobile || !token) return errorResponse("Authentication required.", 401);

  const sess = await env.DB.prepare(
    "SELECT customer_id, expires_at FROM customer_sessions WHERE token = ? AND mobile = ? LIMIT 1"
  ).bind(token, mobile).first();
  if (!sess || new Date(sess.expires_at).getTime() <= Date.now()) {
    return errorResponse("Session expired. Please sign in again.", 401);
  }

  const name = String(body.name || "").trim();
  if (!name) return errorResponse("Name cannot be empty.");

  await env.DB.prepare(
    `UPDATE customers SET name = ?, email = ?, address = ?, city = ?, pincode = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).bind(
    name,
    normalizeEmail(body.email || ""),
    String(body.address || "").trim(),
    String(body.city || "").trim(),
    String(body.pincode || "").trim(),
    sess.customer_id
  ).run();

  const updated = await env.DB.prepare("SELECT * FROM customers WHERE id = ?").bind(sess.customer_id).first();
  return jsonResponse({ customer: sanitizeCustomer(updated) });
}
