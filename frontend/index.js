require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const morgan = require("morgan");
const compression = require("compression");
const path = require("path");
const OdooClient = require("./odoo.client");
const { ProductService } = require("./product.service");
const OrderService = require("./order.service");
const productRoutes = require("./products");
const orderRoutes = require("./orders");
const adminRoutes = require("./admin.routes");
const promotionsRoutes = require("./promotions");

const app = express();

// ── Confiance proxy (Nginx en amont) ───────────────────────
// Nécessaire pour que express-rate-limit lise X-Forwarded-For
app.set("trust proxy", 1);

// ── Performance & Logging ──────────────────────────────────
// M4 : format combiné en prod (parseable par les outils de log)
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));
app.use(compression());

// ── Sécurité HTTP (headers) ────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://cdnjs.cloudflare.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https:", "http:"],
      connectSrc: ["'self'", "https:", "http:"],
    },
  },
}));

// ── Rate Limiting : global 200 req / 15 min par IP ────────
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "Trop de requêtes, réessayez dans 15 minutes." },
});
app.use("/api", limiter);

// ── I2 : Rate limiter strict sur le login admin ───────────
// 5 tentatives / 15 min par IP pour bloquer le brute-force
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { success: false, error: "Trop de tentatives. Compte temporairement bloqué 15 min." },
});
app.use("/api/admin/login", loginLimiter);

// ── CORS ───────────────────────────────────────────────────
const envOrigins = (process.env.FRONTEND_URL || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const defaultOrigins = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3001",
];

const allowedOrigins = new Set([...defaultOrigins, ...envOrigins]);
const allowAllOrigins = allowedOrigins.has("*");
const allowedHosts = new Set();
const allowedHostSuffixes = new Set();

for (const entry of allowedOrigins) {
  if (!entry || entry === "*") continue;
  let host = entry;
  try {
    if (entry.includes("://")) host = new URL(entry).host;
  } catch {}
  if (host.startsWith("*.")) allowedHostSuffixes.add(host.slice(2));
  else allowedHosts.add(host);
}

app.use(cors((req, callback) => {
  const origin = req.header("Origin");
  const corsOptions = {
    origin: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  };
  if (!origin) return callback(null, corsOptions);
  if (!envOrigins.length) return callback(null, corsOptions);
  if (allowAllOrigins || allowedOrigins.has(origin)) return callback(null, corsOptions);

  let originHost = origin;
  let originHostname = origin;
  try {
    const u = new URL(origin);
    originHost = u.host;
    originHostname = u.hostname;
  } catch {}
  if (allowedHosts.has(originHost)) return callback(null, corsOptions);

  for (const suffix of allowedHostSuffixes) {
    if (originHostname === suffix || originHostname.endsWith("." + suffix)) return callback(null, corsOptions);
  }

  return callback(new Error("CORS: Origine non autorisée."));
}));
app.use(express.json({ limit: "1mb" }));

// ── Odoo Client (singleton) ────────────────────────────────
const odoo = new OdooClient({
  url: process.env.ODOO_URL,
  db: process.env.ODOO_DB,
  username: process.env.ODOO_USER,
  password: process.env.ODOO_PASS,
});

// ── Services ───────────────────────────────────────────────
const productService = new ProductService(odoo);
const orderService = new OrderService(odoo);

// ── Routes API ─────────────────────────────────────────────
app.use("/api/products", productRoutes(productService));
app.use("/api/orders", orderRoutes(orderService));
app.use("/api/admin", adminRoutes(odoo, productService, orderService));
app.use("/api/promotions", promotionsRoutes());

// ── Health check (I3 : pas d'uid exposé) ──────────────────
app.get("/api/health", async (req, res) => {
  try {
    await odoo.authenticate();
    res.json({ status: "ok", odoo: "connected" });
  } catch (err) {
    res.status(503).json({ status: "error", odoo: err.message });
  }
});

// ── Gestion erreur globale ─────────────────────────────────
app.use((err, req, res, next) => {
  if (err.message && err.message.includes("CORS")) {
    return res.status(403).json({ success: false, error: err.message });
  }
  console.error("[ERROR]", err.message);
  res.status(500).json({ success: false, error: "Erreur interne du serveur" });
});

// ── C1 : Fichiers statiques depuis public/ uniquement ─────
// Les fichiers serveur (.js, .json, etc.) restent hors portée HTTP
app.use(express.static(path.join(__dirname, "public")));

// SPA fallback : toutes les routes non-API renvoient index.html
app.get(/^(?!\/api).+/, (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// 404 pour les routes API inconnues
app.use("/api", (req, res) => {
  res.status(404).json({ success: false, error: "Route API non trouvée" });
});

// ── Démarrage ──────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
const server = app.listen(PORT, () => {
  console.log(`\n🚀 Kumpax API sur http://localhost:${PORT}`);
  console.log(`📡 Odoo : ${process.env.ODOO_URL} / db=${process.env.ODOO_DB}\n`);
  odoo.authenticate().catch(err => console.error("⚠️  Odoo auth:", err.message));
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`\n❌ Port ${PORT} déjà utilisé. Changez PORT dans .env\n`);
    process.exit(1);
  }
});

process.on("SIGTERM", () => {
  console.log("SIGTERM — fermeture...");
  server.close(() => { console.log("Serveur fermé."); process.exit(0); });
});

module.exports = app;
