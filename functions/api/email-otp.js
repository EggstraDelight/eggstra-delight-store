import { jsonResponse, errorResponse, normalizeEmail, generateOtp, sendBrevoEmail } from "./_utils.js";
import { logUsageEvent } from "./_usage_logger.js";

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON payload.");

  const action = String(body.action || "send").toLowerCase();
  const email = normalizeEmail(body.email);
  const purpose = String(body.purpose || "signup").toLowerCase();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return errorResponse("Please enter a valid email address.");
  }
  if (!["signup", "reset"].includes(purpose)) {
    return errorResponse("Invalid OTP purpose.");
  }

  if (action === "send") {
    const recent = await env.DB.prepare(
      "SELECT id, created_at FROM email_otps WHERE email = ? AND purpose = ? AND created_at > datetime('now', '-60 seconds') LIMIT 1"
    ).bind(email, purpose).first();
    if (recent) {
      return errorResponse("Please wait 60 seconds before requesting another OTP.", 429);
    }

    if (purpose === "reset") {
      const cust = await env.DB.prepare("SELECT id FROM customers WHERE lower(email) = ? LIMIT 1").bind(email).first();
      if (!cust) return errorResponse("No customer account found with that email.", 404);
    }

    const code = generateOtp();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    await env.DB.prepare(
      "INSERT INTO email_otps (email, purpose, otp_code, expires_at) VALUES (?, ?, ?, ?)"
    ).bind(email, purpose, code, expiresAt).run();

    const label = purpose === "reset" ? "Password Reset" : "Account Verification";
    const mailRes = await sendBrevoEmail(env, {
      to: email,
      subject: `${code} is your Eggstra Delight ${label} OTP`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;border:1px solid #E5DEC9;border-radius:12px;padding:22px;background:#FAF6EE;">
          <h2 style="color:#1F4030;margin-top:0;">Eggstra Delight — ${label}</h2>
          <p style="color:#1E2421;">Use the 6-digit verification code below. It expires in 10 minutes.</p>
          <div style="font-size:32px;font-weight:800;letter-spacing:6px;color:#D97706;background:#FFFFFF;border:1px dashed #D97706;border-radius:10px;padding:14px;text-align:center;margin:16px 0;">
            ${code}
          </div>
          <p style="font-size:12px;color:#5A645F;">If you didn't request this code, you can safely ignore this email.</p>
        </div>
      `,
      text: `Your Eggstra Delight OTP is ${code}. It expires in 10 minutes.`
    });

    await logUsageEvent(env.DB, {
      service: "brevo",
      event_type: "otp",
      status: mailRes.sent ? "ok" : (mailRes.skipped ? "skipped" : "err"),
      detail: `${purpose}:${email}`
    });

    if (!mailRes.sent) {
      return errorResponse(
        mailRes.skipped
          ? "Email OTP requires BREVO_API_KEY in Cloudflare Pages environment variables."
          : `Failed to send OTP email: ${mailRes.reason || "Brevo error"}`,
        503
      );
    }

    return jsonResponse({ ok: true, message: `OTP sent to ${email}. Valid for 10 minutes.` });
  }

  if (action === "verify") {
    const code = String(body.otp_code || "").trim();
    if (!/^\d{6}$/.test(code)) return errorResponse("Enter the 6-digit OTP code.");

    const row = await env.DB.prepare(
      "SELECT * FROM email_otps WHERE email = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1"
    ).bind(email, purpose).first();

    if (!row) return errorResponse("No OTP requested for this email.", 404);
    if (new Date(row.expires_at).getTime() <= Date.now()) return errorResponse("OTP expired. Request a new code.", 410);
    if (Number(row.attempts) >= 5) return errorResponse("Too many invalid attempts. Request a new OTP.", 429);

    if (row.otp_code !== code) {
      await env.DB.prepare("UPDATE email_otps SET attempts = attempts + 1 WHERE id = ?").bind(row.id).run();
      return errorResponse("Incorrect OTP code.", 400);
    }

    await env.DB.prepare("UPDATE email_otps SET verified = 1 WHERE id = ?").bind(row.id).run();
    return jsonResponse({ ok: true, verified: true, message: "Email verified successfully." });
  }

  return errorResponse("Unsupported action.");
}
