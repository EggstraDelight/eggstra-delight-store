import { jsonResponse, errorResponse, getSettingsMap, normalizeMobile } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const productId = Number(url.searchParams.get("product_id") || 0);
  const settings = await getSettingsMap(env.DB);
  const showReviews = settings.show_reviews === "true";

  if (!showReviews && url.searchParams.get("admin") !== "1") {
    return jsonResponse({ reviews: [], show_reviews: false, collect_reviews: settings.collect_reviews === "true" });
  }

  let rows;
  if (productId) {
    const r = await env.DB.prepare("SELECT * FROM reviews WHERE product_id = ? ORDER BY created_at DESC LIMIT 100").bind(productId).all();
    rows = r.results || [];
  } else {
    const r = await env.DB.prepare("SELECT * FROM reviews ORDER BY created_at DESC LIMIT 200").all();
    rows = r.results || [];
  }
  return jsonResponse({ reviews: rows, show_reviews: showReviews, collect_reviews: settings.collect_reviews === "true" });
}

export async function onRequestPost({ request, env }) {
  const settings = await getSettingsMap(env.DB);
  if (settings.collect_reviews !== "true") {
    return errorResponse("Review submissions are currently turned off by the store admin.", 403);
  }
  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON body.");

  const productId = Number(body.product_id || 0);
  const name = String(body.customer_name || "").trim();
  const rating = Math.round(Number(body.rating || 0));
  const comment = String(body.comment || "").trim();

  if (!productId || !name || rating < 1 || rating > 5) {
    return errorResponse("Valid product, name, and 1–5 star rating are required.");
  }

  const prod = await env.DB.prepare("SELECT id, sku FROM products WHERE id = ? LIMIT 1").bind(productId).first();
  if (!prod) return errorResponse("Product not found.", 404);

  await env.DB.prepare(
    "INSERT INTO reviews (product_id, sku, customer_name, customer_mobile, rating, comment) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(prod.id, prod.sku, name, normalizeMobile(body.customer_mobile || ""), rating, comment).run();

  return jsonResponse({ ok: true, message: "Thank you for your review!" }, 201);
}

export async function onRequestDelete({ request, env }) {
  const auth = await requireAdmin(request, env, "super_admin");
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const id = Number(url.searchParams.get("id") || 0);
  if (!id) return errorResponse("Review ID required.");
  await env.DB.prepare("DELETE FROM reviews WHERE id = ?").bind(id).run();
  return jsonResponse({ ok: true });
}
