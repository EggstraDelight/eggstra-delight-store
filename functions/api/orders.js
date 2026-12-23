import {
  jsonResponse, errorResponse, safeJsonParse, normalizeMobile, normalizeEmail,
  generateOrderId, effectivePrice, getSettingsMap, sendBrevoEmail
} from "./_utils.js";
import { requireAdmin } from "./_auth_helper.js";
import { logUsageEvent } from "./_usage_logger.js";

function formatOrder(row) {
  return {
    id: Number(row.id),
    order_id: row.order_id,
    customer_name: row.customer_name,
    customer_mobile: row.customer_mobile,
    customer_email: row.customer_email || "",
    address: row.address,
    city: row.city || "",
    pincode: row.pincode,
    delivery_slot: row.delivery_slot,
    payment_method: row.payment_method,
    notes: row.notes || "",
    items: safeJsonParse(row.items, []),
    subtotal: Number(row.subtotal || 0),
    delivery_fee: Number(row.delivery_fee || 0),
    tax_amount: Number(row.tax_amount || 0),
    total: Number(row.total || 0),
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

async function restoreOrderStock(db, order, reason, actorEmail) {
  const items = safeJsonParse(order.items, []);
  for (const item of items) {
    const pid = Number(item.product_id || 0);
    const qty = Math.max(0, Math.round(Number(item.qty || 0)));
    if (!pid || !qty) continue;
    const prod = await db.prepare("SELECT id, sku, title, stock FROM products WHERE id = ? LIMIT 1").bind(pid).first();
    if (!prod) continue;
    const prevStock = Number(prod.stock || 0);
    const newStock = prevStock + qty;
    await db.prepare("UPDATE products SET stock = ?, updated_at = datetime('now') WHERE id = ?").bind(newStock, pid).run();
    await db.prepare(
      `INSERT INTO stock_logs (product_id, sku, product_title, change_qty, prev_stock, new_stock, reason, note, actor_email)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(pid, prod.sku, prod.title, qty, prevStock, newStock, reason, order.order_id, actorEmail).run();
  }
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const trackQuery = url.searchParams.get("track");
  const mobileParam = url.searchParams.get("mobile");
  const tokenParam = url.searchParams.get("token");

  if (mobileParam && tokenParam) {
    const mobile = normalizeMobile(mobileParam);
    const sess = await env.DB.prepare(
      "SELECT customer_id, mobile, expires_at FROM customer_sessions WHERE token = ? AND mobile = ? LIMIT 1"
    ).bind(tokenParam, mobile).first();
    if (!sess || new Date(sess.expires_at).getTime() <= Date.now()) {
      return errorResponse("Session expired. Please sign in again.", 401);
    }
    const { results } = await env.DB.prepare(
      "SELECT * FROM orders WHERE customer_mobile = ? ORDER BY created_at DESC LIMIT 100"
    ).bind(mobile).all();
    return jsonResponse({ orders: (results || []).map(formatOrder) });
  }

  if (trackQuery) {
    const clean = String(trackQuery).trim();
    const cleanUpper = clean.toUpperCase();
    const mob = normalizeMobile(clean);
    let results;
    if (cleanUpper.startsWith("ED-")) {
      const r = await env.DB.prepare("SELECT * FROM orders WHERE upper(order_id) = ? LIMIT 5").bind(cleanUpper).all();
      results = r.results || [];
    } else if (mob.length === 10) {
      const r = await env.DB.prepare("SELECT * FROM orders WHERE customer_mobile = ? ORDER BY created_at DESC LIMIT 20").bind(mob).all();
      results = r.results || [];
    } else {
      return errorResponse("Enter a valid Order ID (ED-...) or 10-digit mobile number.");
    }
    const masked = results.map((r) => {
      const o = formatOrder(r);
      return {
        order_id: o.order_id,
        customer_name: o.customer_name,
        delivery_slot: o.delivery_slot,
        pincode: o.pincode,
        total: o.total,
        status: o.status,
        items: o.items,
        created_at: o.created_at,
        updated_at: o.updated_at
      };
    });
    return jsonResponse({ orders: masked });
  }

  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const { results } = await env.DB.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 500").all();
  await logUsageEvent(env.DB, { service: "d1", event_type: "orders_list", d1_reads_est: results?.length || 0 });
  return jsonResponse({ orders: (results || []).map(formatOrder) });
}

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON payload.");

  const customerName = String(body.customer_name || "").trim();
  const customerMobile = normalizeMobile(body.customer_mobile);
  const customerEmail = normalizeEmail(body.customer_email || "");
  const address = String(body.address || "").trim();
  const city = String(body.city || "").trim();
  const pincode = String(body.pincode || "").trim().replace(/\D/g, "");
  const rawItems = Array.isArray(body.items) ? body.items : [];

  if (!customerName) return errorResponse("Full name is required.");
  if (customerMobile.length !== 10) return errorResponse("Valid 10-digit mobile number is required.");
  if (!address) return errorResponse("Delivery address is required.");
  if (pincode.length !== 6) return errorResponse("Valid 6-digit PIN code is required.");
  if (!rawItems.length) return errorResponse("Your basket is empty.");

  const settings = await getSettingsMap(env.DB);
  const freeThresh = Number(settings.free_delivery_threshold ?? 300);
  const defaultFee = Number(settings.delivery_fee ?? 30);
  const zones = safeJsonParse(settings.delivery_zones, {});
  const gstRate = Math.max(0, Number(settings.gst_rate ?? 0));

  const verifiedItems = [];
  let subtotal = 0;

  for (const item of rawItems) {
    const pid = Number(item.product_id || item.id || 0);
    const qty = Math.max(0, Math.round(Number(item.qty || 0)));
    if (!pid || !qty) continue;
    const prod = await env.DB.prepare("SELECT * FROM products WHERE id = ? AND is_active = 1 LIMIT 1").bind(pid).first();
    if (!prod) return errorResponse("One of the selected products is no longer available.");
    if (Number(prod.stock || 0) < qty) {
      return errorResponse(`Only ${prod.stock} pack(s) of "${prod.title}" are currently in stock.`, 409);
    }
    const unitPrice = effectivePrice(prod);
    const lineTotal = unitPrice * qty;
    subtotal += lineTotal;
    verifiedItems.push({
      product_id: Number(prod.id),
      sku: prod.sku,
      title: prod.title,
      pack_size: prod.pack_size || "",
      hsn_code: prod.hsn_code || "0407",
      unit_price: unitPrice,
      qty,
      line_total: lineTotal
    });
  }

  if (!verifiedItems.length) return errorResponse("No valid products in order.");

  const zone = zones[pincode];
  const zoneBaseFee = zone && typeof zone.fee === "number" ? zone.fee : defaultFee;
  const deliveryFee = subtotal >= freeThresh ? 0 : zoneBaseFee;
  const taxAmount = gstRate > 0 ? Math.round((subtotal - subtotal / (1 + gstRate / 100)) * 100) / 100 : 0;
  const total = subtotal + deliveryFee;
  const orderId = generateOrderId();

  for (const item of verifiedItems) {
    const prod = await env.DB.prepare("SELECT stock FROM products WHERE id = ?").bind(item.product_id).first();
    const prevStock = Number(prod?.stock || 0);
    const newStock = Math.max(0, prevStock - item.qty);
    await env.DB.prepare("UPDATE products SET stock = ?, updated_at = datetime('now') WHERE id = ?").bind(newStock, item.product_id).run();
    await env.DB.prepare(
      `INSERT INTO stock_logs (product_id, sku, product_title, change_qty, prev_stock, new_stock, reason, note, actor_email)
       VALUES (?, ?, ?, ?, ?, ?, 'Customer Order', ?, ?)`
    ).bind(item.product_id, item.sku, item.title, -item.qty, prevStock, newStock, orderId, customerMobile).run();
  }

  await env.DB.prepare(
    `INSERT INTO orders
     (order_id, customer_name, customer_mobile, customer_email, address, city, pincode, delivery_slot, payment_method, notes, items, subtotal, delivery_fee, tax_amount, total, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Processing')`
  ).bind(
    orderId,
    customerName,
    customerMobile,
    customerEmail,
    address,
    city,
    pincode,
    String(body.delivery_slot || "Morning (6:30 AM - 9:30 AM)").trim(),
    String(body.payment_method || "UPI on Delivery").trim(),
    String(body.notes || "").trim(),
    JSON.stringify(verifiedItems),
    subtotal,
    deliveryFee,
    taxAmount,
    total
  ).run();

  await logUsageEvent(env.DB, {
    service: "d1",
    event_type: "order_create",
    d1_writes_est: 1 + verifiedItems.length * 2,
    detail: orderId
  });

  if (customerEmail && env.BREVO_API_KEY) {
    const mailRes = await sendBrevoEmail(env, {
      to: customerEmail,
      subject: `Order Confirmed: ${orderId} — Eggstra Delight`,
      html: `<div style="font-family:Arial,sans-serif;padding:20px;background:#FAF6EE;border-radius:12px;border:1px solid #E5DEC9;">
        <h2 style="color:#1F4030;margin-top:0;">Thank you for ordering from Eggstra Delight!</h2>
        <p>Order ID: <strong>${orderId}</strong></p>
        <p>Delivery Slot: ${body.delivery_slot || "Morning (6:30 AM - 9:30 AM)"} • Total: <strong>₹${total}</strong></p>
        <p>FSSAI Reg. No: ${settings.fssai_number || "22425062000247"}</p>
      </div>`,
      text: `Order ${orderId} confirmed. Total Rs.${total}.`
    });
    await logUsageEvent(env.DB, {
      service: "brevo",
      event_type: "order_confirmation",
      status: mailRes.sent ? "ok" : "err",
      detail: orderId
    });
  }

  const saved = await env.DB.prepare("SELECT * FROM orders WHERE order_id = ?").bind(orderId).first();
  return jsonResponse({ order: formatOrder(saved) }, 201);
}

export async function onRequestPut({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body) return errorResponse("Invalid JSON body.");

  const orderId = String(body.order_id || "").trim();
  const action = String(body.action || "").trim();

  if (!orderId) return errorResponse("order_id is required.");

  const existing = await env.DB.prepare("SELECT * FROM orders WHERE order_id = ? LIMIT 1").bind(orderId).first();
  if (!existing) return errorResponse("Order not found.", 404);

  if (action === "customer_cancel") {
    const mobile = normalizeMobile(body.customer_mobile);
    const token = String(body.token || "").trim();
    if (!mobile || !token) return errorResponse("Sign in required to cancel order.", 401);

    const sess = await env.DB.prepare(
      "SELECT expires_at FROM customer_sessions WHERE token = ? AND mobile = ? LIMIT 1"
    ).bind(token, mobile).first();
    if (!sess || new Date(sess.expires_at).getTime() <= Date.now()) {
      return errorResponse("Session expired. Please sign in again.", 401);
    }
    if (existing.customer_mobile !== mobile) {
      return errorResponse("You can only cancel your own orders.", 403);
    }
    if (existing.status !== "Processing") {
      return errorResponse("Orders can only be cancelled while status is Processing.", 409);
    }

    await env.DB.prepare(
      "UPDATE orders SET status = 'Cancelled', updated_at = datetime('now') WHERE order_id = ?"
    ).bind(orderId).run();
    await restoreOrderStock(env.DB, existing, "Customer Cancelled Order", mobile);
    await logUsageEvent(env.DB, { service: "d1", event_type: "order_cancel_customer", d1_writes_est: 3, detail: orderId });
    const updated = await env.DB.prepare("SELECT * FROM orders WHERE order_id = ?").bind(orderId).first();
    return jsonResponse({ order: formatOrder(updated) });
  }

  const auth = await requireAdmin(request, env, "any");
  if (!auth.ok) return auth.response;

  const newStatus = String(body.status || "").trim();
  const allowed = ["Processing", "Confirmed", "Packed Fresh", "Out for Delivery", "Delivered", "Cancelled"];
  if (!allowed.includes(newStatus)) {
    return errorResponse("Invalid order status.");
  }

  const prevStatus = existing.status;
  if (prevStatus !== newStatus) {
    await env.DB.prepare(
      "UPDATE orders SET status = ?, updated_at = datetime('now') WHERE order_id = ?"
    ).bind(newStatus, orderId).run();

    if (newStatus === "Cancelled" && prevStatus !== "Cancelled") {
      await restoreOrderStock(env.DB, existing, "Admin Cancelled Order", auth.admin.email);
    }
  }

  await logUsageEvent(env.DB, { service: "d1", event_type: "order_status_update", d1_writes_est: 2, detail: `${orderId} -> ${newStatus}` });
  const updated = await env.DB.prepare("SELECT * FROM orders WHERE order_id = ?").bind(orderId).first();
  return jsonResponse({ order: formatOrder(updated) });
}
