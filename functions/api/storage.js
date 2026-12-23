import { jsonResponse } from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";

function computeGeminiResetCountdown() {
  const now = new Date();
  const ptNowStr = now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" });
  const ptNow = new Date(ptNowStr);
  const nextMidnight = new Date(ptNow);
  nextMidnight.setHours(24, 0, 0, 0);
  const diffMs = Math.max(0, nextMidnight.getTime() - ptNow.getTime());
  const hrs = Math.floor(diffMs / 3600000);
  const mins = Math.floor((diffMs % 3600000) / 60000);
  return `${hrs}h ${mins}m`;
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const tables = [
    "products", "orders", "customers", "stock_logs", "batches",
    "reviews", "stock_alerts", "inquiries", "email_otps",
    "admins", "settings", "ai_queries", "usage_events"
  ];

  const tableStats = [];
  let totalRows = 0;
  let estBytes = 0;

  for (const t of tables) {
    try {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ${t}`).first();
      const cnt = Number(row?.cnt || 0);
      const bytesPerRow = t === "products" ? 2800 : t === "orders" ? 900 : 320;
      const bytes = cnt * bytesPerRow;
      totalRows += cnt;
      estBytes += bytes;
      tableStats.push({ table: t, rows: cnt, est_kb: Math.round((bytes / 1024) * 100) / 100 });
    } catch {
      tableStats.push({ table: t, rows: 0, est_kb: 0 });
    }
  }

  let dbSizeBytes = estBytes;
  try {
    const pCount = await env.DB.prepare("PRAGMA page_count").first();
    const pSize = await env.DB.prepare("PRAGMA page_size").first();
    const realBytes = Number(pCount?.page_count || 0) * Number(pSize?.page_size || 0);
    if (realBytes > 0) dbSizeBytes = realBytes;
  } catch {}

  const gemDay = await env.DB.prepare(
    `SELECT event_type, status, COUNT(*) AS cnt, COALESCE(SUM(tokens_est), 0) AS tokens
     FROM usage_events
     WHERE service = 'gemini' AND created_at >= datetime('now', '-24 hours')
     GROUP BY event_type, status`
  ).all();

  const gemMin = await env.DB.prepare(
    `SELECT COUNT(*) AS rpm, COALESCE(SUM(tokens_est), 0) AS tpm
     FROM usage_events
     WHERE service = 'gemini' AND created_at >= datetime('now', '-60 seconds')`
  ).first();

  let rpd = 0;
  let err429 = 0;
  let err503 = 0;
  const featureBreakdown = { ask_ai: 0, scan_product: 0 };

  for (const r of gemDay.results || []) {
    const cnt = Number(r.cnt || 0);
    rpd += cnt;
    if (r.status === "429") err429 += cnt;
    if (r.status === "503") err503 += cnt;
    if (r.event_type in featureBreakdown) featureBreakdown[r.event_type] += cnt;
  }

  const d1Today = await env.DB.prepare(
    `SELECT COALESCE(SUM(d1_reads_est), 0) AS reads, COALESCE(SUM(d1_writes_est), 0) AS writes
     FROM usage_events
     WHERE created_at >= datetime('now', '-24 hours')`
  ).first();

  const brevoToday = await env.DB.prepare(
    `SELECT event_type, COUNT(*) AS cnt
     FROM usage_events
     WHERE service = 'brevo' AND status = 'ok' AND created_at >= datetime('now', '-24 hours')
     GROUP BY event_type`
  ).all();

  const brevoMap = { otp: 0, stock_alert: 0, order_confirmation: 0, total: 0 };
  for (const r of brevoToday.results || []) {
    const c = Number(r.cnt || 0);
    brevoMap.total += c;
    if (r.event_type in brevoMap) brevoMap[r.event_type] += c;
  }

  return jsonResponse({
    gemini: {
      configured: Boolean(env.GEMINI_API_KEY),
      rpd,
      rpd_limit: 500,
      rpm: Number(gemMin?.rpm || 0),
      rpm_limit: 15,
      tpm: Number(gemMin?.tpm || 0),
      tpm_limit: 250000,
      errors_429: err429,
      errors_503: err503,
      features: featureBreakdown,
      reset_in: computeGeminiResetCountdown()
    },
    d1: {
      size_bytes: dbSizeBytes,
      size_kb: Math.round((dbSizeBytes / 1024) * 100) / 100,
      limit_gb: 5,
      total_rows: totalRows,
      reads_today_est: Number(d1Today?.reads || 0),
      reads_limit: 5000000,
      writes_today_est: Number(d1Today?.writes || 0),
      writes_limit: 100000,
      tables: tableStats
    },
    brevo: {
      configured: Boolean(env.BREVO_API_KEY),
      sent_today: brevoMap.total,
      daily_limit: 300,
      breakdown: brevoMap
    },
    firebase_configured: Boolean(env.FIREBASE_PROJECT_ID)
  });
}
