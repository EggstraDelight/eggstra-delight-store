# Eggstra Delight — Full-Stack Cloudflare Pages + D1 Storefront & Admin Portal

Built on the exact same 100% free stack and admin architecture as **Jyothi Infotech**:
- **Storefront (`/`)** — Bento retail UI, Light/Dark mode toggle, Smart PIN checker, QR pack scanner, Floating **Ask AI** shopping assistant, Mobile+Password customer login, Brevo Email OTP sign-up & password reset, My Orders + self-cancel + Invoice PDF + Batch verification, Back-in-Stock email alerts, Share links with dynamic OpenGraph previews, and live XML sitemap.
- **Dedicated Admin Portal (`/admin`)** — Firebase Email/Password Auth with RBAC (`super_admin` + `inventory_admin`), Dashboard KPIs, Orders & GST/FSSAI Invoices, Products with **1–5 Photo Multi-Image Gemini Vision AI Scanner** & Printable QR Shelf Labels, Stock & Harvest Movement Ledger (auto-restore on cancellation + restock email alerts), Farm Freshness Batch Tracker, Customers Directory, Wholesale Leads, **Sales Analytics (Chart.js)**, **Cloud/D1/AI Usage Monitor**, and Store Settings / PIN Zones / Admin RBAC Manager.

---

## 1. Create Cloudflare D1 Database & Run Schema

1. Go to **Cloudflare Dashboard → Storage & Databases → D1 SQL Database → Create database**.
2. Name it **`eggstra-delight-db`** and copy its **Database ID**.
3. Open `wrangler.toml` and replace `REPLACE_WITH_YOUR_D1_DATABASE_ID` with your real Database ID.
4. In Cloudflare D1 → **Console** tab, paste the entire contents of `schema.sql` (comment-free) and click **Execute**.

---

## 2. Configure Firebase Auth (`/admin`)

1. Go to [Firebase Console](https://console.firebase.google.com/) and create/open your project (e.g., `eggstra-delight`).
2. Under **Build → Authentication → Sign-in method**, enable **Email/Password**.
3. Under **Authentication → Users**, click **Add user** and create `eggstradelight@gmail.com` with a strong password (this is your seeded `super_admin` account `ED-SUPER-01`).
4. Under **Authentication → Settings → Authorized domains**, add your `*.pages.dev` URL AND your **custom domain** (e.g., `eggstradelight.in`).
5. Under **Project Settings → General → Your apps → Web (`</>`)**, copy the `firebaseConfig` object into `public/firebase-config.js`.

---

## 3. Configure Cloudflare Pages & Environment Variables

1. Open **Cloudflare Dashboard → Workers & Pages → Eggstra_Delight → Settings → Build**:
   - **Root directory:** *(leave empty)*
   - **Build command:** *(leave empty)*
   - **Build output directory:** `public`
2. Open **Settings → Bindings → Add binding → D1 Database**:
   - Variable name: **`DB`**
   - D1 database: **`eggstra-delight-db`**
3. Open **Settings → Variables and Secrets → Production** and add:
   - `FIREBASE_PROJECT_ID` = *(your Firebase project ID)*
   - `BREVO_API_KEY` = *(Secret — Brevo free 300/day API key `xkeysib-...`)*
   - `SENDER_EMAIL` = `eggstradelight@gmail.com` *(verify this sender in Brevo first!)*
   - `GEMINI_API_KEY` = *(Secret — Google AI Studio free tier key)*
   - `GEMINI_VISION_MODEL` = `gemini-3.5-flash-lite` *(optional default)*

---

## 4. Connect Your Custom Domain

1. In **Cloudflare Dashboard → Domains → Onboard a domain**, add your purchased root domain (Free plan) and copy Cloudflare's 2 nameservers.
2. At your domain registrar (GoDaddy, Hostinger, Namecheap, BigRock, etc.), turn off DNSSEC temporarily if enabled, then switch nameservers to Cloudflare's 2 nameservers.
3. Once active, open **Workers & Pages → Eggstra_Delight → Custom domains → Set up a custom domain**, enter your root domain (e.g., `yourdomain.in`), and click **Activate domain**.
4. Under **SSL/TLS → Edge Certificates**, enable **Always Use HTTPS**.
5. Also add your custom domain in **Firebase Auth → Authorized domains**, and update `store_domain` in `/admin` → **Store Settings**.

---

## 5. Deploy to GitHub (`EggstraDelight/Eggstra_Delight`) on macOS (`zsh`)

```zsh
cd ~/Downloads
rm -rf eggstra-delight-cloudflare
unzip -o eggstra-delight-cloudflare-v2.zip
cd ~/eggstra-delight-website
rm -rf index.html css js firestore.rules _headers
cp -R ~/Downloads/eggstra-delight-cloudflare/* .
git add .
git commit -m "Upgrade to full-stack Cloudflare Pages + D1 + /admin portal"
git push origin main
```

For **future updates** after you have edited `wrangler.toml` and `public/firebase-config.js`, preserve them:

```zsh
cd ~/Downloads
rm -rf eggstra-delight-cloudflare
unzip -o eggstra-delight-cloudflare-v2.zip
rm -f eggstra-delight-cloudflare/wrangler.toml eggstra-delight-cloudflare/public/firebase-config.js
cp -R eggstra-delight-cloudflare/* ~/eggstra-delight-website/
cd ~/eggstra-delight-website
git add .
git commit -m "Update Eggstra Delight"
git push origin main
```
