import { extractSkuFromText, safeJsonParse } from "./api/_utils.js";

function escAttr(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/admin") ||
    url.pathname.startsWith("/css/") ||
    url.pathname.startsWith("/js/") ||
    url.pathname === "/sitemap.xml" ||
    url.pathname.match(/\.(js|css|png|jpg|jpeg|webp|svg|ico|json|xml|txt)$/i)
  ) {
    return next();
  }

  const rawSku = url.searchParams.get("sku");
  const rawBatch = url.searchParams.get("batch");
  if ((!rawSku && !rawBatch) || !env.DB) {
    return next();
  }

  const resp = await next();
  const ct = resp.headers.get("Content-Type") || "";
  if (!ct.includes("text/html")) return resp;

  let ogTitle = "Eggstra Delight — Free-Range Country Hen Eggs";
  let ogDesc = "Order 100% natural Naatu Kozhi eggs directly from our farm in Modakurichi, Erode & Coimbatore. FSSAI Certified.";
  let ogUrl = url.href;
  let ogImage = "";

  try {
    if (rawSku) {
      const cleanSku = extractSkuFromText(rawSku);
      const row = await env.DB.prepare(
        "SELECT sku, title, pack_size, price, offer_price, description, image, images FROM products WHERE upper(sku) = upper(?) LIMIT 1"
      ).bind(cleanSku).first();

      if (row) {
        const eff = row.offer_price && Number(row.offer_price) > 0 && Number(row.offer_price) < Number(row.price)
          ? Number(row.offer_price)
          : Number(row.price);
        ogTitle = `${row.title} (${row.pack_size}) — ₹${eff} | Eggstra Delight`;
        ogDesc = row.description || `Fresh ${row.pack_size} from Eggstra Delight. Free-range country hen eggs delivered fresh.`;
        ogUrl = `${url.origin}/?sku=${encodeURIComponent(row.sku)}`;
        const imgs = safeJsonParse(row.images, []);
        const candidateImg = row.image || (imgs[0] || "");
        if (candidateImg && candidateImg.startsWith("https://")) {
          ogImage = candidateImg;
        }
      }
    } else if (rawBatch) {
      ogTitle = `Freshness Batch Verification (${rawBatch}) — Eggstra Delight`;
      ogDesc = "Verify laying date, pack date, flock origin, and best-before freshness details for your Eggstra Delight pack.";
    }
  } catch (err) {
    console.warn("OG middleware skipped:", err?.message || err);
    return resp;
  }

  const html = await resp.text();
  const ogTags = [
    `<meta property="og:type" content="product" />`,
    `<meta property="og:site_name" content="Eggstra Delight" />`,
    `<meta property="og:title" content="${escAttr(ogTitle)}" />`,
    `<meta property="og:description" content="${escAttr(ogDesc)}" />`,
    `<meta property="og:url" content="${escAttr(ogUrl)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escAttr(ogTitle)}" />`,
    `<meta name="twitter:description" content="${escAttr(ogDesc)}" />`,
    ogImage ? `<meta property="og:image" content="${escAttr(ogImage)}" />` : ""
  ].filter(Boolean).join("\n  ");

  const updated = html.replace("</head>", `  ${ogTags}\n</head>`);
  const headers = new Headers(resp.headers);
  headers.delete("content-length");
  return new Response(updated, { status: resp.status, headers });
}
