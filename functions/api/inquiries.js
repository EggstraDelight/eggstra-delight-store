import { jsonResponse, errorResponse, normalizeMobile, normalizeEmail } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;
  const { results } = await env.DB.prepare("SELECT * FROM inquiries ORDER BY created_at DESC LIMIT 300").all();
  return jsonResponse({ inquiries: results || [] });
}

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON body.");

  const businessName = String(body.business_name || "").trim();
  const contactName = String(body.contact_name || "").trim();
  const phone = normalizeMobile(body.phone);
  if (!businessName || !contactName || phone.length !== 10) {
    return errorResponse("Business name, contact name, and 10-digit phone are required.");
  }

  const res = await env.DB.prepare(
    `INSERT INTO inquiries (business_name, contact_name, phone, email, weekly_volume, location, message)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    businessName,
    contactName,
    phone,
    normalizeEmail(body.email || ""),
    String(body.weekly_volume || "").trim(),
    String(body.location || "").trim(),
    String(body.message || "").trim()
  ).run();

  const row = await env.DB.prepare("SELECT * FROM inquiries WHERE id = ?").bind(res.meta.last_row_id).first();
  return jsonResponse({ inquiry: row }, 201);
}

export async function onRequestPut({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || !body.id) return errorResponse("Inquiry ID required.");

  const status = String(body.status || "New").trim();
  const allowed = ["New", "Contacted", "Quoted", "Active Partner", "Closed"];
  if (!allowed.includes(status)) return errorResponse("Invalid status.");

  await env.DB.prepare(
    "UPDATE inquiries SET status = ?, admin_notes = ? WHERE id = ?"
  ).bind(status, String(body.admin_notes || "").trim(), Number(body.id)).run();
  return jsonResponse({ ok: true });
}
