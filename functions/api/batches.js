import { jsonResponse, errorResponse, normalizeMobile } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const orderId = url.searchParams.get("order_id");
  const code = url.searchParams.get("batch_code");
  const mobile = url.searchParams.get("mobile");

  if (orderId || code || mobile) {
    let rows = [];
    if (orderId) {
      const r = await env.DB.prepare("SELECT * FROM batches WHERE upper(order_id) = upper(?) ORDER BY id DESC").bind(orderId.trim()).all();
      rows = r.results || [];
    } else if (code) {
      const r = await env.DB.prepare("SELECT * FROM batches WHERE upper(batch_code) = upper(?) ORDER BY id DESC").bind(code.trim()).all();
      rows = r.results || [];
    } else if (mobile) {
      const mob = normalizeMobile(mobile);
      const r = await env.DB.prepare("SELECT * FROM batches WHERE customer_mobile = ? ORDER BY id DESC LIMIT 30").bind(mob).all();
      rows = r.results || [];
    }
    return jsonResponse({ batches: rows });
  }

  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const { results } = await env.DB.prepare("SELECT * FROM batches ORDER BY created_at DESC LIMIT 300").all();
  return jsonResponse({ batches: results || [] });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON body.");

  const productTitle = String(body.product_title || "").trim();
  const batchCode = String(body.batch_code || "").trim().toUpperCase();
  const layingDate = String(body.laying_date || "").trim();
  const packDate = String(body.pack_date || layingDate).trim();
  const shelfDays = Math.max(1, Math.round(Number(body.shelf_life_days || 14)));

  if (!productTitle || !batchCode || !layingDate) {
    return errorResponse("product_title, batch_code, and laying_date are required.");
  }

  let expiryDate = String(body.expiry_date || "").trim();
  if (!expiryDate) {
    const dt = new Date(packDate || layingDate);
    if (!Number.isNaN(dt.getTime())) {
      dt.setDate(dt.getDate() + shelfDays);
      expiryDate = dt.toISOString().slice(0, 10);
    }
  }

  const res = await env.DB.prepare(
    `INSERT INTO batches
     (order_id, product_id, sku, product_title, batch_code, flock_name, customer_mobile, customer_name, shelf_life_days, laying_date, pack_date, expiry_date, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    String(body.order_id || "").trim(),
    Number(body.product_id || 0),
    String(body.sku || "").trim().toUpperCase(),
    productTitle,
    batchCode,
    String(body.flock_name || "Free-Range Pasture Flock").trim(),
    normalizeMobile(body.customer_mobile || ""),
    String(body.customer_name || "").trim(),
    shelfDays,
    layingDate,
    packDate,
    expiryDate,
    String(body.notes || "").trim()
  ).run();

  const row = await env.DB.prepare("SELECT * FROM batches WHERE id = ?").bind(res.meta.last_row_id).first();
  return jsonResponse({ batch: row }, 201);
}

export async function onRequestDelete({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const id = Number(url.searchParams.get("id") || 0);
  if (!id) return errorResponse("Batch ID required.");
  await env.DB.prepare("DELETE FROM batches WHERE id = ?").bind(id).run();
  return jsonResponse({ ok: true });
}
