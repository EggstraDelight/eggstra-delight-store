import { jsonResponse, errorResponse } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";
import { notifyStockAlertSubscribers } from "./stock-alerts.js";
import { logUsageEvent } from "./_usage_logger.js";

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const productId = Number(url.searchParams.get("product_id") || 0);

  const { results: products } = await env.DB.prepare(
    "SELECT id, sku, title, category, pack_size, stock, low_stock_threshold, price, offer_price, is_active FROM products ORDER BY stock ASC, id ASC"
  ).all();

  let logs;
  if (productId) {
    const res = await env.DB.prepare(
      "SELECT * FROM stock_logs WHERE product_id = ? ORDER BY created_at DESC LIMIT 200"
    ).bind(productId).all();
    logs = res.results || [];
  } else {
    const res = await env.DB.prepare(
      "SELECT * FROM stock_logs ORDER BY created_at DESC LIMIT 250"
    ).all();
    logs = res.results || [];
  }

  const totalUnits = (products || []).reduce((s, p) => s + Number(p.stock || 0), 0);
  const outOfStock = (products || []).filter((p) => Number(p.stock || 0) <= 0).length;
  const lowStock = (products || []).filter((p) => Number(p.stock || 0) > 0 && Number(p.stock || 0) <= Number(p.low_stock_threshold || 10)).length;
  const stockValue = (products || []).reduce((s, p) => {
    const eff = p.offer_price && Number(p.offer_price) > 0 && Number(p.offer_price) < Number(p.price) ? Number(p.offer_price) : Number(p.price);
    return s + Number(p.stock || 0) * eff;
  }, 0);

  return jsonResponse({
    summary: {
      sku_count: (products || []).length,
      total_units: totalUnits,
      low_stock: lowStock,
      out_of_stock: outOfStock,
      stock_value: Math.round(stockValue)
    },
    products: products || [],
    logs
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON body.");

  const productId = Number(body.product_id || 0);
  const delta = Math.round(Number(body.change_qty || 0));
  const reason = String(body.reason || "Manual Adjustment").trim();
  const note = String(body.note || "").trim();

  if (!productId || !delta) {
    return errorResponse("Valid product_id and non-zero change_qty are required.");
  }

  const product = await env.DB.prepare("SELECT * FROM products WHERE id = ? LIMIT 1").bind(productId).first();
  if (!product) return errorResponse("Product not found.", 404);

  const prevStock = Number(product.stock || 0);
  const newStock = Math.max(0, prevStock + delta);
  const actualDelta = newStock - prevStock;

  await env.DB.prepare(
    "UPDATE products SET stock = ?, updated_at = datetime('now') WHERE id = ?"
  ).bind(newStock, productId).run();

  await env.DB.prepare(
    `INSERT INTO stock_logs (product_id, sku, product_title, change_qty, prev_stock, new_stock, reason, note, actor_email)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(product.id, product.sku, product.title, actualDelta, prevStock, newStock, reason, note, auth.admin.email).run();

  let alertsNotified = 0;
  if (prevStock === 0 && newStock > 0) {
    alertsNotified = await notifyStockAlertSubscribers(env, { ...product, stock: newStock });
  }

  await logUsageEvent(env.DB, { service: "d1", event_type: "stock_adjust", d1_writes_est: 2, detail: `${product.sku} ${actualDelta}` });

  return jsonResponse({
    ok: true,
    product_id: productId,
    prev_stock: prevStock,
    new_stock: newStock,
    alerts_notified: alertsNotified
  });
}
