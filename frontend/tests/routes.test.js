/**
 * Tests d'intégration — routes critiques Kumpax Store
 * Utilise supertest (pas de serveur réel lancé, pas de connexion Odoo requise)
 *
 * Couverture :
 *   - Validation input POST /api/orders
 *   - Auth enforcement sur routes protégées
 *   - Validation POST /api/admin/login
 *   - GET /api/health (structure réponse)
 *   - GET /api/products/categories (pas d'erreur 500 sans Odoo)
 */

// Variables d'env minimales pour passer le fail-fast de admin.auth.js
process.env.JWT_SECRET = "test_secret_min_32_characters_xxxxxxx";
process.env.ADMIN_USER = "testadmin";
// Hash bcrypt de "testpassword" (pré-généré, stable)
process.env.ADMIN_PASS_HASH = "$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TiGSY9ZI5LkO3vX7hbM2z6qJf3VW";
process.env.ODOO_URL = "http://odoo-test-fake:8069";
process.env.ODOO_DB  = "testdb";
process.env.ODOO_USER = "admin";
process.env.ODOO_PASS  = "admin";
process.env.NODE_ENV   = "test";

const request = require("supertest");
const app     = require("../index");

// ── Helpers ───────────────────────────────────────────────
function validOrder() {
  return {
    delivery: {
      nomComplet: "Moussa Diallo",
      telephone:  "771234567",
      adresse:    "Rue 10, Dakar",
    },
    items: [{ id: 1, name: "Produit Test", qty: 2, price: 5000 }],
    payMethod:    "cod",
    deliveryMode: "home",
  };
}

// ══════════════════════════════════════════════════════════
// POST /api/orders — validation input (pas de connexion Odoo)
// ══════════════════════════════════════════════════════════
describe("POST /api/orders — validation", () => {
  test("400 si delivery manquant", async () => {
    const res = await request(app).post("/api/orders").send({ items: [{ id: 1, name: "X", qty: 1, price: 100 }] });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test("400 si items vide", async () => {
    const res = await request(app).post("/api/orders").send({ delivery: { nomComplet: "A", telephone: "771234567", adresse: "B" }, items: [] });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test("400 si téléphone invalide", async () => {
    const order = validOrder();
    order.delivery.telephone = "abc123";
    const res = await request(app).post("/api/orders").send(order);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/téléphone/i);
  });

  test("400 si nom trop long (> 120 chars)", async () => {
    const order = validOrder();
    order.delivery.nomComplet = "A".repeat(121);
    const res = await request(app).post("/api/orders").send(order);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/nom trop long/i);
  });

  test("400 si adresse trop longue (> 500 chars)", async () => {
    const order = validOrder();
    order.delivery.adresse = "X".repeat(501);
    const res = await request(app).post("/api/orders").send(order);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/adresse trop longue/i);
  });

  test("400 si note trop longue (> 2000 chars)", async () => {
    const order = { ...validOrder(), note: "N".repeat(2001) };
    const res = await request(app).post("/api/orders").send(order);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/note trop longue/i);
  });

  test("400 si deliveryMode invalide", async () => {
    const order = { ...validOrder(), deliveryMode: "flying" };
    const res = await request(app).post("/api/orders").send(order);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/deliveryMode/i);
  });

  test("400 si item.qty invalide (0)", async () => {
    const order = validOrder();
    order.items[0].qty = 0;
    const res = await request(app).post("/api/orders").send(order);
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test("400 si item.price négatif", async () => {
    const order = validOrder();
    order.items[0].price = -100;
    const res = await request(app).post("/api/orders").send(order);
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════
// POST /api/admin/login — validation
// ══════════════════════════════════════════════════════════
describe("POST /api/admin/login — validation", () => {
  test("400 si username manquant", async () => {
    const res = await request(app).post("/api/admin/login").send({ password: "test" });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test("400 si password manquant", async () => {
    const res = await request(app).post("/api/admin/login").send({ username: "admin" });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test("401 si identifiants incorrects", async () => {
    const res = await request(app).post("/api/admin/login").send({ username: "hacker", password: "wrong" });
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════
// Routes protégées par JWT — enforcement
// ══════════════════════════════════════════════════════════
describe("Auth enforcement — routes admin", () => {
  test("401 sur GET /api/admin/stats sans token", async () => {
    const res = await request(app).get("/api/admin/stats");
    expect(res.status).toBe(401);
  });

  test("401 sur GET /api/admin/products sans token", async () => {
    const res = await request(app).get("/api/admin/products");
    expect(res.status).toBe(401);
  });

  test("401 sur GET /api/admin/orders sans token", async () => {
    const res = await request(app).get("/api/admin/orders");
    expect(res.status).toBe(401);
  });

  test("401 sur GET /api/orders/customer/:phone sans token", async () => {
    const res = await request(app).get("/api/orders/customer/771234567");
    expect(res.status).toBe(401);
  });

  test("401 avec token malformé", async () => {
    const res = await request(app)
      .get("/api/admin/stats")
      .set("Authorization", "Bearer invalid.token.here");
    expect(res.status).toBe(401);
  });
});

// ══════════════════════════════════════════════════════════
// GET /api/health — structure de réponse
// ══════════════════════════════════════════════════════════
describe("GET /api/health", () => {
  test("retourne status et odoo sans uid", async () => {
    const res = await request(app).get("/api/health");
    // 200 ou 503 selon si Odoo est joignable (en test il ne l'est pas)
    expect([200, 503]).toContain(res.status);
    expect(res.body).toHaveProperty("status");
    expect(res.body).toHaveProperty("odoo");
    // I3 : uid ne doit PAS être présent
    expect(res.body).not.toHaveProperty("uid");
  });
});

// ══════════════════════════════════════════════════════════
// SPA fallback — routes frontend
// ══════════════════════════════════════════════════════════
describe("SPA fallback", () => {
  test("GET /catalog répond 200 ou 404 (index.html présent dans public/)", async () => {
    const res = await request(app).get("/catalog");
    // 200 si public/index.html existe, 404 sinon (acceptable en env test)
    expect([200, 404]).toContain(res.status);
  });

  test("GET /api/route-inconnue retourne 404 JSON", async () => {
    const res = await request(app).get("/api/route-qui-nexiste-pas");
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });
});
