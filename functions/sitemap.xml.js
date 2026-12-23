export async function onRequestGet({ request, env }) {
  const origin = new URL(request.url).origin;
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    { loc: `${origin}/`, lastmod: today, priority: "1.0" }
  ];

  try {
    if (env.DB) {
      const { results } = await env.DB.prepare(
        "SELECT sku, updated_at FROM products WHERE is_active = 1 ORDER BY id DESC"
      ).all();
      for (const row of results || []) {
        const mod = (row.updated_at || today).slice(0, 10);
        urls.push({
          loc: `${origin}/?sku=${encodeURIComponent(row.sku)}`,
          lastmod: mod,
          priority: "0.8"
        });
      }
    }
  } catch (err) {
    console.warn("sitemap error:", err?.message || err);
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u.loc.replace(/&/g, "&amp;")}</loc><lastmod>${u.lastmod}</lastmod><priority>${u.priority}</priority></url>`).join("\n")}
</urlset>`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600"
    }
  });
}
