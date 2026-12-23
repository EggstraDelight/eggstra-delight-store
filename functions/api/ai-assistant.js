import { jsonResponse, errorResponse, formatProductRow, getSettingsMap, safeJsonParse } from "./_utils.js";
import { callGeminiWithFallback } from "./_gemini_helper.js";

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  const question = String(body?.question || "").trim();
  if (!question) return errorResponse("Please type a question.");

  const { results } = await env.DB.prepare("SELECT * FROM products WHERE is_active = 1 ORDER BY id ASC").all();
  const catalog = (results || []).map((r) => formatProductRow(r));
  const settings = await getSettingsMap(env.DB);
  const zones = safeJsonParse(settings.delivery_zones, {});

  const catalogContext = catalog.map((p) =>
    `- SKU: ${p.sku} | ${p.title} (${p.pack_size}) | Category: ${p.category} | Price: ₹${p.effective_price}${p.offer_price ? ` (MRP ₹${p.price}, ${p.discount_pct}% OFF)` : ""} | Stock: ${p.stock > 0 ? `${p.stock} available` : "OUT OF STOCK"} | ${p.description}`
  ).join("\n");

  const pinSummary = Object.entries(zones).map(([pin, z]) => `${pin} (${z.area}: ${z.eta})`).join(", ");

  const systemInstruction = `You are "Eggstra Delight AI", a warm, concise shopping assistant for Eggstra Delight — a free-range country hen (Naatu Kozhi) egg farm at ${settings.store_address || "Modakurichi, Erode, Tamil Nadu"}.
FSSAI Reg. No: ${settings.fssai_number || "22425062000247"}.
Free Delivery Threshold: ₹${settings.free_delivery_threshold || 300} (Standard local fee: ₹${settings.delivery_fee || 30}).
Active PIN delivery zones: ${pinSummary}.

LIVE PRODUCT CATALOG (ground all prices, availability, and SKUs strictly in this list):
${catalogContext}

Rules:
- Answer clearly in 2–4 concise sentences or tight bullets.
- Never invent products, prices, or health claims.
- When recommending packs, mention exact SKUs like ED-DAY-0012 so the UI can show clickable product chips.`;

  const ai = await callGeminiWithFallback(env, env.DB, {
    systemInstruction,
    contents: [{ role: "user", parts: [{ text: question }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 350 },
    eventType: "ask_ai"
  });

  if (!ai.ok) {
    return errorResponse(ai.error || "Ask AI is temporarily busy. Please try again in a moment.", ai.status || 503);
  }

  const skuMatches = Array.from(new Set((ai.text.match(/ED-[A-Z]{2,5}-\d{3,6}/gi) || []).map((s) => s.toUpperCase())));
  const recommended = catalog.filter((p) => skuMatches.includes(p.sku.toUpperCase()));

  try {
    await env.DB.prepare("INSERT INTO ai_queries (query, recommended_skus) VALUES (?, ?)").bind(question.slice(0, 200), JSON.stringify(skuMatches)).run();
  } catch {}

  return jsonResponse({
    answer: ai.text,
    model: ai.model,
    recommended_products: recommended.map((p) => ({
      id: p.id,
      sku: p.sku,
      title: p.title,
      pack_size: p.pack_size,
      price: p.effective_price,
      stock: p.stock
    }))
  });
}
