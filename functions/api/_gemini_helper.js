import { logUsageEvent } from "./_usage_logger.js";

function cleanModelName(name) {
  return String(name || "").trim().replace(/^models\//i, "");
}

function buildModelChain(env) {
  const custom = cleanModelName(env.GEMINI_VISION_MODEL || "");
  const defaults = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"];
  const chain = [];
  if (custom) chain.push(custom);
  for (const m of defaults) {
    if (!chain.includes(m)) chain.push(m);
  }
  return chain;
}

export async function callGeminiWithFallback(env, db, {
  contents,
  systemInstruction = null,
  generationConfig = {},
  eventType = "ask_ai"
}) {
  const apiKey = (env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: "GEMINI_API_KEY is not configured in Cloudflare Pages environment variables."
    };
  }

  const models = buildModelChain(env);
  const body = { contents, generationConfig };
  if (systemInstruction) {
    body.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  const approxTokens = Math.max(120, Math.round(JSON.stringify(body).length / 4));
  let lastError = "AI service temporarily busy.";
  let lastStatus = 503;

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });

        if (resp.ok) {
          const data = await resp.json();
          const text = data?.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || "")
            .join("")
            .trim() || "";
          const totalTokens = Number(data?.usageMetadata?.totalTokenCount || approxTokens);
          await logUsageEvent(db, {
            service: "gemini",
            event_type: eventType,
            status: "ok",
            tokens_est: totalTokens,
            detail: model
          });
          return { ok: true, model, text, tokens: totalTokens };
        }

        lastStatus = resp.status;
        const errJson = await resp.json().catch(() => ({}));
        lastError = errJson?.error?.message || `Gemini HTTP ${resp.status}`;

        if (resp.status === 429 || resp.status === 503) {
          await logUsageEvent(db, {
            service: "gemini",
            event_type: eventType,
            status: String(resp.status),
            tokens_est: 0,
            detail: `${model} attempt ${attempt}: ${lastError}`
          });
          if (attempt === 1) {
            await new Promise((r) => setTimeout(r, 600));
            continue;
          }
          break;
        } else {
          await logUsageEvent(db, {
            service: "gemini",
            event_type: eventType,
            status: String(resp.status),
            tokens_est: 0,
            detail: `${model}: ${lastError}`
          });
          break;
        }
      } catch (err) {
        lastError = err?.message || "Network error contacting Gemini API";
        lastStatus = 503;
      }
    }
  }

  return { ok: false, status: lastStatus, error: lastError };
}
