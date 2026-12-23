export async function logUsageEvent(db, {
  service,
  event_type,
  status = "ok",
  tokens_est = 0,
  d1_reads_est = 0,
  d1_writes_est = 0,
  detail = ""
}) {
  if (!db) return;
  try {
    await db.prepare(
      `INSERT INTO usage_events (service, event_type, status, tokens_est, d1_reads_est, d1_writes_est, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      String(service || "app"),
      String(event_type || "general"),
      String(status || "ok"),
      Math.max(0, Math.round(Number(tokens_est) || 0)),
      Math.max(0, Math.round(Number(d1_reads_est) || 0)),
      Math.max(0, Math.round(Number(d1_writes_est) || 0)),
      String(detail || "").slice(0, 240)
    ).run();
  } catch (err) {
    console.warn("logUsageEvent skipped:", err?.message || err);
  }
}
