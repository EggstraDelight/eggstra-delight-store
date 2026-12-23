import { jsonResponse, errorResponse, normalizeEmail, normalizeMobile, sendBrevoEmail } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";
import { logUsageEvent } from "./_usage_logger.js";

export async function notifyStockAlertSubscribers(env, product) {
  if (!env.DB || !product || Number(product.stock) <= 0) return 0;
  try {
    const { results } = await env.DB.prepare(
      "SELECT id, email FROM stock_alerts WHERE product_id = ? AND notified = 0"
    ).bind(product.id).all();
    if (!results || !results.length) return 0;

    let sentCount = 0;
    for (const row of results) {
      const subject = `Back in Stock: ${product.title} — Eggstra Delight`;
      const html = `
        <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;border:1px solid #E5DEC9;border-radius:12px;padding:20px;background:#FAF6EE;">
          <h2 style="color:#1F4030;margin-top:0;">Fresh Batch Back in Stock!</h2>
          <p style="color:#1E2421;">Great news! <strong>${product.title}</strong> (${product.pack_size || ""}) is back in stock at Eggstra Delight.</p>
          <p style="color:#5A645F;">Current stock: <strong>${product.stock}</strong> packs • Price: <strong>₹${product.offer_price && product.offer_price < product.price ? product.offer_price : product.price}</strong></p>
          <p style="font-size:12px;color:#5A645F;">FSSAI Reg. No: 22425062000247 • Modakurichi, Erode &amp; Coimbatore</p>
        </div>
      `;
      const res = await sendBrevoEmail(env, { to: row.email, subject, html, text: `${product.title} is back in stock!` });
      await logUsageEvent(env.DB, {
        service: "brevo",
        event_type: "stock_alert",
        status: res.sent ? "ok" : (res.skipped ? "skipped" : "err"),
        detail: row.email
      });
      if (res.sent || res.skipped) {
        await env.DB.prepare("UPDATE stock_alerts SET notified = 1 WHERE id = ?").bind(row.id).run();
        if (res.sent) sentCount++;
      }
    }
    return sentCount;
  } catch (err) {
    console.warn("notifyStockAlertSubscribers error:", err?.message || err);
    return 0;
  }
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;
  const { results } = await env.DB.prepare(
    "SELECT id, product_id, sku, product_title, email, mobile, notified, created_at FROM stock_alerts ORDER BY created_at DESC LIMIT 200"
  ).all();
  return jsonResponse({ alerts: results || [] });
}

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON payload.");
  const productId = Number(body.product_id || 0);
  const email = normalizeEmail(body.email);
  const mobile = normalizeMobile(body.mobile || "");

  if (!productId) return errorResponse("Product ID is required.");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return errorResponse("Please enter a valid email address.");
  }

  const product = await env.DB.prepare(
    "SELECT id, sku, title FROM products WHERE id = ? LIMIT 1"
  ).bind(productId).first();
  if (!product) return errorResponse("Product not found.", 404);

  const existing = await env.DB.prepare(
    "SELECT id FROM stock_alerts WHERE product_id = ? AND lower(email) = ? AND notified = 0 LIMIT 1"
  ).bind(productId, email).first();

  if (existing) {
    return jsonResponse({ ok: true, message: "You are already subscribed for restock alerts on this pack." });
  }

  await env.DB.prepare(
    "INSERT INTO stock_alerts (product_id, sku, product_title, email, mobile) VALUES (?, ?, ?, ?, ?)"
  ).bind(product.id, product.sku, product.title, email, mobile).run();

  return jsonResponse({
    ok: true,
    message: `We'll email ${email} as soon as ${product.title} is back in stock!`
  }, 201);
}
