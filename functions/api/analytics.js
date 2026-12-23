import { jsonResponse, safeJsonParse } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env, "super_admin");
  if (!auth.ok) return auth.response;

  const { results: orders } = await env.DB.prepare(
    "SELECT order_id, items, total, status, created_at FROM orders ORDER BY created_at DESC LIMIT 2000"
  ).all();

  const { results: products } = await env.DB.prepare(
    "SELECT id, sku, title, category, stock, low_stock_threshold, price, offer_price FROM products"
  ).all();

  const { results: aiQueries } = await env.DB.prepare(
    "SELECT query, COUNT(*) AS count FROM ai_queries GROUP BY lower(query) ORDER BY count DESC LIMIT 12"
  ).all();

  const catMap = {};
  for (const p of products || []) catMap[Number(p.id)] = p.category || "Other";

  const now = new Date();
  const dailyMap = {};
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    dailyMap[d.toISOString().slice(0, 10)] = 0;
  }

  const monthlyMap = {};
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    monthlyMap[key] = 0;
  }

  const categoryRev = {};
  const productQty = {};
  let validRevenue = 0;
  let validCount = 0;

  for (const o of orders || []) {
    if (o.status === "Cancelled") continue;
    const tot = Number(o.total || 0);
    validRevenue += tot;
    validCount++;
    const dayKey = String(o.created_at || "").slice(0, 10);
    const monthKey = String(o.created_at || "").slice(0, 7);
    if (dayKey in dailyMap) dailyMap[dayKey] += tot;
    if (monthKey in monthlyMap) monthlyMap[monthKey] += tot;

    const items = safeJsonParse(o.items, []);
    for (const item of items) {
      const cat = catMap[Number(item.product_id)] || "Eggs";
      categoryRev[cat] = (categoryRev[cat] || 0) + Number(item.line_total || 0);
      const pName = item.title || item.sku || "Egg Pack";
      productQty[pName] = (productQty[pName] || 0) + Number(item.qty || 0);
    }
  }

  const lowStockAlerts = (products || [])
    .filter((p) => Number(p.stock || 0) <= Number(p.low_stock_threshold || 10))
    .sort((a, b) => Number(a.stock) - Number(b.stock));

  const topProducts = Object.entries(productQty)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([title, qty]) => ({ title, qty }));

  return jsonResponse({
    kpis: {
      total_revenue: Math.round(validRevenue),
      valid_orders: validCount,
      avg_order_value: validCount ? Math.round(validRevenue / validCount) : 0,
      low_stock_count: lowStockAlerts.length
    },
    daily_revenue: Object.entries(dailyMap).map(([date, revenue]) => ({ date, revenue: Math.round(revenue) })),
    monthly_revenue: Object.entries(monthlyMap).map(([month, revenue]) => ({ month, revenue: Math.round(revenue) })),
    top_categories: Object.entries(categoryRev).sort((a, b) => b[1] - a[1]).map(([category, revenue]) => ({ category, revenue: Math.round(revenue) })),
    top_products: topProducts,
    low_stock_alerts: lowStockAlerts,
    top_ai_queries: aiQueries || []
  });
}
