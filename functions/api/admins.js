import { jsonResponse, errorResponse, normalizeEmail } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env, "super_admin");
  if (!auth.ok) return auth.response;
  const { results } = await env.DB.prepare(
    "SELECT id, email, name, role, admin_code, is_active, created_at FROM admins ORDER BY id ASC"
  ).all();
  return jsonResponse({ admins: results || [], current_admin: auth.admin });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAdmin(request, env, "super_admin");
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON body.");

  const email = normalizeEmail(body.email);
  const name = String(body.name || "").trim();
  const role = body.role === "super_admin" ? "super_admin" : "inventory_admin";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return errorResponse("Valid admin email is required.");
  }

  const code = String(body.admin_code || "").trim() || `ED-${role === "super_admin" ? "SUPER" : "INV"}-${Math.floor(10 + Math.random() * 89)}`;
  await env.DB.prepare(
    `INSERT INTO admins (email, name, role, admin_code, is_active)
     VALUES (?, ?, ?, ?, 1)
     ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = excluded.role, is_active = 1`
  ).bind(email, name || email.split("@")[0], role, code).run();

  const { results } = await env.DB.prepare("SELECT * FROM admins ORDER BY id ASC").all();
  return jsonResponse({ admins: results || [] }, 201);
}

export async function onRequestDelete({ request, env }) {
  const auth = await requireAdmin(request, env, "super_admin");
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const email = normalizeEmail(url.searchParams.get("email") || "");
  if (!email) return errorResponse("Admin email required.");
  if (email === "eggstradelight@gmail.com") {
    return errorResponse("Cannot remove the primary Super Admin account.", 400);
  }
  await env.DB.prepare("DELETE FROM admins WHERE lower(email) = ?").bind(email).run();
  return jsonResponse({ ok: true });
}
