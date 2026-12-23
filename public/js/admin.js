import { FIREBASE_CONFIG, SUPER_ADMIN_EMAIL, isFirebaseConfigured } from "/firebase-config.js";

const state = {
  auth: null,
  user: null,
  idToken: "",
  role: "inventory_admin",
  adminCode: "",
  products: [],
  orders: [],
  stock: null,
  batches: [],
  customers: [],
  inquiries: [],
  settings: {},
  scanImages: [],
  charts: {}
};

function fmtINR(n) { return `₹${Number(n || 0).toLocaleString("en-IN")}`; }
function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function toast(msg) {
  const wrap = document.getElementById("toastWrap");
  const el = document.createElement("div");
  el.className = "toast"; el.textContent = msg; wrap.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}
function openModal(id) { document.getElementById(id)?.classList.add("open"); }
function closeModal(id) { document.getElementById(id)?.classList.remove("open"); }

async function adminApi(url, opts = {}) {
  if (state.user) state.idToken = await state.user.getIdToken();
  const res = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${state.idToken}`,
      ...(opts.headers || {})
    },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `API error (${res.status})`);
  return data;
}

// ---------- Theme Toggle ----------
function syncThemeIcon() {
  document.getElementById("adminThemeBtn").textContent = document.documentElement.classList.contains("dark-theme") ? "☀️" : "🌙";
}
document.getElementById("adminThemeBtn").addEventListener("click", () => {
  const dark = document.documentElement.classList.toggle("dark-theme");
  localStorage.setItem("ed_theme", dark ? "dark" : "light");
  syncThemeIcon();
});

// ---------- Firebase Auth Boot ----------
async function initFirebaseAuth() {
  if (!isFirebaseConfigured()) {
    document.getElementById("firebaseSetupWarn").classList.remove("hidden");
    return;
  }
  const appMod = await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js");
  const authMod = await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js");
  const app = appMod.initializeApp(FIREBASE_CONFIG);
  state.auth = authMod.getAuth(app);

  authMod.onAuthStateChanged(state.auth, async (user) => {
    if (!user) {
      state.user = null;
      document.getElementById("adminShell").classList.add("hidden");
      document.getElementById("adminAuthScreen").classList.remove("hidden");
      return;
    }
    state.user = user;
    state.idToken = await user.getIdToken(true);
    try {
      const storageProbe = await adminApi("/api/storage");
      // Verify role via /api/admins (super_admin succeeds; inventory_admin gets 403)
      if (user.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) {
        state.role = "super_admin";
      } else {
        try { await adminApi("/api/admins"); state.role = "super_admin"; }
        catch { state.role = "inventory_admin"; }
      }
      document.getElementById("adminAuthScreen").classList.add("hidden");
      document.getElementById("adminShell").classList.remove("hidden");
      document.getElementById("adminUserChip").textContent = `${user.email} (${state.role})`;
      document.getElementById("sidebarRoleLabel").textContent = state.role === "super_admin" ? "SUPER ADMIN" : "INVENTORY ADMIN";
      document.querySelectorAll(".super-only").forEach((el) => el.classList.toggle("hidden", state.role !== "super_admin"));
      await loadAllData();
      renderUsage(storageProbe);
    } catch (err) {
      document.getElementById("adminLoginErr").textContent = err.message;
      await authMod.signOut(state.auth);
    }
  });

  document.getElementById("adminLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("adminLoginErr");
    errEl.textContent = "";
    const btn = document.getElementById("adminLoginBtn");
    btn.disabled = true; btn.textContent = "Signing in...";
    try {
      await authMod.signInWithEmailAndPassword(
        state.auth,
        document.getElementById("adminEmail").value.trim(),
        document.getElementById("adminPassword").value
      );
    } catch (err) { errEl.textContent = err.message; }
    finally { btn.disabled = false; btn.textContent = "Sign In to Admin"; }
  });

  document.getElementById("adminLogoutBtn").addEventListener("click", () => authMod.signOut(state.auth));
}

// ---------- Tab Switching ----------
const TAB_TITLES = {
  overview: "Dashboard Overview",
  orders: "Orders & GST/FSSAI Invoices",
  products: "Products, Offer Pricing & AI Scanner",
  stock: "Inventory & Harvest Movement Ledger",
  batches: "Farm Freshness Batch Tracker",
  customers: "Customers Directory",
  inquiries: "Wholesale & B2B Leads",
  analytics: "Sales Analytics (Super Admin)",
  usage: "Cloud, D1 & AI Usage Limits",
  settings: "Store Settings & Admin RBAC"
};

function switchTab(tab) {
  document.querySelectorAll(".admin-nav-item[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".tab-pane").forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${tab}`));
  document.getElementById("topbarTitle").textContent = TAB_TITLES[tab] || "Admin";
  document.getElementById("adminSidebar").classList.remove("open");
  if (tab === "analytics" && state.role === "super_admin") loadAnalytics();
  if (tab === "usage") loadUsage();
  if (tab === "settings" && state.role === "super_admin") loadAdmins();
}

// ---------- Data Load ----------
async function loadAllData() {
  const [pRes, oRes, sRes, bRes, cRes, iRes, stRes] = await Promise.all([
    adminApi("/api/products?all=1"),
    adminApi("/api/orders"),
    adminApi("/api/stock"),
    adminApi("/api/batches"),
    adminApi("/api/customers"),
    adminApi("/api/inquiries"),
    fetch("/api/settings").then((r) => r.json())
  ]);
  state.products = pRes.products || [];
  state.orders = oRes.orders || [];
  state.stock = sRes;
  state.batches = bRes.batches || [];
  state.customers = cRes.customers || [];
  state.inquiries = iRes.inquiries || [];
  state.settings = stRes.settings || {};

  renderOverview();
  renderOrders();
  renderProducts();
  renderStock();
  renderBatches();
  renderCustomers();
  renderInquiries();
  populateSettingsForm();
}

// ---------- Render Overview ----------
function renderOverview() {
  const valid = state.orders.filter((o) => o.status !== "Cancelled");
  const rev = valid.reduce((s, o) => s + Number(o.total || 0), 0);
  const pending = state.orders.filter((o) => !["Delivered", "Cancelled"].includes(o.status)).length;
  const low = state.products.filter((p) => p.stock <= p.low_stock_threshold);

  document.getElementById("ovKpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Active Revenue</div><div class="kpi-val">${fmtINR(rev)}</div><div class="kpi-sub">${valid.length} non-cancelled orders</div></div>
    <div class="kpi-card"><div class="kpi-label">Pending Dispatch</div><div class="kpi-val">${pending}</div><div class="kpi-sub">${state.orders.length} total orders</div></div>
    <div class="kpi-card"><div class="kpi-label">Low / Out Stock</div><div class="kpi-val" style="color:${low.length ? "var(--danger)" : "var(--success)"};">${low.length}</div><div class="kpi-sub">${state.products.length} total SKUs</div></div>
    <div class="kpi-card"><div class="kpi-label">Wholesale Leads</div><div class="kpi-val">${state.inquiries.filter((x) => x.status === "New").length}</div><div class="kpi-sub">${state.customers.length} registered shoppers</div></div>
  `;

  document.getElementById("ovRecentOrders").innerHTML = state.orders.slice(0, 6).map((o) => `
    <tr>
      <td><strong>${esc(o.order_id)}</strong></td>
      <td>${esc(o.customer_name)}<br><small>${esc(o.customer_mobile)}</small></td>
      <td>${esc(o.delivery_slot)}</td>
      <td><strong>${fmtINR(o.total)}</strong></td>
      <td><span class="badge ${o.status === "Delivered" ? "badge-success" : o.status === "Cancelled" ? "badge-danger" : "badge-amber"}">${esc(o.status)}</span></td>
    </tr>`).join("") || `<tr><td colspan="5" style="text-align:center;">No orders yet.</td></tr>`;

  document.getElementById("ovLowStockBox").innerHTML = low.length
    ? low.map((p) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);font-size:0.86rem;">
        <span><strong>${esc(p.title)}</strong> (${esc(p.sku)})</span>
        <span class="badge ${p.stock <= 0 ? "badge-danger" : "badge-amber"}">${p.stock} left (min ${p.low_stock_threshold})</span>
      </div>`).join("")
    : `<p class="tile-muted">All packs are comfortably stocked!</p>`;
}

// ---------- Orders & Printable Invoice ----------
function printInvoice(order) {
  const s = state.settings;
  const gstRate = Number(s.gst_rate || 0);
  const rows = (order.items || []).map((i) => `
    <tr><td>${esc(i.title)} <small>(${esc(i.sku || "")})</small></td><td>${esc(i.hsn_code || "0407")}</td><td style="text-align:center;">${i.qty}</td><td style="text-align:right;">₹${i.unit_price}</td><td style="text-align:right;">₹${i.line_total}</td></tr>`).join("");
  const verifyUrl = `${window.location.origin}/?batch=${encodeURIComponent(order.order_id)}`;
  const win = window.open("", "_blank", "width=820,height=920");
  win.document.write(`<!DOCTYPE html><html><head><title>Invoice ${esc(order.order_id)}</title>
    <style>body{font-family:Arial,sans-serif;padding:28px;color:#111;}table{width:100%;border-collapse:collapse;margin:14px 0;font-size:13px;}th,td{border:1px solid #CCC;padding:8px;}th{background:#F3ECE0;}@media print{.no-print{display:none;}}</style>
    </head><body>
    <div style="display:flex;justify-content:space-between;border-bottom:2px solid #1F4030;padding-bottom:12px;">
      <div><h1 style="margin:0;color:#1F4030;">${esc(s.store_name || "Eggstra Delight")}</h1><div style="font-size:12px;">${esc(s.store_address || "")}<br><strong>FSSAI:</strong> ${esc(s.fssai_number || "22425062000247")} ${s.gst_number ? `• <strong>GSTIN:</strong> ${esc(s.gst_number)}` : ""}</div></div>
      <div style="text-align:right;"><h2 style="margin:0;">${gstRate > 0 ? "TAX INVOICE" : "FARM INVOICE"}</h2><div><strong>${esc(order.order_id)}</strong></div><div>${new Date(order.created_at).toLocaleDateString("en-IN")}</div></div>
    </div>
    <p style="font-size:13px;"><strong>Customer:</strong> ${esc(order.customer_name)} (${esc(order.customer_mobile)})<br>${esc(order.address)} — PIN ${esc(order.pincode)}<br><strong>Slot:</strong> ${esc(order.delivery_slot)} • <strong>Payment:</strong> ${esc(order.payment_method)}</p>
    <table><thead><tr><th>Item</th><th>HSN</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <div style="text-align:right;font-size:14px;line-height:1.7;">Subtotal: ₹${order.subtotal}<br>Delivery: ${order.delivery_fee === 0 ? "FREE" : `₹${order.delivery_fee}`}<br>${gstRate > 0 ? `CGST (${gstRate / 2}%): ₹${(order.tax_amount / 2).toFixed(2)} • SGST (${gstRate / 2}%): ₹${(order.tax_amount / 2).toFixed(2)}<br>` : `GST: Exempt (HSN 0407)<br>`}<strong>Total: ₹${order.total}</strong></div>
    <div style="margin-top:24px;display:flex;align-items:center;gap:12px;border-top:1px dashed #AAA;padding-top:12px;"><div id="iqr"></div><div style="font-size:12px;"><strong>Freshness Batch Verification QR</strong><br>${esc(verifyUrl)}</div></div>
    <button class="no-print" onclick="window.print()" style="margin-top:18px;padding:10px 18px;background:#1F4030;color:#FFF;border:none;border-radius:8px;cursor:pointer;">Print / Save PDF</button>
    <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"><\/script>
    <script>window.onload=function(){if(window.QRCode)new QRCode(document.getElementById("iqr"),{text:${JSON.stringify(verifyUrl)},width:88,height:88});};<\/script>
  </body></html>`);
  win.document.close();
}

function renderOrders() {
  const q = document.getElementById("orderSearch").value.trim().toLowerCase();
  const st = document.getElementById("orderStatusFilter").value;
  const filtered = state.orders.filter((o) => {
    const matchSt = st === "all" || o.status === st;
    const hay = `${o.order_id} ${o.customer_name} ${o.customer_mobile} ${o.pincode}`.toLowerCase();
    return matchSt && (!q || hay.includes(q));
  });
  const statuses = ["Processing", "Confirmed", "Packed Fresh", "Out for Delivery", "Delivered", "Cancelled"];

  document.getElementById("ordersTableBody").innerHTML = filtered.map((o) => `
    <tr>
      <td><strong>${esc(o.order_id)}</strong><br><small>${new Date(o.created_at).toLocaleString("en-IN")}</small></td>
      <td><strong>${esc(o.customer_name)}</strong><br>${esc(o.customer_mobile)}<br><small>${esc(o.address)}</small></td>
      <td>${o.items.map((i) => `${esc(i.pack_size || i.title)} × ${i.qty}`).join("<br>")}</td>
      <td><strong>${fmtINR(o.total)}</strong><br><small>${esc(o.payment_method)}</small></td>
      <td>${esc(o.delivery_slot)}<br><small>PIN: ${esc(o.pincode)}</small></td>
      <td>
        <select data-order-st="${esc(o.order_id)}" style="padding:6px;border-radius:6px;border:1px solid var(--border);background:var(--bg);font-size:0.78rem;font-weight:700;">
          ${statuses.map((s) => `<option ${o.status === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
      </td>
      <td style="white-space:nowrap;">
        <button type="button" class="btn btn-outline btn-xs" data-inv-order="${esc(o.order_id)}">PDF</button>
        <button type="button" class="btn btn-ghost btn-xs" data-batch-order="${esc(o.order_id)}">Batch</button>
      </td>
    </tr>`).join("") || `<tr><td colspan="7" style="text-align:center;">No matching orders.</td></tr>`;
}

// ---------- Products & Multi-Image AI Scanner ----------
function renderProducts() {
  document.getElementById("productsTableBody").innerHTML = state.products.map((p) => `
    <tr>
      <td>
        <div style="display:flex;align-items:center;gap:10px;">
          ${p.image ? `<img src="${esc(p.image)}" style="width:42px;height:42px;object-fit:cover;border-radius:8px;border:1px solid var(--border);" />` : `<div style="width:42px;height:42px;border-radius:8px;background:var(--bg-muted);display:flex;align-items:center;justify-content:center;">🥚</div>`}
          <div><strong>${esc(p.title)}</strong><br><small>${esc(p.pack_size)} ${p.is_active ? "" : "• Hidden"}</small></div>
        </div>
      </td>
      <td><code>${esc(p.sku)}</code><br><small>${esc(p.category)}</small></td>
      <td><strong>${fmtINR(p.effective_price)}</strong>${p.offer_price ? ` <small style="text-decoration:line-through;color:var(--text-muted);">${fmtINR(p.price)}</small> <span class="badge badge-danger">${p.discount_pct}%</span>` : ""}</td>
      <td><span class="badge ${p.stock <= 0 ? "badge-danger" : (p.stock <= p.low_stock_threshold ? "badge-amber" : "badge-success")}">${p.stock}</span></td>
      <td>${p.rating_count ? `★ ${p.rating_avg.toFixed(1)} (${p.rating_count})` : "—"}</td>
      <td style="white-space:nowrap;">
        <button type="button" class="btn btn-outline btn-xs" data-edit-prod="${p.id}">Edit</button>
        <button type="button" class="btn btn-ghost btn-xs" data-qr-prod="${p.id}">QR</button>
        <button type="button" class="btn btn-danger btn-xs" data-del-prod="${p.id}">Del</button>
      </td>
    </tr>`).join("");
}

function renderScanThumbs() {
  document.getElementById("scanThumbGrid").innerHTML = state.scanImages.map((src, idx) => `
    <div class="thumb-item ${idx === 0 ? "primary" : ""}" data-make-primary="${idx}" title="Click to set as Storefront photo">
      <img src="${src}" alt="scan ${idx + 1}" />
      <button type="button" class="thumb-del" data-del-scan="${idx}">×</button>
      ${idx === 0 ? `<div class="thumb-tag">Primary</div>` : ""}
    </div>`).join("");
}

async function filesToResizedDataUrls(fileList) {
  const out = [];
  for (const file of Array.from(fileList).slice(0, 5 - state.scanImages.length)) {
    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const max = 900;
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement("canvas");
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL("image/jpeg", 0.8));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
    out.push(dataUrl);
  }
  return out;
}

document.getElementById("scanCameraInput").addEventListener("change", async (e) => {
  state.scanImages.push(...(await filesToResizedDataUrls(e.target.files)));
  state.scanImages = state.scanImages.slice(0, 5);
  renderScanThumbs(); e.target.value = "";
});
document.getElementById("scanFilesInput").addEventListener("change", async (e) => {
  state.scanImages.push(...(await filesToResizedDataUrls(e.target.files)));
  state.scanImages = state.scanImages.slice(0, 5);
  renderScanThumbs(); e.target.value = "";
});
document.getElementById("scanThumbGrid").addEventListener("click", (e) => {
  const del = e.target.closest("[data-del-scan]");
  if (del) { state.scanImages.splice(Number(del.dataset.delScan), 1); renderScanThumbs(); return; }
  const prim = e.target.closest("[data-make-primary]");
  if (prim) {
    const i = Number(prim.dataset.makePrimary);
    const [picked] = state.scanImages.splice(i, 1);
    state.scanImages.unshift(picked);
    renderScanThumbs();
  }
});

document.getElementById("runAiScanBtn").addEventListener("click", async () => {
  const status = document.getElementById("aiScanStatus");
  if (!state.scanImages.length) { status.style.color = "var(--danger)"; status.textContent = "Upload or capture 1–5 images first."; return; }
  status.style.color = "var(--text-muted)"; status.textContent = `Scanning ${state.scanImages.length} photo(s) with Gemini Vision...`;
  try {
    const res = await adminApi("/api/scan-product", { method: "POST", body: JSON.stringify({ images: state.scanImages }) });
    const d = res.data || {};
    if (d.title) document.getElementById("pfTitle").value = d.title;
    if (d.brand) document.getElementById("pfBrand").value = d.brand;
    if (d.category) document.getElementById("pfCategory").value = d.category;
    if (d.pack_size) document.getElementById("pfPackSize").value = d.pack_size;
    if (d.egg_count) document.getElementById("pfEggCount").value = d.egg_count;
    if (d.price) document.getElementById("pfPrice").value = d.price;
    if (d.offer_price) document.getElementById("pfOfferPrice").value = d.offer_price;
    if (d.badge) document.getElementById("pfBadge").value = d.badge;
    if (d.description) document.getElementById("pfDesc").value = d.description;
    if (Array.isArray(d.highlights)) document.getElementById("pfHighlights").value = d.highlights.join("\n");
    if (d.specs && typeof d.specs === "object") document.getElementById("pfSpecs").value = JSON.stringify(d.specs, null, 2);
    status.style.color = "var(--success)"; status.textContent = `✓ Auto-filled via ${res.model}. Review before saving!`;
  } catch (err) { status.style.color = "var(--danger)"; status.textContent = err.message; }
});

function openProductForm(product = null) {
  document.getElementById("prodFormTitle").textContent = product ? `Edit: ${product.title}` : "Add New Product";
  document.getElementById("aiScanStatus").textContent = "";
  document.getElementById("pfProdId").value = product?.id || "";
  document.getElementById("pfTitle").value = product?.title || "";
  document.getElementById("pfSku").value = product?.sku || "";
  document.getElementById("pfCategory").value = product?.category || "Daily Packs";
  document.getElementById("pfPackSize").value = product?.pack_size || "";
  document.getElementById("pfEggCount").value = product?.egg_count || 12;
  document.getElementById("pfHsn").value = product?.hsn_code || "0407";
  document.getElementById("pfPrice").value = product?.price || "";
  document.getElementById("pfOfferPrice").value = product?.offer_price || "";
  document.getElementById("pfStock").value = product?.stock ?? 20;
  document.getElementById("pfLowThresh").value = product?.low_stock_threshold ?? 10;
  document.getElementById("pfBadge").value = product?.badge || "";
  document.getElementById("pfBrand").value = product?.brand || "Eggstra Delight";
  document.getElementById("pfDesc").value = product?.description || "";
  document.getElementById("pfHighlights").value = (product?.highlights || []).join("\n");
  document.getElementById("pfSpecs").value = JSON.stringify(product?.specs || {}, null, 2);
  document.getElementById("pfActive").checked = product ? product.is_active : true;
  state.scanImages = product ? [...(product.images?.length ? product.images : (product.image ? [product.image] : []))] : [];
  renderScanThumbs();
  openModal("prodFormModal");
}

document.getElementById("openAddProductBtn").addEventListener("click", () => openProductForm(null));
document.getElementById("productForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = document.getElementById("pfProdId").value;
  let specsObj = {};
  try { specsObj = JSON.parse(document.getElementById("pfSpecs").value || "{}"); } catch { toast("Specs must be valid JSON."); return; }
  const payload = {
    title: document.getElementById("pfTitle").value.trim(),
    sku: document.getElementById("pfSku").value.trim(),
    category: document.getElementById("pfCategory").value,
    pack_size: document.getElementById("pfPackSize").value.trim(),
    egg_count: Number(document.getElementById("pfEggCount").value),
    hsn_code: document.getElementById("pfHsn").value.trim(),
    price: Number(document.getElementById("pfPrice").value),
    offer_price: document.getElementById("pfOfferPrice").value === "" ? null : Number(document.getElementById("pfOfferPrice").value),
    stock: Number(document.getElementById("pfStock").value),
    low_stock_threshold: Number(document.getElementById("pfLowThresh").value),
    badge: document.getElementById("pfBadge").value.trim(),
    brand: document.getElementById("pfBrand").value.trim(),
    description: document.getElementById("pfDesc").value.trim(),
    highlights: document.getElementById("pfHighlights").value.split("\n").map((s) => s.trim()).filter(Boolean),
    specs: specsObj,
    image: state.scanImages[0] || "",
    images: state.scanImages,
    is_active: document.getElementById("pfActive").checked
  };
  try {
    const res = id
      ? await adminApi(`/api/products/${id}`, { method: "PUT", body: JSON.stringify(payload) })
      : await adminApi("/api/products", { method: "POST", body: JSON.stringify(payload) });
    closeModal("prodFormModal");
    toast(res.alerts_notified ? `Saved! Sent ${res.alerts_notified} restock alert email(s).` : "Product saved!");
    await loadAllData();
  } catch (err) { toast(err.message); }
});

// ---------- Stock & Ledger ----------
function renderStock() {
  if (!state.stock) return;
  const s = state.stock.summary;
  document.getElementById("stockKpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Total SKUs</div><div class="kpi-val">${s.sku_count}</div></div>
    <div class="kpi-card"><div class="kpi-label">Total Packs in Stock</div><div class="kpi-val">${s.total_units}</div></div>
    <div class="kpi-card"><div class="kpi-label">Low / Out Stock</div><div class="kpi-val" style="color:var(--accent);">${s.low_stock} / ${s.out_of_stock}</div></div>
    <div class="kpi-card"><div class="kpi-label">Stock Value</div><div class="kpi-val">${fmtINR(s.stock_value)}</div></div>
  `;
  document.getElementById("stockLevelsBody").innerHTML = (state.stock.products || []).map((p) => `
    <tr>
      <td><code>${esc(p.sku)}</code></td><td><strong>${esc(p.title)}</strong></td><td>${esc(p.category)}</td>
      <td><strong>${p.stock}</strong></td><td>${p.low_stock_threshold}</td>
      <td><span class="badge ${p.stock <= 0 ? "badge-danger" : (p.stock <= p.low_stock_threshold ? "badge-amber" : "badge-success")}">${p.stock <= 0 ? "Out" : (p.stock <= p.low_stock_threshold ? "Low" : "Healthy")}</span></td>
      <td><button type="button" class="btn btn-outline btn-xs" data-quick-adj="${p.id}">Adjust</button></td>
    </tr>`).join("");
  document.getElementById("stockLogsBody").innerHTML = (state.stock.logs || []).slice(0, 80).map((l) => `
    <tr>
      <td><small>${new Date(l.created_at).toLocaleString("en-IN")}</small></td>
      <td><code>${esc(l.sku)}</code><br><small>${esc(l.product_title)}</small></td>
      <td><strong style="color:${l.change_qty >= 0 ? "var(--success)" : "var(--danger)"};">${l.change_qty >= 0 ? `+${l.change_qty}` : l.change_qty}</strong></td>
      <td>${l.prev_stock} → <strong>${l.new_stock}</strong></td>
      <td>${esc(l.reason)}</td>
      <td><small>${esc(l.note || "")} ${l.actor_email ? `• ${esc(l.actor_email)}` : ""}</small></td>
    </tr>`).join("");
}

function openStockAdj(pid = null) {
  document.getElementById("saProduct").innerHTML = state.products.map((p) => `<option value="${p.id}" ${p.id === pid ? "selected" : ""}>${esc(p.title)} (${p.stock} in stock)</option>`).join("");
  document.getElementById("saQty").value = "";
  document.getElementById("saNote").value = "";
  openModal("stockAdjModal");
}
document.getElementById("openStockAdjBtn").addEventListener("click", () => openStockAdj(null));
document.getElementById("stockAdjForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const dir = Number(document.getElementById("saDir").value);
  const qty = Number(document.getElementById("saQty").value);
  try {
    const r = await adminApi("/api/stock", {
      method: "POST",
      body: JSON.stringify({
        product_id: Number(document.getElementById("saProduct").value),
        change_qty: dir * qty,
        reason: document.getElementById("saReason").value,
        note: document.getElementById("saNote").value.trim()
      })
    });
    closeModal("stockAdjModal");
    toast(`Stock updated: ${r.prev_stock} → ${r.new_stock}${r.alerts_notified ? ` • Sent ${r.alerts_notified} alert(s)` : ""}`);
    await loadAllData();
  } catch (err) { toast(err.message); }
});

// ---------- Batches ----------
function renderBatches() {
  document.getElementById("batchesTableBody").innerHTML = state.batches.map((b) => `
    <tr>
      <td><strong>${esc(b.batch_code)}</strong></td>
      <td>${esc(b.order_id || "—")}<br><small>${esc(b.sku || "")}</small></td>
      <td>${esc(b.flock_name)}<br><small>${esc(b.product_title)}</small></td>
      <td>Laid: ${esc(b.laying_date)}<br>Packed: ${esc(b.pack_date)}</td>
      <td><span class="badge badge-brand">${esc(b.expiry_date)}</span></td>
      <td><button type="button" class="btn btn-danger btn-xs" data-del-batch="${b.id}">Del</button></td>
    </tr>`).join("") || `<tr><td colspan="6" style="text-align:center;">No freshness batches logged yet.</td></tr>`;
}

function openBatchFormForOrder(orderId = "") {
  const today = new Date().toISOString().slice(0, 10);
  const o = state.orders.find((x) => x.order_id === orderId);
  document.getElementById("bfCode").value = `EDB-${today.replace(/-/g, "")}-${Math.floor(10 + Math.random() * 89)}`;
  document.getElementById("bfOrderId").value = orderId;
  document.getElementById("bfProductTitle").value = o?.items?.[0]?.title || "Country Hen Eggs — Family Pack";
  document.getElementById("bfMobile").value = o?.customer_mobile || "";
  document.getElementById("bfLayDate").value = today;
  document.getElementById("bfPackDate").value = today;
  openModal("batchFormModal");
}
document.getElementById("openAddBatchBtn").addEventListener("click", () => openBatchFormForOrder(""));
document.getElementById("batchForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await adminApi("/api/batches", {
      method: "POST",
      body: JSON.stringify({
        batch_code: document.getElementById("bfCode").value.trim(),
        order_id: document.getElementById("bfOrderId").value.trim(),
        product_title: document.getElementById("bfProductTitle").value.trim(),
        flock_name: document.getElementById("bfFlock").value.trim(),
        customer_mobile: document.getElementById("bfMobile").value.trim(),
        shelf_life_days: Number(document.getElementById("bfShelfDays").value),
        laying_date: document.getElementById("bfLayDate").value,
        pack_date: document.getElementById("bfPackDate").value,
        notes: document.getElementById("bfNotes").value.trim()
      })
    });
    closeModal("batchFormModal");
    toast("Batch record saved!");
    await loadAllData();
  } catch (err) { toast(err.message); }
});

// ---------- Customers & Inquiries ----------
function renderCustomers() {
  document.getElementById("customersTableBody").innerHTML = state.customers.map((c) => `
    <tr>
      <td><strong>${esc(c.name)}</strong></td><td>${esc(c.mobile)}</td><td>${esc(c.email || "—")}</td>
      <td>${esc(c.city || "—")} ${c.pincode ? `(${esc(c.pincode)})` : ""}</td>
      <td>${c.order_count}</td><td><strong>${fmtINR(c.total_spent)}</strong></td>
    </tr>`).join("") || `<tr><td colspan="6" style="text-align:center;">No registered customers yet.</td></tr>`;
}

function renderInquiries() {
  const sts = ["New", "Contacted", "Quoted", "Active Partner", "Closed"];
  document.getElementById("inquiriesTableBody").innerHTML = state.inquiries.map((q) => `
    <tr>
      <td><small>${new Date(q.created_at).toLocaleDateString("en-IN")}</small></td>
      <td><strong>${esc(q.business_name)}</strong></td>
      <td>${esc(q.contact_name)}<br>${esc(q.phone)}</td>
      <td>${esc(q.weekly_volume)}</td>
      <td>${esc(q.location)}<br><small>${esc(q.message || "")}</small></td>
      <td><select data-inq-st="${q.id}" style="padding:5px;border-radius:6px;border:1px solid var(--border);background:var(--bg);font-size:0.78rem;">
        ${sts.map((s) => `<option ${q.status === s ? "selected" : ""}>${s}</option>`).join("")}
      </select></td>
    </tr>`).join("") || `<tr><td colspan="6" style="text-align:center;">No wholesale inquiries yet.</td></tr>`;
}

// ---------- Sales Analytics (Chart.js — Super Admin) ----------
function drawChart(canvasId, type, labels, data, label, color) {
  if (state.charts[canvasId]) state.charts[canvasId].destroy();
  const ctx = document.getElementById(canvasId);
  if (!ctx || !window.Chart) return;
  state.charts[canvasId] = new Chart(ctx, {
    type,
    data: { labels, datasets: [{ label, data, backgroundColor: color, borderColor: "#1F4030", borderWidth: 2, tension: 0.3 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: type === "doughnut" } } }
  });
}

async function loadAnalytics() {
  try {
    const a = await adminApi("/api/analytics");
    document.getElementById("analyticsKpis").innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Total Revenue</div><div class="kpi-val">${fmtINR(a.kpis.total_revenue)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Valid Orders</div><div class="kpi-val">${a.kpis.valid_orders}</div></div>
      <div class="kpi-card"><div class="kpi-label">Avg Order Value</div><div class="kpi-val">${fmtINR(a.kpis.avg_order_value)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Low Stock Alerts</div><div class="kpi-val">${a.kpis.low_stock_count}</div></div>
    `;
    drawChart("chartDailyRev", "line", a.daily_revenue.map((d) => d.date.slice(5)), a.daily_revenue.map((d) => d.revenue), "Daily ₹", "rgba(31,64,48,0.18)");
    drawChart("chartMonthlyRev", "bar", a.monthly_revenue.map((m) => m.month), a.monthly_revenue.map((m) => m.revenue), "Monthly ₹", "#D97706");
    drawChart("chartTopCats", "doughnut", a.top_categories.map((c) => c.category), a.top_categories.map((c) => c.revenue), "Category ₹", ["#1F4030", "#D97706", "#0D9488", "#E09F3E", "#4B5563"]);
    drawChart("chartTopProds", "bar", a.top_products.map((p) => p.title.slice(0, 18)), a.top_products.map((p) => p.qty), "Qty Sold", "#1F4030");

    document.getElementById("analyticsLowStock").innerHTML = a.low_stock_alerts.length
      ? a.low_stock_alerts.map((p) => `<div style="padding:7px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;font-size:0.84rem;"><span>${esc(p.title)}</span><strong style="color:var(--danger);">${p.stock} left</strong></div>`).join("")
      : `<p class="tile-muted">No low stock items.</p>`;

    document.getElementById("analyticsAiQueries").innerHTML = a.top_ai_queries.length
      ? a.top_ai_queries.map((q) => `<div style="padding:7px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;font-size:0.84rem;"><span>${esc(q.query)}</span><span class="badge badge-amber">${q.count}×</span></div>`).join("")
      : `<p class="tile-muted">No Ask AI queries logged yet.</p>`;
  } catch (err) { toast(err.message); }
}

// ---------- Cloud, D1 & AI Usage Monitor ----------
function renderUsage(u) {
  const gPct = Math.min(100, Math.round((u.gemini.rpd / u.gemini.rpd_limit) * 1000) / 10);
  const d1Pct = Math.min(100, (u.d1.size_bytes / (u.d1.limit_gb * 1024 * 1024 * 1024)) * 100);
  const bPct = Math.min(100, Math.round((u.brevo.sent_today / u.brevo.daily_limit) * 1000) / 10);

  document.getElementById("usageKpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">Gemini AI (24h)</div><div class="kpi-val">${u.gemini.rpd} / ${u.gemini.rpd_limit}</div><div class="kpi-sub">${gPct}% • Resets in ${esc(u.gemini.reset_in)}</div></div>
    <div class="kpi-card"><div class="kpi-label">D1 Storage</div><div class="kpi-val">${u.d1.size_kb} KB</div><div class="kpi-sub">${d1Pct.toFixed(4)}% of ${u.d1.limit_gb} GB free tier</div></div>
    <div class="kpi-card"><div class="kpi-label">Brevo Emails (24h)</div><div class="kpi-val">${u.brevo.sent_today} / ${u.brevo.daily_limit}</div><div class="kpi-sub">${bPct}% free daily limit</div></div>
    <div class="kpi-card"><div class="kpi-label">AI Errors (429/503)</div><div class="kpi-val">${u.gemini.errors_429} / ${u.gemini.errors_503}</div><div class="kpi-sub">RPM: ${u.gemini.rpm}/${u.gemini.rpm_limit}</div></div>
  `;

  document.getElementById("usageGeminiCard").innerHTML = `
    <h3>Gemini Free-Tier Monitor</h3>
    <div style="font-size:0.84rem;color:var(--text-muted);">API Key Configured: <strong>${u.gemini.configured ? "Yes" : "Missing"}</strong> • Resets at Midnight PT (1:30 PM IST winter)</div>
    <div class="progress-track"><div class="progress-fill" style="width:${gPct}%;"></div></div>
    <div style="font-size:0.84rem;line-height:1.8;">
      RPD: <strong>${u.gemini.rpd} / ${u.gemini.rpd_limit}</strong><br>
      Last 60s RPM: <strong>${u.gemini.rpm} / ${u.gemini.rpm_limit}</strong> • TPM: <strong>${u.gemini.tpm.toLocaleString()} / ${u.gemini.tpm_limit.toLocaleString()}</strong><br>
      Ask AI: <strong>${u.gemini.features.ask_ai}</strong> • Admin Product Scanner: <strong>${u.gemini.features.scan_product}</strong>
    </div>
  `;

  document.getElementById("usageBrevoCard").innerHTML = `
    <h3>Brevo Email API (300/day Free)</h3>
    <div style="font-size:0.84rem;color:var(--text-muted);">API Key Configured: <strong>${u.brevo.configured ? "Yes" : "Missing"}</strong></div>
    <div class="progress-track"><div class="progress-fill" style="width:${bPct}%;"></div></div>
    <div style="font-size:0.84rem;line-height:1.8;">
      OTP Emails: <strong>${u.brevo.breakdown.otp}</strong><br>
      Back-in-Stock Alerts: <strong>${u.brevo.breakdown.stock_alert}</strong><br>
      Order Confirmations: <strong>${u.brevo.breakdown.order_confirmation}</strong>
    </div>
  `;

  document.getElementById("usageD1Summary").innerHTML = `<div style="font-size:0.86rem;">Total Rows: <strong>${u.d1.total_rows}</strong> • App-Tracked Reads (24h): <strong>${u.d1.reads_today_est.toLocaleString()} / 5,000,000</strong> • Writes (24h): <strong>${u.d1.writes_today_est.toLocaleString()} / 100,000</strong></div>`;
  document.getElementById("usageD1Tables").innerHTML = u.d1.tables.map((t) => `<tr><td><code>${esc(t.table)}</code></td><td>${t.rows}</td><td>${t.est_kb}</td></tr>`).join("");
}

async function loadUsage() {
  try { renderUsage(await adminApi("/api/storage")); } catch (err) { toast(err.message); }
}

// ---------- Settings & Admins ----------
function populateSettingsForm() {
  const s = state.settings;
  document.getElementById("stName").value = s.store_name || "";
  document.getElementById("stEmail").value = s.store_email || "";
  document.getElementById("stWhatsapp").value = s.store_whatsapp || "";
  document.getElementById("stDomain").value = s.store_domain || "";
  document.getElementById("stAddress").value = s.store_address || "";
  document.getElementById("stFssai").value = s.fssai_number || "";
  document.getElementById("stFssaiValid").value = s.fssai_validity || "";
  document.getElementById("stGstNo").value = s.gst_number || "";
  document.getElementById("stGstRate").value = s.gst_rate ?? 0;
  document.getElementById("stFreeThresh").value = s.free_delivery_threshold ?? 300;
  document.getElementById("stFee").value = s.delivery_fee ?? 30;
  document.getElementById("stCollectReviews").checked = Boolean(s.collect_reviews);
  document.getElementById("stShowReviews").checked = Boolean(s.show_reviews);
  document.getElementById("stZones").value = JSON.stringify(s.delivery_zones || {}, null, 2);
}

document.getElementById("settingsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  let zonesObj = {};
  try { zonesObj = JSON.parse(document.getElementById("stZones").value || "{}"); } catch { toast("PIN Zones JSON is invalid."); return; }
  try {
    const r = await adminApi("/api/settings", {
      method: "PUT",
      body: JSON.stringify({
        store_name: document.getElementById("stName").value.trim(),
        store_email: document.getElementById("stEmail").value.trim(),
        store_whatsapp: document.getElementById("stWhatsapp").value.trim(),
        store_domain: document.getElementById("stDomain").value.trim(),
        store_address: document.getElementById("stAddress").value.trim(),
        fssai_number: document.getElementById("stFssai").value.trim(),
        fssai_validity: document.getElementById("stFssaiValid").value.trim(),
        gst_number: document.getElementById("stGstNo").value.trim(),
        gst_rate: Number(document.getElementById("stGstRate").value || 0),
        free_delivery_threshold: Number(document.getElementById("stFreeThresh").value || 300),
        delivery_fee: Number(document.getElementById("stFee").value || 30),
        collect_reviews: document.getElementById("stCollectReviews").checked,
        show_reviews: document.getElementById("stShowReviews").checked,
        delivery_zones: zonesObj
      })
    });
    state.settings = r.settings;
    toast("Settings saved!");
  } catch (err) { toast(err.message); }
});

async function loadAdmins() {
  try {
    const r = await adminApi("/api/admins");
    document.getElementById("adminsTableBody").innerHTML = (r.admins || []).map((a) => `
      <tr>
        <td>${esc(a.email)}</td><td>${esc(a.name)}</td>
        <td><span class="badge ${a.role === "super_admin" ? "badge-amber" : "badge-brand"}">${esc(a.role)}</span></td>
        <td><code>${esc(a.admin_code)}</code></td>
        <td>${a.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() ? `<small>Owner</small>` : `<button type="button" class="btn btn-danger btn-xs" data-del-admin="${esc(a.email)}">Remove</button>`}</td>
      </tr>`).join("");
  } catch (err) { toast(err.message); }
}

document.getElementById("addAdminForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await adminApi("/api/admins", {
      method: "POST",
      body: JSON.stringify({
        email: document.getElementById("newAdminEmail").value.trim(),
        name: document.getElementById("newAdminName").value.trim(),
        role: document.getElementById("newAdminRole").value
      })
    });
    document.getElementById("addAdminForm").reset();
    toast("Admin access granted!");
    loadAdmins();
  } catch (err) { toast(err.message); }
});

// ---------- CSV Exports ----------
function downloadCsv(filename, headers, rows) {
  const csv = [headers, ...rows].map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  toast(`Downloaded ${filename}`);
}
document.getElementById("exportOrdersCsvBtn").addEventListener("click", () => {
  downloadCsv("eggstra-orders.csv", ["Order ID", "Date", "Customer", "Mobile", "PIN", "Address", "Slot", "Payment", "Items", "Total", "Status"],
    state.orders.map((o) => [o.order_id, o.created_at, o.customer_name, o.customer_mobile, o.pincode, o.address, o.delivery_slot, o.payment_method, o.items.map((i) => `${i.title} x${i.qty}`).join(" | "), o.total, o.status]));
});
document.getElementById("exportStockCsvBtn").addEventListener("click", () => {
  downloadCsv("eggstra-stock.csv", ["SKU", "Title", "Category", "Stock", "Threshold", "Price", "Offer Price"],
    (state.stock?.products || []).map((p) => [p.sku, p.title, p.category, p.stock, p.low_stock_threshold, p.price, p.offer_price || ""]));
});

// ---------- Printable QR Shelf Label ----------
function openQrLabelModal(product) {
  const url = `${window.location.origin}/?sku=${encodeURIComponent(product.sku)}`;
  document.getElementById("qlTitle").textContent = `${product.title} (${product.pack_size})`;
  document.getElementById("qlPrice").textContent = fmtINR(product.effective_price);
  document.getElementById("qlSku").textContent = product.sku;
  const box = document.getElementById("qlQrBox");
  box.innerHTML = "";
  if (window.QRCode) new QRCode(box, { text: url, width: 150, height: 150 });
  setTimeout(() => {
    const el = box.querySelector("img") || box.querySelector("canvas");
    const dl = document.getElementById("qlDownloadBtn");
    if (el && dl) {
      dl.href = el.tagName === "CANVAS" ? el.toDataURL("image/png") : el.src;
      dl.download = `${product.sku}-shelf-label.png`;
    }
  }, 150);
  openModal("qrLabelModal");
}
document.getElementById("qlPrintBtn").addEventListener("click", () => {
  const area = document.getElementById("qrLabelPrintArea").outerHTML;
  const w = window.open("", "_blank", "width=400,height=460");
  w.document.write(`<!DOCTYPE html><html><body style="text-align:center;padding:30px;font-family:Arial,sans-serif;">${area}<script>window.onload=()=>window.print();<\/script></body></html>`);
  w.document.close();
});

// ---------- Delegated Events ----------
document.getElementById("mobileSidebarBtn").addEventListener("click", () => document.getElementById("adminSidebar").classList.toggle("open"));
document.getElementById("adminRefreshBtn").addEventListener("click", () => loadAllData().then(() => toast("Data refreshed!")));
document.querySelectorAll(".admin-nav-item[data-tab]").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
document.querySelectorAll("[data-jump-tab]").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.jumpTab)));
document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => closeModal(b.dataset.close)));
document.getElementById("orderSearch").addEventListener("input", renderOrders);
document.getElementById("orderStatusFilter").addEventListener("change", renderOrders);

document.body.addEventListener("change", async (e) => {
  const ost = e.target.closest("[data-order-st]");
  if (ost) {
    try {
      await adminApi("/api/orders", { method: "PUT", body: JSON.stringify({ order_id: ost.dataset.orderSt, status: ost.value }) });
      toast(`Order ${ost.dataset.orderSt} → ${ost.value}`);
      await loadAllData();
    } catch (err) { toast(err.message); }
    return;
  }
  const ist = e.target.closest("[data-inq-st]");
  if (ist) {
    try {
      await adminApi("/api/inquiries", { method: "PUT", body: JSON.stringify({ id: Number(ist.dataset.inqSt), status: ist.value }) });
      toast("Inquiry status updated.");
    } catch (err) { toast(err.message); }
  }
});

document.body.addEventListener("click", async (e) => {
  const inv = e.target.closest("[data-inv-order]");
  if (inv) { const o = state.orders.find((x) => x.order_id === inv.dataset.invOrder); if (o) printInvoice(o); return; }
  const bo = e.target.closest("[data-batch-order]");
  if (bo) { openBatchFormForOrder(bo.dataset.batchOrder); return; }
  const ep = e.target.closest("[data-edit-prod]");
  if (ep) { const p = state.products.find((x) => x.id === Number(ep.dataset.editProd)); if (p) openProductForm(p); return; }
  const qp = e.target.closest("[data-qr-prod]");
  if (qp) { const p = state.products.find((x) => x.id === Number(qp.dataset.qrProd)); if (p) openQrLabelModal(p); return; }
  const dp = e.target.closest("[data-del-prod]");
  if (dp && confirm("Delete this product permanently?")) {
    try { await adminApi(`/api/products/${dp.dataset.delProd}`, { method: "DELETE" }); toast("Product deleted."); await loadAllData(); } catch (err) { toast(err.message); }
    return;
  }
  const qa = e.target.closest("[data-quick-adj]");
  if (qa) { openStockAdj(Number(qa.dataset.quickAdj)); return; }
  const db = e.target.closest("[data-del-batch]");
  if (db && confirm("Delete this batch record?")) {
    try { await adminApi(`/api/batches?id=${db.dataset.delBatch}`, { method: "DELETE" }); toast("Batch deleted."); await loadAllData(); } catch (err) { toast(err.message); }
    return;
  }
  const da = e.target.closest("[data-del-admin]");
  if (da && confirm(`Remove admin ${da.dataset.delAdmin}?`)) {
    try { await adminApi(`/api/admins?email=${encodeURIComponent(da.dataset.delAdmin)}`, { method: "DELETE" }); toast("Admin removed."); loadAdmins(); } catch (err) { toast(err.message); }
  }
});

syncThemeIcon();
initFirebaseAuth();
