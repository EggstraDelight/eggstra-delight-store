CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  brand TEXT DEFAULT 'Eggstra Delight',
  category TEXT NOT NULL,
  pack_size TEXT DEFAULT 'Pack of 6 Eggs',
  egg_count INTEGER DEFAULT 6,
  hsn_code TEXT DEFAULT '0407',
  price REAL NOT NULL,
  offer_price REAL DEFAULT NULL,
  stock INTEGER DEFAULT 0,
  low_stock_threshold INTEGER DEFAULT 10,
  badge TEXT DEFAULT '',
  description TEXT DEFAULT '',
  highlights TEXT DEFAULT '[]',
  specs TEXT DEFAULT '{}',
  image TEXT DEFAULT '',
  images TEXT DEFAULT '[]',
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  mobile TEXT UNIQUE NOT NULL,
  email TEXT DEFAULT '',
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  address TEXT DEFAULT '',
  city TEXT DEFAULT '',
  pincode TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers(mobile);
CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(email);

CREATE TABLE IF NOT EXISTS customer_sessions (
  token TEXT PRIMARY KEY,
  customer_id INTEGER NOT NULL,
  mobile TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_mobile ON customer_sessions(mobile);

CREATE TABLE IF NOT EXISTS email_otps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  otp_code TEXT NOT NULL,
  attempts INTEGER DEFAULT 0,
  verified INTEGER DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_email_otps_lookup ON email_otps(email, purpose, created_at);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT UNIQUE NOT NULL,
  customer_name TEXT NOT NULL,
  customer_mobile TEXT NOT NULL,
  customer_email TEXT DEFAULT '',
  address TEXT NOT NULL,
  city TEXT DEFAULT '',
  pincode TEXT NOT NULL,
  delivery_slot TEXT DEFAULT 'Morning (6:30 AM - 9:30 AM)',
  payment_method TEXT DEFAULT 'UPI on Delivery',
  notes TEXT DEFAULT '',
  items TEXT NOT NULL,
  subtotal REAL NOT NULL,
  delivery_fee REAL DEFAULT 0,
  tax_amount REAL DEFAULT 0,
  total REAL NOT NULL,
  status TEXT DEFAULT 'Processing',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_orders_order_id ON orders(order_id);
CREATE INDEX IF NOT EXISTS idx_orders_mobile ON orders(customer_mobile);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);

CREATE TABLE IF NOT EXISTS stock_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  sku TEXT DEFAULT '',
  product_title TEXT NOT NULL,
  change_qty INTEGER NOT NULL,
  prev_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL,
  reason TEXT NOT NULL,
  note TEXT DEFAULT '',
  actor_email TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stock_logs_product ON stock_logs(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_logs_created ON stock_logs(created_at);

CREATE TABLE IF NOT EXISTS batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT DEFAULT '',
  product_id INTEGER DEFAULT 0,
  sku TEXT DEFAULT '',
  product_title TEXT NOT NULL,
  batch_code TEXT NOT NULL,
  flock_name TEXT DEFAULT 'Free-Range Pasture Flock',
  customer_mobile TEXT DEFAULT '',
  customer_name TEXT DEFAULT '',
  shelf_life_days INTEGER DEFAULT 14,
  laying_date TEXT NOT NULL,
  pack_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  notes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_batches_order ON batches(order_id);
CREATE INDEX IF NOT EXISTS idx_batches_code ON batches(batch_code);
CREATE INDEX IF NOT EXISTS idx_batches_mobile ON batches(customer_mobile);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  sku TEXT DEFAULT '',
  customer_name TEXT NOT NULL,
  customer_mobile TEXT DEFAULT '',
  rating INTEGER NOT NULL,
  comment TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id);

CREATE TABLE IF NOT EXISTS stock_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  sku TEXT DEFAULT '',
  product_title TEXT NOT NULL,
  email TEXT NOT NULL,
  mobile TEXT DEFAULT '',
  notified INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stock_alerts_product ON stock_alerts(product_id, notified);

CREATE TABLE IF NOT EXISTS inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT DEFAULT '',
  weekly_volume TEXT DEFAULT '',
  location TEXT DEFAULT '',
  message TEXT DEFAULT '',
  status TEXT DEFAULT 'New',
  admin_notes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_inquiries_status ON inquiries(status);

CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  name TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'inventory_admin',
  admin_code TEXT DEFAULT '',
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ai_queries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  query TEXT NOT NULL,
  recommended_skus TEXT DEFAULT '[]',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_queries_created ON ai_queries(created_at);

CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service TEXT NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT DEFAULT 'ok',
  tokens_est INTEGER DEFAULT 0,
  d1_reads_est INTEGER DEFAULT 0,
  d1_writes_est INTEGER DEFAULT 0,
  detail TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_usage_events_service_time ON usage_events(service, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_events_created ON usage_events(created_at);

INSERT OR IGNORE INTO admins (email, name, role, admin_code, is_active) VALUES
  ('eggstradelight@gmail.com', 'A.S. Karnish', 'super_admin', 'ED-SUPER-01', 1);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('store_name', 'Eggstra Delight'),
  ('store_tagline', '100% Free-Range Country Hen Eggs'),
  ('store_email', 'eggstradelight@gmail.com'),
  ('store_whatsapp', '919999999999'),
  ('store_address', '11/A, Gandhi Street, Aluthupalayam, Modakurichi, Erode, Tamil Nadu - 638104'),
  ('fssai_number', '22425062000247'),
  ('fssai_validity', '22 May 2027'),
  ('gst_number', ''),
  ('gst_rate', '0'),
  ('free_delivery_threshold', '300'),
  ('delivery_fee', '30'),
  ('collect_reviews', 'false'),
  ('show_reviews', 'false'),
  ('store_domain', ''),
  ('delivery_zones', '{"638104":{"area":"Modakurichi / Aluthupalayam","eta":"Same-day / Next morning","cod":true,"fee":0},"638109":{"area":"Avalpoondurai","eta":"Same-day / Next morning","cod":true,"fee":0},"638001":{"area":"Erode Town","eta":"Next morning","cod":true,"fee":30},"638002":{"area":"Erode Railway Colony","eta":"Next morning","cod":true,"fee":30},"638009":{"area":"Perundurai Road","eta":"Next morning","cod":true,"fee":30},"638011":{"area":"Sampath Nagar","eta":"Next morning","cod":true,"fee":30},"638012":{"area":"Thindal","eta":"Next morning","cod":true,"fee":30},"641001":{"area":"Coimbatore Town Hall","eta":"Next morning / Evening","cod":true,"fee":30},"641002":{"area":"RS Puram","eta":"Next morning / Evening","cod":true,"fee":30},"641004":{"area":"Peelamedu","eta":"Next morning / Evening","cod":true,"fee":30},"641006":{"area":"Ganapathy","eta":"Next morning / Evening","cod":true,"fee":30},"641011":{"area":"Saibaba Colony","eta":"Next morning / Evening","cod":true,"fee":30},"641012":{"area":"Gandhipuram","eta":"Next morning / Evening","cod":true,"fee":30},"641014":{"area":"Civil Aerodrome","eta":"Next morning / Evening","cod":true,"fee":30},"641015":{"area":"Singanallur","eta":"Next morning / Evening","cod":true,"fee":30},"641018":{"area":"Race Course","eta":"Next morning / Evening","cod":true,"fee":30},"641035":{"area":"Saravanampatti","eta":"Next morning / Evening","cod":true,"fee":30}}');

INSERT OR IGNORE INTO products (sku, title, brand, category, pack_size, egg_count, hsn_code, price, offer_price, stock, low_stock_threshold, badge, description, highlights, specs) VALUES
  ('ED-DAY-0006', 'Country Hen Eggs — Trial Pack', 'Eggstra Delight', 'Daily Packs', 'Pack of 6 Eggs', 6, '0407', 114, 96, 40, 10, 'Fresh Pick', 'Ideal for trying our pasture-raised Naatu Kozhi eggs. Hand-graded daily and packed in cushioned eco pulp cartons.', '["Free-range pasture raised","Zero antibiotics or hormones","Collected fresh within 24 hours","Eco pulp cushioned carton"]', '{"Breed":"Native Naatu Kozhi","Pack Size":"6 Eggs","Shell Color":"Natural Cream / Light Brown","Shelf Life":"14 days ambient / 21 days chilled","Origin":"Aluthupalayam, Modakurichi, Erode"}'),
  ('ED-DAY-0012', 'Country Hen Eggs — Family Pack', 'Eggstra Delight', 'Daily Packs', 'Pack of 12 Eggs', 12, '0407', 220, 185, 65, 12, 'Most Popular', 'Our bestseller for Tamil Nadu households. Deep golden-amber yolks with authentic farm aroma and strong shells.', '["Deep golden-amber yolks","Natural greens & grain diet","Ideal weekly family pack","FSSAI certified packaging"]', '{"Breed":"Native Naatu Kozhi","Pack Size":"12 Eggs","Shell Color":"Natural Cream / Light Brown","Shelf Life":"14 days ambient / 21 days chilled","Origin":"Aluthupalayam, Modakurichi, Erode"}'),
  ('ED-TRY-0030', 'Farm Value Tray (30 Eggs)', 'Eggstra Delight', 'Farm Trays', 'Tray of 30 Eggs', 30, '0407', 510, 435, 25, 6, 'Best Value', 'Maximum per-egg savings for fitness enthusiasts, large families, and home bakers. Unlocks free local delivery.', '["Lowest per-egg price","Free local delivery unlocked","Double-cushioned tray wrap","Great for baking & meal prep"]', '{"Breed":"Native Naatu Kozhi","Pack Size":"30 Eggs","Shelf Life":"14 days ambient / 21 days chilled","Delivery":"Free local delivery eligible","Origin":"Aluthupalayam, Modakurichi, Erode"}'),
  ('ED-SUB-0048', 'Weekly Farm Subscription (4 Weeks)', 'Eggstra Delight', 'Subscriptions', '12 Eggs x 4 Deliveries', 48, '0407', 780, 700, 20, 5, 'Subscribe & Save', 'Priority morning harvest allocation delivered every week for a month to your doorstep with zero ordering hassle.', '["4 weekly fresh deliveries","Priority harvest allocation","Free local delivery included","Flexible morning or evening slot"]', '{"Plan":"4 Weekly Deliveries","Total Eggs":"48 Country Eggs","Per Delivery":"12 Eggs","Delivery Slot":"Morning or Evening","Origin":"Aluthupalayam, Modakurichi, Erode"}'),
  ('ED-SPC-0006', 'Kadaknath Native Eggs', 'Eggstra Delight', 'Specialty', 'Pack of 6 Eggs', 6, '0407', 180, 150, 12, 4, 'Limited Batch', 'Rare, nutrient-dense native Kadaknath eggs raised naturally on open greens, herbs, and grains in small batches.', '["High-protein native breed","Limited small-batch supply","Naturally free-range raised","Sealed freshness carton"]', '{"Breed":"Native Kadaknath","Pack Size":"6 Eggs","Shelf Life":"14 days ambient / 21 days chilled","Availability":"Limited weekly batches","Origin":"Aluthupalayam, Modakurichi, Erode"}'),
  ('ED-CMB-0024', 'Fitness & Family Combo', 'Eggstra Delight', 'Farm Trays', '2 x 12-Egg Cartons', 24, '0407', 410, 355, 30, 8, 'Free Delivery', 'Two sealed 12-egg cartons designed to fit neatly in refrigerator doors while automatically unlocking free delivery.', '["Two fridge-friendly 12-egg cartons","Free local delivery unlocked","Great for daily protein intake","Individually batch stamped"]', '{"Breed":"Native Naatu Kozhi","Pack Size":"24 Eggs (2 x 12 Cartons)","Shelf Life":"14 days ambient / 21 days chilled","Delivery":"Free local delivery eligible","Origin":"Aluthupalayam, Modakurichi, Erode"}');
