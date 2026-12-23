import { jsonResponse, errorResponse, formatProductRow, generateSku, extractSkuFromText } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";
import { logUsageEvent } from "./_usage_logger.js";

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const includeInactive = url.searchParams.get("all") === "1";
  const skuParam = url.searchParams.get("sku");

  if (skuParam) {
    const cleanSku = extractSkuFromText(skuParam);
    const row = await env.DB.prepare(
      "SELECT * FROM products WHERE upper(sku) = upper(?) LIMIT 1"
    ).bind(cleanSku).first();
    if (!row) return errorResponse("Product not found.", 404);
    const rStat = await env.DB.prepare(
      "SELECT AVG(rating) AS avg, COUNT(*) AS count FROM reviews WHERE product_id = ?"
    ).bind(row.id).first();
    return jsonResponse({ product: formatProductRow(row, rStat) });
  }

  const sql = includeInactive
    ? "SELECT * FROM products ORDER BY id DESC"
    : "SELECT * FROM products WHERE is_active = 1 ORDER BY id ASC";
  const { results } = await env.DB.prepare(sql).all();

  const { results: ratingRows } = await env.DB.prepare(
    "SELECT product_id, AVG(rating) AS avg, COUNT(*) AS count FROM reviews GROUP BY product_id"
  ).all();
  const rMap = {};
  for (const r of ratingRows || []) rMap[Number(r.product_id)] = r;

  await logUsageEvent(env.DB, {
    service: "d1",
    event_type: "products_read",
    d1_reads_est: (results?.length || 0) + (ratingRows?.length || 0)
  });

  const products = (results || []).map((row) => formatProductRow(row, rMap[Number(row.id)] || null));
  return jsonResponse({ products });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON body.");

  const title = String(body.title || "").trim();
  const category = String(body.category || "Daily Packs").trim();
  const price = Number(body.price);
  if (!title) return errorResponse("Product title is required.");
  if (!price || price <= 0) return errorResponse("Valid regular price is required.");

  const offerRaw = body.offer_price;
  const offerPrice = offerRaw !== "" && offerRaw != null && Number(offerRaw) > 0 && Number(offerRaw) < price
    ? Number(offerRaw)
    : null;
  const sku = String(body.sku || "").trim().toUpperCase() || generateSku(category);
  const stock = Math.max(0, Math.round(Number(body.stock || 0)));
  const lowThresh = Math.max(1, Math.round(Number(body.low_stock_threshold || 10)));
  const eggCount = Math.max(1, Math.round(Number(body.egg_count || 6)));
  const imagesArr = Array.isArray(body.images) ? body.images.slice(0, 5) : [];
  const mainImage = String(body.image || imagesArr[0] || "");
  const highlights = JSON.stringify(Array.isArray(body.highlights) ? body.highlights : []);
  const specs = JSON.stringify(body.specs && typeof body.specs === "object" ? body.specs : {});

  try {
    const res = await env.DB.prepare(
      `INSERT INTO products
       (sku, title, brand, category, pack_size, egg_count, hsn_code, price, offer_price, stock, low_stock_threshold, badge, description, highlights, specs, image, images, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      sku,
      title,
      String(body.brand || "Eggstra Delight").trim(),
      category,
      String(body.pack_size || `Pack of ${eggCount} Eggs`).trim(),
      eggCount,
      String(body.hsn_code || "0407").trim(),
      price,
      offerPrice,
      stock,
      lowThresh,
      String(body.badge || "").trim(),
      String(body.description || "").trim(),
      highlights,
      specs,
      mainImage,
      JSON.stringify(imagesArr),
      body.is_active === false ? 0 : 1
    ).run();

    const newId = res.meta.last_row_id;
    if (stock > 0) {
      await env.DB.prepare(
        `INSERT INTO stock_logs (product_id, sku, product_title, change_qty, prev_stock, new_stock, reason, note, actor_email)
         VALUES (?, ?, ?, ?, 0, ?, 'Initial Stock', 'Added via Admin Portal', ?)`
      ).bind(newId, sku, title, stock, stock, auth.admin.email).run();
    }

    await logUsageEvent(env.DB, { service: "d1", event_type: "product_create", d1_writes_est: 2 });
    const row = await env.DB.prepare("SELECT * FROM products WHERE id = ?").bind(newId).first();
    return jsonResponse({ product: formatProductRow(row) }, 201);
  } catch (err) {
    if (String(err?.message || "").includes("UNIQUE")) {
      return errorResponse(`SKU "${sku}" already exists. Try another SKU or leave blank to auto-generate.`, 409);
    }
    return errorResponse("Failed to create product.", 500, err?.message || "");
  }
}
