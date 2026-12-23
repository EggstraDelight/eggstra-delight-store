import { jsonResponse, errorResponse, formatProductRow } from "../_utils.js";
import { requireAdmin } from "../_auth_helper.js";
import { notifyStockAlertSubscribers } from "../stock-alerts.js";
import { logUsageEvent } from "../_usage_logger.js";

export async function onRequestGet({ params, env }) {
  const id = Number(params.id);
  if (!id) return errorResponse("Invalid product ID.");
  const row = await env.DB.prepare("SELECT * FROM products WHERE id = ? LIMIT 1").bind(id).first();
  if (!row) return errorResponse("Product not found.", 404);
  const rStat = await env.DB.prepare(
    "SELECT AVG(rating) AS avg, COUNT(*) AS count FROM reviews WHERE product_id = ?"
  ).bind(id).first();
  return jsonResponse({ product: formatProductRow(row, rStat) });
}

export async function onRequestPut({ params, request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const id = Number(params.id);
  if (!id) return errorResponse("Invalid product ID.");

  const existing = await env.DB.prepare("SELECT * FROM products WHERE id = ? LIMIT 1").bind(id).first();
  if (!existing) return errorResponse("Product not found.", 404);

  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON body.");

  const price = body.price != null ? Number(body.price) : Number(existing.price);
  if (!price || price <= 0) return errorResponse("Price must be greater than 0.");

  let offerPrice = existing.offer_price;
  if ("offer_price" in body) {
    const raw = body.offer_price;
    offerPrice = raw !== "" && raw != null && Number(raw) > 0 && Number(raw) < price ? Number(raw) : null;
  }

  const prevStock = Number(existing.stock || 0);
  const newStock = body.stock != null ? Math.max(0, Math.round(Number(body.stock))) : prevStock;
  const imagesJson = Array.isArray(body.images) ? JSON.stringify(body.images.slice(0, 5)) : existing.images;
  const highlightsJson = Array.isArray(body.highlights) ? JSON.stringify(body.highlights) : existing.highlights;
  const specsJson = body.specs && typeof body.specs === "object" ? JSON.stringify(body.specs) : existing.specs;

  const nextTitle = body.title != null ? String(body.title).trim() : existing.title;
  const nextSku = body.sku != null ? String(body.sku).trim().toUpperCase() : existing.sku;

  await env.DB.prepare(
    `UPDATE products SET
       sku = ?, title = ?, brand = ?, category = ?, pack_size = ?, egg_count = ?, hsn_code = ?,
       price = ?, offer_price = ?, stock = ?, low_stock_threshold = ?, badge = ?, description = ?,
       highlights = ?, specs = ?, image = ?, images = ?, is_active = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).bind(
    nextSku,
    nextTitle,
    body.brand != null ? String(body.brand).trim() : existing.brand,
    body.category != null ? String(body.category).trim() : existing.category,
    body.pack_size != null ? String(body.pack_size).trim() : existing.pack_size,
    body.egg_count != null ? Math.max(1, Math.round(Number(body.egg_count))) : existing.egg_count,
    body.hsn_code != null ? String(body.hsn_code).trim() : existing.hsn_code,
    price,
    offerPrice,
    newStock,
    body.low_stock_threshold != null ? Math.max(1, Math.round(Number(body.low_stock_threshold))) : existing.low_stock_threshold,
    body.badge != null ? String(body.badge).trim() : existing.badge,
    body.description != null ? String(body.description).trim() : existing.description,
    highlightsJson,
    specsJson,
    body.image != null ? String(body.image) : existing.image,
    imagesJson,
    body.is_active != null ? (body.is_active ? 1 : 0) : existing.is_active,
    id
  ).run();

  if (newStock !== prevStock) {
    await env.DB.prepare(
      `INSERT INTO stock_logs (product_id, sku, product_title, change_qty, prev_stock, new_stock, reason, note, actor_email)
       VALUES (?, ?, ?, ?, ?, ?, 'Product Edit Adjustment', 'Updated via Edit Product modal', ?)`
    ).bind(id, nextSku, nextTitle, newStock - prevStock, prevStock, newStock, auth.admin.email).run();
  }

  let notifiedCount = 0;
  if (prevStock === 0 && newStock > 0) {
    notifiedCount = await notifyStockAlertSubscribers(env, {
      id,
      sku: nextSku,
      title: nextTitle,
      pack_size: body.pack_size ?? existing.pack_size,
      price,
      offer_price: offerPrice,
      stock: newStock
    });
  }

  await logUsageEvent(env.DB, { service: "d1", event_type: "product_update", d1_writes_est: newStock !== prevStock ? 2 : 1 });
  const updated = await env.DB.prepare("SELECT * FROM products WHERE id = ?").bind(id).first();
  return jsonResponse({ product: formatProductRow(updated), alerts_notified: notifiedCount });
}

export async function onRequestDelete({ params, request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const id = Number(params.id);
  if (!id) return errorResponse("Invalid product ID.");

  const res = await env.DB.prepare("DELETE FROM products WHERE id = ?").bind(id).run();
  if (!res.meta.changes) return errorResponse("Product not found.", 404);
  await logUsageEvent(env.DB, { service: "d1", event_type: "product_delete", d1_writes_est: 1 });
  return jsonResponse({ ok: true });
}
