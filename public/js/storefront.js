const state = {
  products: [],
  settings: {
    store_name: "Eggstra Delight",
    store_email: "eggstradelight@gmail.com",
    store_whatsapp: "919999999999",
    store_address: "11/A, Gandhi Street, Aluthupalayam, Modakurichi, Erode, Tamil Nadu - 638104",
    fssai_number: "22425062000247",
    gst_number: "",
    gst_rate: 0,
    free_delivery_threshold: 300,
    delivery_fee: 30,
    collect_reviews: false,
    show_reviews: false,
    delivery_zones: {}
  },
  cart: loadJson("ed_cart_v2", {}),
  customer: loadJson("ed_customer_v2", null),
  token: localStorage.getItem("ed_token_v2") || "",
  activeCat: "all",
  search: "",
  qrScanner: null
};

const ORDER_STEPS = ["Processing", "Confirmed", "Packed Fresh", "Out for Delivery", "Delivered"];

function loadJson(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
function saveJson(key, val) { localStorage.setItem(key, JSON.stringify(val)); }
function fmtINR(n) { return `₹${Number(n || 0).toLocaleString("en-IN")}`; }
function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function toast(msg) {
  const wrap = document.getElementById("toastWrap");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}
function openModal(id) { document.getElementById(id)?.classList.add("open"); }
function closeModal(id) {
  document.getElementById(id)?.classList.remove("open");
  if (id === "qrScannerModal") stopQrCamera();
}
function extractSku(text) {
  const m = String(text || "").match(/ED-[A-Z]{2,5}-\d{3,6}/i);
  return m ? m[0].toUpperCase() : String(text || "").trim().toUpperCase();
}
function productSvgFallback(eggCount) {
  const n = Math.min(eggCount <= 6 ? 3 : eggCount <= 12 ? 4 : 5, 5);
  const pos = [
    [52, 52, -10, "#EED3B3"], [90, 48, -3, "#F7E5CE"], [128, 52, 8, "#E5C39B"],
    [71, 62, -5, "#F4DEC2"], [109, 62, 5, "#EBCAA2"]
  ].slice(0, n);
  return `<svg width="160" height="96" viewBox="0 0 180 104" fill="none" xmlns="http://www.w3.org/2000/svg" style="position:relative;z-index:0;">
    <ellipse cx="90" cy="86" rx="66" ry="11" fill="#1F4030" fill-opacity="0.12"/>
    ${pos.map(([cx, cy, r, f]) => `<ellipse cx="${cx}" cy="${cy}" rx="20" ry="26" transform="rotate(${r} ${cx} ${cy})" fill="${f}" stroke="#C9A276" stroke-width="2"/>`).join("")}
  </svg>`;
}

// ---------- API Helper ----------
async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ---------- Theme Toggle (v22) ----------
function applyThemeIcon() {
  const isDark = document.documentElement.classList.contains("dark-theme");
  document.getElementById("themeToggleBtn").textContent = isDark ? "☀️" : "🌙";
}
document.getElementById("themeToggleBtn").addEventListener("click", () => {
  const isDark = document.documentElement.classList.toggle("dark-theme");
  localStorage.setItem("ed_theme", isDark ? "dark" : "light");
  applyThemeIcon();
});

// ---------- Account UI Sync (v21 hide duplicate login buttons) ----------
function syncAuthUi() {
  const loggedIn = Boolean(state.customer && state.token);
  const acctBtn = document.getElementById("headerAccountBtn");
  const logoutBtn = document.getElementById("headerLogoutBtn");
  const introBtn = document.getElementById("introCustomerLoginBtn");
  const cardBtn = document.getElementById("cardCustomerLoginBtn");

  if (loggedIn) {
    acctBtn.textContent = `Hi, ${state.customer.name.split(" ")[0]}`;
    logoutBtn.classList.remove("hidden");
    introBtn.classList.add("hidden");
    cardBtn.textContent = "View My Orders & Freshness ›";
  } else {
    acctBtn.textContent = "Sign In";
    logoutBtn.classList.add("hidden");
    introBtn.classList.remove("hidden");
    cardBtn.textContent = "Sign In with Mobile ID ›";
  }
}

// ---------- Load Settings & Products ----------
async function loadStoreData() {
  try {
    const [sRes, pRes] = await Promise.all([api("/api/settings"), api("/api/products")]);
    state.settings = { ...state.settings, ...(sRes.settings || {}) };
    state.products = pRes.products || [];
    document.getElementById("stripFssai").textContent = state.settings.fssai_number;
    document.getElementById("stripFreeThresh").textContent = fmtINR(state.settings.free_delivery_threshold);
    document.getElementById("footerAddress").textContent = state.settings.store_address;
  } catch (err) {
    console.error("Load failed:", err);
    document.getElementById("productGrid").innerHTML = `<div class="mini-tile">Could not load D1 products yet. Confirm your Cloudflare D1 binding is configured.</div>`;
    return;
  }
  renderProducts();
  renderCart();
  handleUrlDeepLinks();
}

// ---------- Products Render ----------
function renderProducts() {
  const grid = document.getElementById("productGrid");
  const q = state.search.trim().toLowerCase();
  const list = state.products.filter((p) => {
    const matchCat =
      state.activeCat === "all" ||
      p.category === state.activeCat ||
      (state.activeCat === "Specialty" && (p.category === "Specialty" || p.category === "Subscriptions"));
    const matchQ = !q || `${p.title} ${p.sku} ${p.pack_size} ${p.category} ${p.description}`.toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  if (!list.length) {
    grid.innerHTML = `<div class="mini-tile" style="grid-column:1/-1;text-align:center;">No egg packs match your search.</div>`;
    return;
  }

  grid.innerHTML = list.map((p) => {
    const qty = state.cart[p.id] || 0;
    const stockCls = p.stock <= 0 ? "stock-out" : (p.stock <= p.low_stock_threshold ? "stock-low" : "stock-ok");
    const stockTxt = p.stock <= 0 ? "Out of Stock" : (p.stock <= p.low_stock_threshold ? `Only ${p.stock} left` : `In Stock (${p.stock})`);
    const mediaHtml = p.image ? `<img src="${esc(p.image)}" alt="${esc(p.title)}" />` : productSvgFallback(p.egg_count);
    const showRating = state.settings.show_reviews && p.rating_count > 0;

    const actionHtml = p.stock <= 0
      ? `<button type="button" class="btn btn-outline btn-block" data-open-prod="${p.id}">Notify When Back in Stock</button>`
      : qty > 0
      ? `<div class="qty-stepper">
           <button type="button" data-cart-dec="${p.id}">−</button>
           <span>${qty} in basket</span>
           <button type="button" data-cart-inc="${p.id}">+</button>
         </div>`
      : `<button type="button" class="btn btn-primary btn-block" data-cart-add="${p.id}">Add to Basket</button>`;

    return `
      <article class="product-card">
        <div class="product-media" data-open-prod="${p.id}">
          <div class="media-badge-tl">
            ${p.discount_pct > 0 ? `<span class="badge badge-danger">${p.discount_pct}% OFF</span>` : ""}
            ${p.badge ? `<span class="badge badge-amber">${esc(p.badge)}</span>` : ""}
          </div>
          <div class="media-actions-tr">
            <button type="button" class="card-mini-icon" title="Share Pack" data-share-sku="${esc(p.sku)}">↗</button>
          </div>
          ${mediaHtml}
        </div>
        <div class="product-body">
          <div class="prod-meta-row">
            <span>${esc(p.pack_size)} • ${esc(p.sku)}</span>
            ${showRating ? `<span style="color:var(--accent);font-weight:700;">★ ${p.rating_avg.toFixed(1)} (${p.rating_count})</span>` : ""}
          </div>
          <h3 class="prod-title" data-open-prod="${p.id}">${esc(p.title)}</h3>
          <p class="prod-desc">${esc(p.description)}</p>
          <div class="prod-price-row">
            <div>
              <span class="price-now">${fmtINR(p.effective_price)}</span>
              ${p.offer_price ? `<span class="price-old">${fmtINR(p.price)}</span>` : ""}
            </div>
            <span class="stock-tag ${stockCls}">${stockTxt}</span>
          </div>
          ${actionHtml}
        </div>
      </article>
    `;
  }).join("");
}

// ---------- Share Helper (v18 clean URL fix) ----------
async function shareProductBySku(sku) {
  const prod = state.products.find((p) => p.sku.toUpperCase() === String(sku).toUpperCase());
  const url = `${window.location.origin}/?sku=${encodeURIComponent(sku)}`;
  const title = prod ? `${prod.title} — Eggstra Delight` : "Eggstra Delight";
  if (navigator.share) {
    try { await navigator.share({ title, url }); return; } catch {}
  }
  try { await navigator.clipboard.writeText(url); toast("Clean product link copied!"); } catch { prompt("Copy link:", url); }
}

// ---------- Product Detail Modal (QR, Share, WhatsApp, Alerts, Reviews) ----------
async function openProductModal(productIdOrSku) {
  const p = typeof productIdOrSku === "number"
    ? state.products.find((x) => x.id === productIdOrSku)
    : state.products.find((x) => x.sku.toUpperCase() === extractSku(productIdOrSku));
  if (!p) return toast("Pack not found.");

  document.getElementById("pmTitle").textContent = p.title;
  const waNum = (state.settings.store_whatsapp || "919999999999").replace(/\D/g, "");
  const prodUrl = `${window.location.origin}/?sku=${encodeURIComponent(p.sku)}`;
  const waText = encodeURIComponent(`Hi Eggstra Delight! I'd like to enquire about ${p.title} (${p.pack_size}, SKU: ${p.sku}) — ${prodUrl}`);
  const specRows = Object.entries(p.specs || {}).map(([k, v]) => `<tr><th style="width:38%;">${esc(k)}</th><td>${esc(v)}</td></tr>`).join("");

  const body = document.getElementById("pmBody");
  body.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px;align-items:start;">
      <div style="background:var(--bg-muted);border-radius:14px;padding:18px;text-align:center;">
        ${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.title)}" style="max-width:100%;max-height:220px;border-radius:10px;object-fit:contain;" />` : productSvgFallback(p.egg_count)}
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px;">
          <button type="button" class="btn btn-outline btn-sm" id="pmShareBtn">↗ Share Link</button>
          <a class="btn btn-amber btn-sm" target="_blank" rel="noopener" href="https://wa.me/${waNum}?text=${waText}">WhatsApp</a>
          <button type="button" class="btn btn-ghost btn-sm" id="pmToggleQrBtn">Show QR</button>
        </div>
        <div id="pmQrWrap" class="hidden" style="margin-top:14px;padding:12px;background:#FFF;border-radius:10px;display:inline-flex;flex-direction:column;align-items:center;gap:8px;">
          <div id="pmQrCanvas"></div>
          <a id="pmQrDownload" class="btn btn-outline btn-xs" download="${esc(p.sku)}-QR.png">Download QR Image</a>
        </div>
      </div>

      <div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          <span class="badge badge-brand">${esc(p.category)}</span>
          <span class="badge">${esc(p.sku)}</span>
          ${p.discount_pct > 0 ? `<span class="badge badge-danger">${p.discount_pct}% OFF</span>` : ""}
        </div>
        <p style="margin:0 0 10px;color:var(--text-muted);font-size:0.9rem;">${esc(p.description)}</p>
        <div style="margin-bottom:12px;">
          <span style="font-size:1.7rem;font-weight:800;">${fmtINR(p.effective_price)}</span>
          ${p.offer_price ? `<span class="price-old" style="font-size:1rem;">${fmtINR(p.price)}</span>` : ""}
          <div style="font-size:0.78rem;color:var(--text-muted);">HSN ${esc(p.hsn_code)} • ${state.settings.gst_rate > 0 ? `Inclusive of ${state.settings.gst_rate}% GST` : "Natural Shell Eggs (GST Exempt)"}</div>
        </div>
        ${(p.highlights || []).length ? `<ul style="margin:0 0 12px;padding-left:18px;font-size:0.86rem;">${p.highlights.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}

        ${p.stock > 0
          ? `<button type="button" class="btn btn-primary btn-block" id="pmAddCartBtn">Add to Basket — ${fmtINR(p.effective_price)}</button>`
          : `<form id="stockAlertForm" style="background:var(--bg-muted);padding:12px;border-radius:10px;">
               <strong style="font-size:0.84rem;">Out of Stock — Get Restock Alert</strong>
               <div class="pin-inline-form" style="margin-top:8px;">
                 <input type="email" id="alertEmail" placeholder="Enter your email" required value="${esc(state.customer?.email || "")}" />
                 <button type="submit" class="btn btn-amber btn-sm">Notify Me</button>
               </div>
               <div id="alertResult" class="pin-result"></div>
             </form>`}

        ${specRows ? `<table class="data-table" style="min-width:0;margin-top:14px;"><tbody>${specRows}</tbody></table>` : ""}
      </div>
    </div>
    <div id="pmReviewsSection" style="margin-top:18px;border-top:1px solid var(--border);padding-top:14px;"></div>
  `;

  document.getElementById("pmShareBtn").addEventListener("click", () => shareProductBySku(p.sku));
  document.getElementById("pmAddCartBtn")?.addEventListener("click", () => { addToCart(p.id, 1); closeModal("productModal"); openCart(); });

  document.getElementById("pmToggleQrBtn").addEventListener("click", () => {
    const wrap = document.getElementById("pmQrWrap");
    wrap.classList.toggle("hidden");
    const box = document.getElementById("pmQrCanvas");
    if (!box.hasChildNodes() && window.QRCode) {
      new QRCode(box, { text: prodUrl, width: 140, height: 140 });
      setTimeout(() => {
        const img = box.querySelector("img") || box.querySelector("canvas");
        const dl = document.getElementById("pmQrDownload");
        if (img && dl) dl.href = img.tagName === "CANVAS" ? img.toDataURL("image/png") : img.src;
      }, 150);
    }
  });

  document.getElementById("stockAlertForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const resEl = document.getElementById("alertResult");
    try {
      const r = await api("/api/stock-alerts", {
        method: "POST",
        body: JSON.stringify({ product_id: p.id, email: document.getElementById("alertEmail").value.trim(), mobile: state.customer?.mobile || "" })
      });
      resEl.style.color = "var(--success)";
      resEl.textContent = r.message;
    } catch (err) {
      resEl.style.color = "var(--danger)";
      resEl.textContent = err.message;
    }
  });

  openModal("productModal");

  try {
    const rData = await api(`/api/reviews?product_id=${p.id}`);
    const sec = document.getElementById("pmReviewsSection");
    if (!rData.show_reviews && !rData.collect_reviews) { sec.innerHTML = ""; return; }
    sec.innerHTML = `
      <h4 style="margin:0 0 8px;">Customer Reviews</h4>
      ${rData.show_reviews ? (rData.reviews.length ? rData.reviews.map((r) => `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:0.84rem;"><strong>${esc(r.customer_name)}</strong> <span style="color:var(--accent);">${"★".repeat(r.rating)}</span><p style="margin:3px 0 0;color:var(--text-muted);">${esc(r.comment)}</p></div>`).join("") : `<p class="tile-muted">No reviews yet.</p>`) : ""}
      ${rData.collect_reviews ? `<form id="reviewSubmitForm" class="form-grid" style="margin-top:10px;">
        <div class="field"><input type="text" id="rvName" placeholder="Your name" required value="${esc(state.customer?.name || "")}" /></div>
        <div class="field"><select id="rvRating"><option value="5">5 Stars</option><option value="4">4 Stars</option><option value="3">3 Stars</option><option value="2">2 Stars</option><option value="1">1 Star</option></select></div>
        <div class="field full"><input type="text" id="rvComment" placeholder="Share how fresh the eggs were..." /></div>
        <div class="field full"><button type="submit" class="btn btn-outline btn-sm">Submit Review</button></div>
      </form>` : ""}
    `;
    document.getElementById("reviewSubmitForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await api("/api/reviews", {
        method: "POST",
        body: JSON.stringify({
          product_id: p.id,
          customer_name: document.getElementById("rvName").value.trim(),
          customer_mobile: state.customer?.mobile || "",
          rating: Number(document.getElementById("rvRating").value),
          comment: document.getElementById("rvComment").value.trim()
        })
      });
      toast("Review submitted!");
      openProductModal(p.id);
    });
  } catch {}
}

// ---------- Cart & Checkout ----------
function getCartTotals() {
  const items = [];
  let subtotal = 0, count = 0;
  for (const [idStr, qty] of Object.entries(state.cart)) {
    const p = state.products.find((x) => x.id === Number(idStr));
    if (!p || qty <= 0 || p.stock <= 0) continue;
    const clamped = Math.min(qty, p.stock);
    subtotal += clamped * p.effective_price;
    count += clamped;
    items.push({ product_id: p.id, sku: p.sku, title: p.title, pack_size: p.pack_size, unit_price: p.effective_price, qty: clamped, line_total: clamped * p.effective_price });
  }
  const freeThresh = Number(state.settings.free_delivery_threshold ?? 300);
  const fee = subtotal === 0 ? 0 : (subtotal >= freeThresh ? 0 : Number(state.settings.delivery_fee ?? 30));
  return { items, subtotal, fee, total: subtotal + fee, count, freeThresh };
}

function addToCart(pid, delta) {
  const p = state.products.find((x) => x.id === Number(pid));
  if (!p) return;
  const next = Math.max(0, Math.min(p.stock, (state.cart[pid] || 0) + delta));
  if (next === 0) delete state.cart[pid];
  else state.cart[pid] = next;
  saveJson("ed_cart_v2", state.cart);
  renderProducts();
  renderCart();
  if (delta > 0 && (state.cart[pid] || 0) === 1) toast(`Added ${p.title} to basket`);
}

function renderCart() {
  const { items, subtotal, fee, total, count, freeThresh } = getCartTotals();
  document.getElementById("cartCount").textContent = String(count);
  document.getElementById("cartSubtotal").textContent = fmtINR(subtotal);
  document.getElementById("cartDelivery").textContent = subtotal > 0 && fee === 0 ? "FREE" : fmtINR(fee);
  document.getElementById("cartTotal").textContent = fmtINR(total);
  document.getElementById("goCheckoutBtn").disabled = !items.length;

  const banner = document.getElementById("freeShipBanner");
  if (subtotal >= freeThresh) {
    banner.style.background = "var(--success-soft)";
    banner.style.color = "var(--success)";
    banner.textContent = "FREE local delivery unlocked!";
  } else {
    banner.style.background = "var(--accent-soft)";
    banner.style.color = "var(--accent)";
    banner.textContent = `Add ${fmtINR(freeThresh - subtotal)} more for FREE local delivery`;
  }

  document.getElementById("cartItemsBody").innerHTML = items.length
    ? items.map((i) => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 0;border-bottom:1px solid var(--border);">
        <div>
          <strong style="font-size:0.9rem;">${esc(i.title)}</strong>
          <div style="font-size:0.78rem;color:var(--text-muted);">${esc(i.pack_size)} • ${fmtINR(i.unit_price)}</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button type="button" class="btn btn-outline btn-xs" data-cart-dec="${i.product_id}">−</button>
          <strong>${i.qty}</strong>
          <button type="button" class="btn btn-outline btn-xs" data-cart-inc="${i.product_id}">+</button>
        </div>
      </div>`).join("")
    : `<p class="tile-muted" style="text-align:center;margin-top:30px;">Your egg basket is empty.</p>`;
}

function openCart() { document.getElementById("cartBackdrop").classList.add("open"); document.getElementById("cartDrawer").classList.add("open"); }
function closeCart() { document.getElementById("cartBackdrop").classList.remove("open"); document.getElementById("cartDrawer").classList.remove("open"); }

// ---------- Smart PIN Checker ----------
document.getElementById("pinForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const pin = document.getElementById("pinInput").value.trim().replace(/\D/g, "");
  const out = document.getElementById("pinResult");
  if (pin.length !== 6) { out.style.color = "var(--danger)"; out.textContent = "Enter a valid 6-digit PIN code."; return; }
  const zone = (state.settings.delivery_zones || {})[pin];
  if (zone) {
    out.style.color = "var(--success)";
    out.textContent = `✓ ${zone.area} — ${zone.eta} • ${zone.cod ? "COD & UPI" : "Prepaid"} • Free above ${fmtINR(state.settings.free_delivery_threshold)}`;
    document.getElementById("coPin").value = pin;
  } else if (pin.startsWith("638") || pin.startsWith("641")) {
    out.style.color = "var(--accent)";
    out.textContent = `Erode / Coimbatore belt (${pin}) — Next-day slot confirmation • COD available`;
    document.getElementById("coPin").value = pin;
  } else if (Number(pin.slice(0, 3)) >= 600 && Number(pin.slice(0, 3)) <= 643) {
    out.style.color = "var(--info)";
    out.textContent = `Tamil Nadu PIN (${pin}) — Bulk/express routes only. Contact WhatsApp or Wholesale.`;
  } else {
    out.style.color = "var(--text-muted)";
    out.textContent = `Currently serving fresh local delivery in Modakurichi, Erode & Coimbatore.`;
  }
});

// ---------- Printable GST / FSSAI Invoice PDF ----------
export function printInvoiceWindow(order, settings = state.settings) {
  const gstRate = Number(settings.gst_rate || 0);
  const rows = (order.items || []).map((i) => `
    <tr>
      <td>${esc(i.title)} <br><small>${esc(i.pack_size || "")} (${esc(i.sku || "")})</small></td>
      <td>${esc(i.hsn_code || "0407")}</td>
      <td style="text-align:center;">${i.qty}</td>
      <td style="text-align:right;">₹${i.unit_price}</td>
      <td style="text-align:right;">₹${i.line_total}</td>
    </tr>`).join("");
  const verifyUrl = `${window.location.origin}/?batch=${encodeURIComponent(order.order_id)}`;
  const win = window.open("", "_blank", "width=820,height=920");
  win.document.write(`<!DOCTYPE html><html><head><title>Invoice ${esc(order.order_id)}</title>
    <style>
      body{font-family:Arial,sans-serif;padding:28px;color:#1E2421;}
      .head{display:flex;justify-content:space-between;border-bottom:2px solid #1F4030;padding-bottom:14px;margin-bottom:18px;}
      table{width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;}
      th,td{border:1px solid #DDD;padding:8px;text-align:left;}
      th{background:#F3ECE0;}
      .tot{text-align:right;font-size:14px;line-height:1.7;}
      @media print{.no-print{display:none;}}
    </style></head><body>
    <div class="head">
      <div>
        <h1 style="margin:0;color:#1F4030;">Eggstra Delight</h1>
        <div style="font-size:12px;">${esc(settings.store_address)}</div>
        <div style="font-size:12px;"><strong>FSSAI Reg. No:</strong> ${esc(settings.fssai_number)} ${settings.gst_number ? `• <strong>GSTIN:</strong> ${esc(settings.gst_number)}` : ""}</div>
      </div>
      <div style="text-align:right;">
        <h2 style="margin:0;">${gstRate > 0 ? "TAX INVOICE" : "FARM INVOICE"}</h2>
        <div><strong>Order:</strong> ${esc(order.order_id)}</div>
        <div><strong>Date:</strong> ${new Date(order.created_at).toLocaleDateString("en-IN")}</div>
      </div>
    </div>
    <p style="font-size:13px;"><strong>Bill To:</strong> ${esc(order.customer_name)} • ${esc(order.customer_mobile)}<br>${esc(order.address)} ${esc(order.city || "")} — PIN: ${esc(order.pincode)}<br><strong>Slot:</strong> ${esc(order.delivery_slot)} • <strong>Payment:</strong> ${esc(order.payment_method)}</p>
    <table><thead><tr><th>Item</th><th>HSN</th><th style="text-align:center;">Qty</th><th style="text-align:right;">Rate</th><th style="text-align:right;">Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="tot">
      Subtotal: ₹${order.subtotal}<br>
      Delivery: ${order.delivery_fee === 0 ? "FREE" : `₹${order.delivery_fee}`}<br>
      ${gstRate > 0 ? `CGST (${gstRate / 2}%): ₹${(order.tax_amount / 2).toFixed(2)} • SGST (${gstRate / 2}%): ₹${(order.tax_amount / 2).toFixed(2)}<br>` : `GST: Exempt (Natural Shell Eggs HSN 0407)<br>`}
      <strong style="font-size:17px;">Grand Total: ₹${order.total}</strong>
    </div>
    <div style="margin-top:26px;display:flex;align-items:center;gap:14px;border-top:1px dashed #AAA;padding-top:14px;">
      <div id="invQr"></div>
      <div style="font-size:12px;"><strong>Scan to Verify Freshness Batch</strong><br>${esc(verifyUrl)}</div>
    </div>
    <button class="no-print" onclick="window.print()" style="margin-top:20px;padding:10px 18px;background:#1F4030;color:#FFF;border:none;border-radius:8px;cursor:pointer;">Print / Save as PDF</button>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"><\/script>
    <script>window.onload=function(){if(window.QRCode)new QRCode(document.getElementById("invQr"),{text:${JSON.stringify(verifyUrl)},width:88,height:88});};<\/script>
  </body></html>`);
  win.document.close();
}

// ---------- Order Tracking ----------
document.getElementById("trackForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = document.getElementById("trackInput").value.trim();
  const box = document.getElementById("trackResults");
  box.innerHTML = `<p class="tile-muted">Looking up order...</p>`;
  try {
    const res = await api(`/api/orders?track=${encodeURIComponent(q)}`);
    if (!res.orders.length) { box.innerHTML = `<p class="tile-muted">No matching order found.</p>`; return; }
    box.innerHTML = res.orders.map((o) => {
      const idx = ORDER_STEPS.indexOf(o.status);
      return `<div class="mini-tile" style="margin-top:10px;">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <strong>${esc(o.order_id)}</strong>
          <span class="badge ${o.status === "Delivered" ? "badge-success" : o.status === "Cancelled" ? "badge-danger" : "badge-amber"}">${esc(o.status)}</span>
        </div>
        <div style="font-size:0.82rem;color:var(--text-muted);margin:4px 0 8px;">${esc(o.customer_name)} • ${esc(o.delivery_slot)} • <strong>${fmtINR(o.total)}</strong></div>
        ${o.status === "Cancelled" ? "" : `<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:4px;font-size:0.7rem;">
          ${ORDER_STEPS.map((st, i) => `<div style="text-align:center;padding:5px 2px;border-radius:6px;background:${i <= idx ? "#1F4030" : "var(--bg-muted)"};color:${i <= idx ? "#FFF" : "var(--text-muted)"};font-weight:700;">${st}</div>`).join("")}
        </div>`}
      </div>`;
    }).join("");
  } catch (err) { box.innerHTML = `<p style="color:var(--danger);font-size:0.86rem;">${esc(err.message)}</p>`; }
});

// ---------- Checkout Submit ----------
document.getElementById("goCheckoutBtn").addEventListener("click", () => {
  const { items, fee, total } = getCartTotals();
  if (!items.length) return;
  if (state.customer) {
    document.getElementById("coName").value = state.customer.name || "";
    document.getElementById("coMobile").value = state.customer.mobile || "";
    document.getElementById("coEmail").value = state.customer.email || "";
    document.getElementById("coAddress").value = state.customer.address || "";
    document.getElementById("coCity").value = state.customer.city || "";
    if (state.customer.pincode) document.getElementById("coPin").value = state.customer.pincode;
  }
  document.getElementById("coSummaryBox").innerHTML =
    items.map((i) => `${esc(i.title)} × ${i.qty} = <strong>${fmtINR(i.line_total)}</strong>`).join("<br>") +
    `<div style="border-top:1px solid var(--border);margin-top:8px;padding-top:6px;">Delivery: <strong>${fee === 0 ? "FREE" : fmtINR(fee)}</strong> • Grand Total: <strong>${fmtINR(total)}</strong></div>`;
  closeCart();
  openModal("checkoutModal");
});

document.getElementById("checkoutForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { items } = getCartTotals();
  const btn = document.getElementById("coSubmitBtn");
  btn.disabled = true; btn.textContent = "Placing Order...";
  try {
    const res = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        customer_name: document.getElementById("coName").value.trim(),
        customer_mobile: document.getElementById("coMobile").value.trim(),
        customer_email: document.getElementById("coEmail").value.trim(),
        pincode: document.getElementById("coPin").value.trim(),
        address: document.getElementById("coAddress").value.trim(),
        city: document.getElementById("coCity").value.trim(),
        delivery_slot: document.getElementById("coSlot").value,
        payment_method: document.getElementById("coPayment").value,
        notes: document.getElementById("coNotes").value.trim(),
        items
      })
    });
    const order = res.order;
    state.cart = {}; saveJson("ed_cart_v2", {});
    const pRes = await api("/api/products"); state.products = pRes.products || [];
    renderProducts(); renderCart();
    closeModal("checkoutModal");
    const waNum = (state.settings.store_whatsapp || "919999999999").replace(/\D/g, "");
    const waMsg = encodeURIComponent(`Hi Eggstra Delight! Placed Order ${order.order_id} (${fmtINR(order.total)}, ${order.delivery_slot}).`);
    document.getElementById("orderSuccessBody").innerHTML = `
      <p>Order <strong>${esc(order.order_id)}</strong> placed successfully! Total: <strong>${fmtINR(order.total)}</strong>.</p>
      <p class="tile-muted">Delivery Slot: ${esc(order.delivery_slot)} • PIN ${esc(order.pincode)}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">
        <button type="button" class="btn btn-primary btn-sm" id="succInvBtn">Download Invoice PDF</button>
        <a class="btn btn-amber btn-sm" target="_blank" rel="noopener" href="https://wa.me/${waNum}?text=${waMsg}">Confirm on WhatsApp</a>
      </div>
    `;
    document.getElementById("succInvBtn").addEventListener("click", () => printInvoiceWindow(order));
    openModal("orderSuccessModal");
  } catch (err) { toast(err.message); }
  finally { btn.disabled = false; btn.textContent = "Place Order"; }
});

// ---------- Ask AI Assistant ----------
document.getElementById("askAiFab").addEventListener("click", () => document.getElementById("askAiDrawer").classList.toggle("hidden"));
document.getElementById("closeAiBtn").addEventListener("click", () => document.getElementById("askAiDrawer").classList.add("hidden"));
document.querySelectorAll("[data-ai-q]").forEach((chip) => {
  chip.addEventListener("click", () => { document.getElementById("aiInput").value = chip.dataset.aiQ; document.getElementById("aiForm").requestSubmit(); });
});
document.getElementById("aiForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("aiInput");
  const q = input.value.trim();
  if (!q) return;
  input.value = "";
  const msgs = document.getElementById("aiMessages");
  msgs.innerHTML += `<div class="ai-msg user">${esc(q)}</div>`;
  const thinking = document.createElement("div");
  thinking.className = "ai-msg bot";
  thinking.textContent = "Checking live farm stock...";
  msgs.appendChild(thinking);
  msgs.scrollTop = msgs.scrollHeight;
  try {
    const res = await api("/api/ai-assistant", { method: "POST", body: JSON.stringify({ question: q }) });
    const chips = (res.recommended_products || []).map((p) =>
      `<button type="button" class="ai-chip" data-open-sku="${esc(p.sku)}" style="margin-top:6px;">${esc(p.title)} • ${fmtINR(p.price)}</button>`
    ).join(" ");
    thinking.innerHTML = `${esc(res.answer).replace(/\n/g, "<br>")}${chips ? `<div style="margin-top:6px;">${chips}</div>` : ""}`;
    thinking.querySelectorAll("[data-open-sku]").forEach((b) => b.addEventListener("click", () => openProductModal(b.dataset.openSku)));
  } catch (err) {
    thinking.style.color = "var(--danger)";
    thinking.textContent = err.message;
  }
  msgs.scrollTop = msgs.scrollHeight;
});

// ---------- QR Scanner ----------
function stopQrCamera() {
  if (state.qrScanner) {
    state.qrScanner.stop().catch(() => {});
    state.qrScanner = null;
  }
}
document.getElementById("openQrScannerBtn").addEventListener("click", () => {
  document.getElementById("qrScanStatus").textContent = "";
  openModal("qrScannerModal");
});
document.getElementById("startCameraScanBtn").addEventListener("click", async () => {
  const status = document.getElementById("qrScanStatus");
  if (!window.Html5Qrcode) { status.textContent = "QR library failed to load."; return; }
  try {
    stopQrCamera();
    state.qrScanner = new Html5Qrcode("qrReaderBox");
    await state.qrScanner.start({ facingMode: "environment" }, { fps: 10, qrbox: 220 }, (text) => {
      stopQrCamera(); closeModal("qrScannerModal"); openProductModal(text);
    });
    status.textContent = "Point camera at an Eggstra Delight QR code.";
  } catch (err) { status.textContent = `Camera error: ${err.message}`; }
});
document.getElementById("qrFileInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file || !window.Html5Qrcode) return;
  try {
    const tmp = new Html5Qrcode("qrReaderBox");
    const decoded = await tmp.scanFile(file, true);
    closeModal("qrScannerModal");
    openProductModal(decoded);
  } catch { document.getElementById("qrScanStatus").textContent = "No readable QR code found in that image."; }
});
document.getElementById("qrManualForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const sku = extractSku(document.getElementById("qrManualInput").value);
  closeModal("qrScannerModal");
  openProductModal(sku);
});

// ---------- Batch Freshness Lookup ----------
async function lookupBatch(query) {
  const out = document.getElementById("batchLookupResult");
  out.innerHTML = `<p class="tile-muted">Checking farm records...</p>`;
  try {
    const param = query.toUpperCase().startsWith("ED-") ? `order_id=${encodeURIComponent(query)}` : `batch_code=${encodeURIComponent(query)}`;
    const res = await api(`/api/batches?${param}`);
    if (!res.batches.length) { out.innerHTML = `<p class="tile-muted">No batch record found for "${esc(query)}".</p>`; return; }
    out.innerHTML = res.batches.map((b) => `
      <div class="mini-tile" style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;"><strong>${esc(b.batch_code)}</strong><span class="badge badge-success">Verified Fresh</span></div>
        <div style="font-size:0.84rem;margin-top:6px;">
          <strong>${esc(b.product_title)}</strong> (${esc(b.flock_name)})<br>
          Laid: <strong>${esc(b.laying_date)}</strong> • Packed: <strong>${esc(b.pack_date)}</strong> • Best Before: <strong>${esc(b.expiry_date)}</strong>
          ${b.order_id ? `<br>Order: ${esc(b.order_id)}` : ""}
        </div>
      </div>`).join("");
  } catch (err) { out.innerHTML = `<p style="color:var(--danger);">${esc(err.message)}</p>`; }
}
document.getElementById("openBatchLookupBtn").addEventListener("click", () => openModal("batchModal"));
document.getElementById("batchLookupForm").addEventListener("submit", (e) => {
  e.preventDefault();
  lookupBatch(document.getElementById("batchLookupInput").value.trim());
});

// ---------- Customer Auth & My Orders ----------
function openCustomerModal() {
  const loggedIn = Boolean(state.customer && state.token);
  document.getElementById("custAuthView").classList.toggle("hidden", loggedIn);
  document.getElementById("custProfileView").classList.toggle("hidden", !loggedIn);
  document.getElementById("customerModalTitle").textContent = loggedIn ? `Account — ${state.customer.name}` : "Customer Account";
  if (loggedIn) {
    document.getElementById("pfName").value = state.customer.name || "";
    document.getElementById("pfMobile").value = state.customer.mobile || "";
    document.getElementById("pfEmail").value = state.customer.email || "";
    document.getElementById("pfCity").value = state.customer.city || "";
    document.getElementById("pfPin").value = state.customer.pincode || "";
    document.getElementById("pfAddress").value = state.customer.address || "";
    loadCustomerOrders();
  }
  openModal("customerModal");
}

async function loadCustomerOrders() {
  const pane = document.getElementById("acctOrdersPane");
  pane.innerHTML = `<p class="tile-muted">Loading your orders...</p>`;
  try {
    const res = await api(`/api/orders?mobile=${encodeURIComponent(state.customer.mobile)}&token=${encodeURIComponent(state.token)}`);
    if (!res.orders.length) { pane.innerHTML = `<p class="tile-muted">No orders yet.</p>`; return; }
    pane.innerHTML = res.orders.map((o) => `
      <div class="mini-tile" style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <strong>${esc(o.order_id)}</strong>
          <span class="badge ${o.status === "Delivered" ? "badge-success" : o.status === "Cancelled" ? "badge-danger" : "badge-amber"}">${esc(o.status)}</span>
        </div>
        <div style="font-size:0.82rem;color:var(--text-muted);margin:5px 0;">${o.items.map((i) => `${esc(i.title)} × ${i.qty}`).join(", ")} • <strong>${fmtINR(o.total)}</strong></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-outline btn-xs" data-print-inv='${esc(JSON.stringify(o))}'>Invoice PDF</button>
          <button type="button" class="btn btn-ghost btn-xs" data-verify-batch="${esc(o.order_id)}">Batch Info</button>
          ${o.status === "Processing" ? `<button type="button" class="btn btn-danger btn-xs" data-cancel-order="${esc(o.order_id)}">Cancel</button>` : ""}
        </div>
      </div>`).join("");

    pane.querySelectorAll("[data-print-inv]").forEach((b) => b.addEventListener("click", () => printInvoiceWindow(JSON.parse(b.dataset.printInv))));
    pane.querySelectorAll("[data-verify-batch]").forEach((b) => b.addEventListener("click", () => { closeModal("customerModal"); document.getElementById("batchLookupInput").value = b.dataset.verifyBatch; openModal("batchModal"); lookupBatch(b.dataset.verifyBatch); }));
    pane.querySelectorAll("[data-cancel-order]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm(`Cancel order ${b.dataset.cancelOrder}? Stock will be restored automatically.`)) return;
      try {
        await api("/api/orders", { method: "PUT", body: JSON.stringify({ action: "customer_cancel", order_id: b.dataset.cancelOrder, customer_mobile: state.customer.mobile, token: state.token }) });
        toast("Order cancelled & stock restored.");
        loadCustomerOrders();
        const pr = await api("/api/products"); state.products = pr.products || []; renderProducts();
      } catch (err) { toast(err.message); }
    }));
  } catch (err) {
    pane.innerHTML = `<p style="color:var(--danger);font-size:0.84rem;">${esc(err.message)}</p>`;
  }
}

async function sendOtp(email, purpose) {
  const msg = document.getElementById("custAuthMsg");
  msg.style.color = "var(--text-muted)"; msg.textContent = "Sending OTP...";
  try {
    const r = await api("/api/email-otp", { method: "POST", body: JSON.stringify({ action: "send", email, purpose }) });
    msg.style.color = "var(--success)"; msg.textContent = r.message;
  } catch (err) { msg.style.color = "var(--danger)"; msg.textContent = err.message; }
}

document.getElementById("suSendOtpBtn").addEventListener("click", () => sendOtp(document.getElementById("suEmail").value.trim(), "signup"));
document.getElementById("rsSendOtpBtn").addEventListener("click", () => sendOtp(document.getElementById("rsEmail").value.trim(), "reset"));

document.getElementById("custLoginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = document.getElementById("custAuthMsg");
  try {
    const res = await api("/api/customers", { method: "POST", body: JSON.stringify({ action: "login", mobile: document.getElementById("loginMobile").value.trim(), password: document.getElementById("loginPassword").value }) });
    state.customer = res.customer; state.token = res.token;
    saveJson("ed_customer_v2", state.customer); localStorage.setItem("ed_token_v2", state.token);
    syncAuthUi(); openCustomerModal(); toast(`Welcome back, ${state.customer.name}!`);
  } catch (err) { msg.style.color = "var(--danger)"; msg.textContent = err.message; }
});

document.getElementById("custSignupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = document.getElementById("custAuthMsg");
  try {
    const res = await api("/api/customers", {
      method: "POST",
      body: JSON.stringify({
        action: "signup",
        name: document.getElementById("suName").value.trim(),
        mobile: document.getElementById("suMobile").value.trim(),
        email: document.getElementById("suEmail").value.trim(),
        otp_code: document.getElementById("suOtp").value.trim(),
        password: document.getElementById("suPassword").value,
        city: document.getElementById("suCity").value.trim(),
        pincode: document.getElementById("suPin").value.trim()
      })
    });
    state.customer = res.customer; state.token = res.token;
    saveJson("ed_customer_v2", state.customer); localStorage.setItem("ed_token_v2", state.token);
    syncAuthUi(); openCustomerModal(); toast("Account created!");
  } catch (err) { msg.style.color = "var(--danger)"; msg.textContent = err.message; }
});

document.getElementById("custResetForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = document.getElementById("custAuthMsg");
  try {
    const r = await api("/api/customers", {
      method: "POST",
      body: JSON.stringify({
        action: "reset_password",
        email: document.getElementById("rsEmail").value.trim(),
        otp_code: document.getElementById("rsOtp").value.trim(),
        new_password: document.getElementById("rsPassword").value
      })
    });
    msg.style.color = "var(--success)"; msg.textContent = r.message;
  } catch (err) { msg.style.color = "var(--danger)"; msg.textContent = err.message; }
});

document.getElementById("acctProfilePane").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const r = await api("/api/customers", {
      method: "PUT",
      body: JSON.stringify({
        mobile: state.customer.mobile,
        token: state.token,
        name: document.getElementById("pfName").value.trim(),
        email: document.getElementById("pfEmail").value.trim(),
        city: document.getElementById("pfCity").value.trim(),
        pincode: document.getElementById("pfPin").value.trim(),
        address: document.getElementById("pfAddress").value.trim()
      })
    });
    state.customer = r.customer; saveJson("ed_customer_v2", state.customer);
    syncAuthUi(); toast("Profile saved!");
  } catch (err) { toast(err.message); }
});

document.getElementById("headerLogoutBtn").addEventListener("click", async () => {
  await api("/api/customers", { method: "POST", body: JSON.stringify({ action: "logout", token: state.token }) }).catch(() => {});
  state.customer = null; state.token = "";
  localStorage.removeItem("ed_customer_v2"); localStorage.removeItem("ed_token_v2");
  syncAuthUi(); toast("Signed out.");
});

// ---------- Wholesale ----------
document.getElementById("wholesaleForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fb = document.getElementById("wsFeedback");
  try {
    await api("/api/inquiries", {
      method: "POST",
      body: JSON.stringify({
        business_name: document.getElementById("wsBusiness").value.trim(),
        contact_name: document.getElementById("wsContact").value.trim(),
        phone: document.getElementById("wsPhone").value.trim(),
        weekly_volume: document.getElementById("wsVolume").value,
        location: document.getElementById("wsLocation").value.trim(),
        message: document.getElementById("wsMsg").value.trim()
      })
    });
    document.getElementById("wholesaleForm").reset();
    fb.style.color = "var(--success)"; fb.textContent = "Inquiry submitted! Our farm team will contact you shortly.";
  } catch (err) { fb.style.color = "var(--danger)"; fb.textContent = err.message; }
});

// ---------- Deep Links (/?sku=... and /?batch=...) ----------
function handleUrlDeepLinks() {
  const params = new URLSearchParams(window.location.search);
  const sku = params.get("sku");
  const batch = params.get("batch");
  if (sku) openProductModal(sku);
  if (batch) {
    document.getElementById("batchLookupInput").value = batch;
    openModal("batchModal");
    lookupBatch(batch);
  }
}

// ---------- Event Wiring ----------
document.getElementById("yearNow").textContent = String(new Date().getFullYear());
applyThemeIcon();
syncAuthUi();

["headerAccountBtn", "introCustomerLoginBtn", "cardCustomerLoginBtn"].forEach((id) =>
  document.getElementById(id)?.addEventListener("click", openCustomerModal)
);
["openWholesaleBtn", "footerWholesaleBtn"].forEach((id) =>
  document.getElementById(id)?.addEventListener("click", () => { document.getElementById("wsFeedback").textContent = ""; openModal("wholesaleModal"); })
);
document.getElementById("openCartBtn").addEventListener("click", openCart);
document.getElementById("closeCartBtn").addEventListener("click", closeCart);
document.getElementById("cartBackdrop").addEventListener("click", closeCart);
document.getElementById("searchInput").addEventListener("input", (e) => { state.search = e.target.value; renderProducts(); });

document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => closeModal(b.dataset.close)));
document.querySelectorAll(".backdrop").forEach((bd) => bd.addEventListener("click", (e) => { if (e.target === bd && bd.id !== "cartBackdrop") closeModal(bd.id); }));

document.querySelectorAll("[data-cat]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.activeCat = btn.dataset.cat;
    document.querySelectorAll("[data-cat]").forEach((x) => x.classList.toggle("active", x.dataset.cat === state.activeCat));
    renderProducts();
    document.getElementById("shop").scrollIntoView({ behavior: "smooth" });
  });
});

document.body.addEventListener("click", (e) => {
  const add = e.target.closest("[data-cart-add]");
  const inc = e.target.closest("[data-cart-inc]");
  const dec = e.target.closest("[data-cart-dec]");
  const sh = e.target.closest("[data-share-sku]");
  const op = e.target.closest("[data-open-prod]");
  if (add) { addToCart(Number(add.dataset.cartAdd), 1); return; }
  if (inc) { addToCart(Number(inc.dataset.cartInc), 1); return; }
  if (dec) { addToCart(Number(dec.dataset.cartDec), -1); return; }
  if (sh) { e.stopPropagation(); shareProductBySku(sh.dataset.shareSku); return; }
  if (op) { openProductModal(Number(op.dataset.openProd)); }
});

document.querySelectorAll("[data-auth-tab]").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll("[data-auth-tab]").forEach((x) => x.classList.toggle("active", x === t));
  const mode = t.dataset.authTab;
  document.getElementById("custLoginForm").classList.toggle("hidden", mode !== "login");
  document.getElementById("custSignupForm").classList.toggle("hidden", mode !== "signup");
  document.getElementById("custResetForm").classList.toggle("hidden", mode !== "reset");
  document.getElementById("custAuthMsg").textContent = "";
}));

document.querySelectorAll("[data-acct-tab]").forEach((t) => t.addEventListener("click", () => {
  document.querySelectorAll("[data-acct-tab]").forEach((x) => x.classList.toggle("active", x === t));
  const mode = t.dataset.acctTab;
  document.getElementById("acctOrdersPane").classList.toggle("hidden", mode !== "orders");
  document.getElementById("acctProfilePane").classList.toggle("hidden", mode !== "profile");
}));

loadStoreData();
