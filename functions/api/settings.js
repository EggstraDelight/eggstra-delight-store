import { jsonResponse, errorResponse, getSettingsMap, safeJsonParse } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";

export async function onRequestGet({ env }) {
  const map = await getSettingsMap(env.DB);
  return jsonResponse({
    settings: {
      store_name: map.store_name || "Eggstra Delight",
      store_tagline: map.store_tagline || "100% Free-Range Country Hen Eggs",
      store_email: map.store_email || "eggstradelight@gmail.com",
      store_whatsapp: map.store_whatsapp || "919999999999",
      store_address: map.store_address || "11/A, Gandhi Street, Aluthupalayam, Modakurichi, Erode, Tamil Nadu - 638104",
      fssai_number: map.fssai_number || "22425062000247",
      fssai_validity: map.fssai_validity || "22 May 2027",
      gst_number: map.gst_number || "",
      gst_rate: Number(map.gst_rate ?? 0),
      free_delivery_threshold: Number(map.free_delivery_threshold ?? 300),
      delivery_fee: Number(map.delivery_fee ?? 30),
      collect_reviews: map.collect_reviews === "true",
      show_reviews: map.show_reviews === "true",
      store_domain: map.store_domain || "",
      delivery_zones: safeJsonParse(map.delivery_zones, {})
    }
  });
}

export async function onRequestPut({ request, env }) {
  const auth = await requireAdmin(request, env, "super_admin");
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return errorResponse("Invalid JSON body.");

  const allowedKeys = [
    "store_name", "store_tagline", "store_email", "store_whatsapp", "store_address",
    "fssai_number", "fssai_validity", "gst_number", "gst_rate",
    "free_delivery_threshold", "delivery_fee", "collect_reviews", "show_reviews",
    "store_domain", "delivery_zones"
  ];

  for (const key of allowedKeys) {
    if (!(key in body)) continue;
    let val = body[key];
    if (key === "delivery_zones" && typeof val === "object") val = JSON.stringify(val);
    else if (typeof val === "boolean") val = val ? "true" : "false";
    else val = String(val ?? "").trim();

    await env.DB.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    ).bind(key, val).run();
  }

  return onRequestGet({ env });
}
