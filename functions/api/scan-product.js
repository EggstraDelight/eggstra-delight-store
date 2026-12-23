import { jsonResponse, errorResponse, safeJsonParse } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";
import { callGeminiWithFallback } from "./_gemini_helper.js";

export async function onRequestPost({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON body.");

  const images = Array.isArray(body.images) ? body.images.slice(0, 5) : [];
  if (!images.length) return errorResponse("Upload 1 to 5 product images to scan.");

  const parts = [
    {
      text: `You are an expert e-commerce catalog assistant for Eggstra Delight, a free-range country hen (Naatu Kozhi) egg farm in Erode/Coimbatore, Tamil Nadu.
Analyze ALL provided product/carton/label/MRP images together (front photo, back nutrition label, price sticker, etc.) and return ONLY valid JSON with these exact keys:
{
  "title": "Short clean product title",
  "brand": "Eggstra Delight or visible brand",
  "category": "Daily Packs | Farm Trays | Subscriptions | Specialty",
  "pack_size": "e.g. Pack of 12 Eggs",
  "egg_count": 12,
  "price": 220,
  "offer_price": 185,
  "badge": "e.g. Most Popular or Limited Batch",
  "description": "Concise 1-2 sentence storefront description",
  "highlights": ["bullet 1", "bullet 2", "bullet 3"],
  "specs": {"Breed": "...", "Pack Size": "...", "Shelf Life": "...", "Origin": "..."}
}
If a price or field is not visible, estimate reasonably or leave offer_price as null. Return pure JSON only, no markdown fences.`
    }
  ];

  for (const dataUrl of images) {
    const match = String(dataUrl || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) continue;
    parts.push({
      inlineData: {
        mimeType: match[1],
        data: match[2]
      }
    });
  }

  if (parts.length < 2) {
    return errorResponse("No valid base64 image data found.");
  }

  const ai = await callGeminiWithFallback(env, env.DB, {
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
    eventType: "scan_product"
  });

  if (!ai.ok) {
    return errorResponse(ai.error || "Gemini Vision scan failed.", ai.status || 503);
  }

  const cleaned = ai.text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const parsed = safeJsonParse(cleaned, null);
  if (!parsed) {
    return errorResponse("AI returned unreadable format. Please try again with clearer lighting.", 502, cleaned.slice(0, 200));
  }

  return jsonResponse({ data: parsed, model: ai.model });
}
