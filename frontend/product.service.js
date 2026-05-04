/**
 * ============================================================
 * KUMPAX — Service Produits (Odoo ↔ Frontend)
 * ============================================================
 * Fait le mapping entre les champs Odoo et le format
 * attendu par le frontend Kumpax.
 *
 * Modèles Odoo utilisés :
 *   product.template  → produits maîtres
 *   product.category  → catégories internes
 * ============================================================
 */

class MemoryCache {
  constructor(ttlSeconds = 60) {
    this.cache = new Map();
    this.ttl = ttlSeconds * 1000;
  }
  get(key) {
    const item = this.cache.get(key);
    if (!item) return null;
    if (Date.now() > item.expiry) {
      this.cache.delete(key);
      return null;
    }
    return item.value;
  }
  set(key, value) {
    this.cache.set(key, { value, expiry: Date.now() + this.ttl });
  }
}
// M5 : TTL 300s en prod (5 min), 60s en dev — invalider manuellement après modifications admin
const CACHE_TTL = process.env.NODE_ENV === "production" ? 300 : 60;
const productCache = new MemoryCache(CACHE_TTL);

// Mapping catégories Odoo → catégories Kumpax
// Clé = nom catégorie dans Odoo, valeur = données UI Kumpax
const CATEGORY_MAP = {
  "Smartphones":    { icon: "📱", bg: "#EFF6FF", accent: "#1E40AF" },
  "Vêtements":      { icon: "👕", bg: "#F0FDF4", accent: "#166534" },
  "Électroménager": { icon: "🏠", bg: "#FFF7ED", accent: "#9A3412" },
  "TV & Audio":     { icon: "📺", bg: "#FDF4FF", accent: "#7E22CE" },
  "Beauté":         { icon: "💄", bg: "#FFF1F2", accent: "#BE123C" },
  "Alimentation":   { icon: "🛒", bg: "#F0FDFA", accent: "#0F766E" },
  "All":            { icon: "🏪", bg: "#F8FAFC", accent: "#64748B" },
};

/**
 * Convertit un product.template Odoo en objet Kumpax
 * @param {Object} odooProduct - Le produit Odoo brut
 * @param {Object} catHierarchy - Map { categId: { name, parentId, parentName } }
 */
function mapProduct(odooProduct, catHierarchy = {}) {
  const rawCatId = Array.isArray(odooProduct.categ_id) ? odooProduct.categ_id[0] : null;
  const rawCatName = Array.isArray(odooProduct.categ_id) ? odooProduct.categ_id[1] : "Général";

  // Résolution de la hiérarchie parent/enfant pour sous-catégories
  let catName = rawCatName;
  let subcatName = "";
  const catInfo = rawCatId ? catHierarchy[rawCatId] : null;
  if (catInfo && catInfo.parentId) {
    // Le produit est dans une sous-catégorie → cat = parent, subcat = enfant
    catName = catInfo.parentName || rawCatName;
    subcatName = catInfo.name || "";
  }

  // Transforme l'image base64 Odoo en data URL (image_512 ultra légère)
  const image = odooProduct.image_512
    ? `data:image/png;base64,${odooProduct.image_512}`
    : null;

  // Calcule le badge automatiquement selon le stock
  let badge = null;
  if (odooProduct.qty_available <= 0) badge = "Rupture";
  else if (odooProduct.qty_available <= 5) badge = "Stock limité";
  else if (odooProduct.qty_available > 0) badge = "Disponible";

  return {
    id:            odooProduct.id,
    name:          odooProduct.name,
    cat:           catName,
    subcat:        subcatName,
    price:         odooProduct.list_price,
    orig:          null, // prix barré ignoré car champ non standard
    img:           image,
    rating:        0, // rating_avg non disponible dans cette version
    rev:           0, // rating_count non disponible dans cette version
    badge:         badge,
    stock:         Math.max(0, odooProduct.qty_available || 0),
    desc:          odooProduct.description_sale || odooProduct.description || "",
    specs:         parseSpecs(odooProduct.description_picking || ""),
    reference:     odooProduct.default_code || "",
    // Champs Odoo bruts gardés pour debug
    _odoo: {
      id:         odooProduct.id,
      categ_id:   odooProduct.categ_id,
      uom_id:     odooProduct.uom_id,
      currency_id:odooProduct.currency_id,
    }
  };
}

/**
 * Parse les specs depuis le champ description_picking
 * Format attendu dans Odoo : "RAM: 8GB | CPU: Snapdragon 8 | Ecran: 6.7\""
 */
function parseSpecs(descPickup) {
  if (!descPickup) return [];
  return descPickup
    .split("|")
    .map(s => s.trim())
    .filter(s => s.length > 0)
    .slice(0, 6); // max 6 specs affichées
}

/**
 * Convertit une catégorie Odoo en catégorie Kumpax
 */
function mapCategory(odooCategory, productCount = 0) {
  const uiData = CATEGORY_MAP[odooCategory.name] || {
    icon: "📦",
    bg: "#F8FAFC",
    accent: "#64748B",
  };
  return {
    id:    odooCategory.id,
    name:  odooCategory.name,
    count: productCount,
    ...uiData,
  };
}

// ─── Champs à fetcher depuis Odoo ─────────────────────────
const PRODUCT_FIELDS = [
  "id",
  "name",
  "list_price",
  "categ_id",
  "qty_available",
  "description_sale",
  "description",
  "description_picking",  // utilisé pour les specs
  "image_512",
  "default_code",
  "uom_id",
  "currency_id",
];

const CATEGORY_FIELDS = ["id", "name", "parent_id", "complete_name"];

// ─── Service Produits ──────────────────────────────────────
class ProductService {
  constructor(odooClient) {
    this.odoo = odooClient;
  }

  /**
   * Construit le dictionnaire de hiérarchie catégories (pour résolution subcat)
   * @returns {Object} { categId: { name, parentId, parentName } }
   */
  async _getCatHierarchy() {
    const cached = productCache.get("_catHierarchy");
    if (cached) return cached;

    const cats = await this.odoo.searchRead({
      model: "product.category",
      domain: [],
      fields: CATEGORY_FIELDS,
    });
    const hierarchy = {};
    for (const cat of cats) {
      hierarchy[cat.id] = {
        name: cat.name,
        parentId: cat.parent_id ? cat.parent_id[0] : null,
        parentName: cat.parent_id ? cat.parent_id[1] : null,
      };
    }
    productCache.set("_catHierarchy", hierarchy);
    return hierarchy;
  }

  /**
   * Liste les produits publiés et actifs
   */
  async list({ category = null, search = "", limit = 100, offset = 0 } = {}) {
    const cacheKey = `list_${category}_${search}_${limit}_${offset}`;
    const cached = productCache.get(cacheKey);
    if (cached) {
      console.log(`[Cache] HIT pour produits (cat=${category}, search=${search})`);
      return cached;
    }

    // On essaie d'être le plus large possible pour éviter l'absence de produits
    const domain = [
      ["type", "!=", "service"], 
    ];

    // Filtrage par catégorie parent OU enfant (cherche dans les deux niveaux)
    if (category && category !== "Tous") {
      domain.push(["|", ["categ_id.name", "=", category], ["categ_id.parent_id.name", "=", category]]);
    }
    if (search) {
      domain.push(["name", "ilike", search]);
    }

    const [products, catHierarchy] = await Promise.all([
      this.odoo.searchRead({
        model:  "product.template",
        domain,
        fields: PRODUCT_FIELDS,
        limit,
        offset,
        order:  "name asc",
      }),
      this._getCatHierarchy(),
    ]);

    const result = products.map(p => mapProduct(p, catHierarchy));
    productCache.set(cacheKey, result);
    return result;
  }

  /**
   * Récupère un produit par ID
   */
  async getById(id) {
    const [results, catHierarchy] = await Promise.all([
      this.odoo.searchRead({
        model:  "product.template",
        domain: [["id", "=", parseInt(id)]],
        fields: PRODUCT_FIELDS,
        limit:  1,
      }),
      this._getCatHierarchy(),
    ]);
    if (!results.length) return null;
    return mapProduct(results[0], catHierarchy);
  }

  /**
   * Liste les catégories avec compteur produits
   */
  async listCategories() {
    const cacheKey = "categories_list";
    const cached = productCache.get(cacheKey);
    if (cached) {
      console.log(`[Cache] HIT pour catégories`);
      return cached;
    }

    // Récupère les catégories existantes
    const cats = await this.odoo.searchRead({
      model:  "product.category",
      domain: [],
      fields: CATEGORY_FIELDS,
    });

    // Construit un dictionnaire de comptage des produits par catégorie
    const products = await this.odoo.searchRead({
      model: "product.template",
      domain: [["type", "!=", "service"], ["active", "=", true]],
      fields: ["categ_id"],
      limit: 5000
    });

    const countMap = {};
    for (const p of products) {
      if (p.categ_id && p.categ_id[0]) {
        countMap[p.categ_id[0]] = (countMap[p.categ_id[0]] || 0) + 1;
      }
    }

    // MOD 7 : Construire la hiérarchie parent/enfant depuis parent_id
    const catById = {};
    for (const cat of cats) {
      catById[cat.id] = cat;
    }

    // Construire un set d'IDs de catégories parentes (qui ont des enfants)
    const parentIds = new Set();
    for (const cat of cats) {
      if (cat.parent_id && cat.parent_id[0]) {
        parentIds.add(cat.parent_id[0]);
      }
    }

    // Compter les produits enfants pour les parents (agréger)
    const parentCountMap = { ...countMap };
    for (const cat of cats) {
      if (cat.parent_id && cat.parent_id[0] && countMap[cat.id]) {
        parentCountMap[cat.parent_id[0]] = (parentCountMap[cat.parent_id[0]] || 0) + countMap[cat.id];
      }
    }

    // Ne retourner que les catégories de premier niveau (pas les enfants)
    // Les enfants apparaissent comme subcategories dans leur parent
    const result = cats
      .filter(cat => {
        const isChild = cat.parent_id && cat.parent_id[0];
        if (isChild) return false; // Exclure les enfants du top-level
        // Garder si a des produits (directement ou via enfants)
        return (parentCountMap[cat.id] || 0) > 0;
      })
      .map(cat => {
        const totalCount = parentCountMap[cat.id] || 0;
        const mapped = mapCategory(cat, totalCount);
        // Récupérer les sous-catégories (enfants dont parent_id = cat.id)
        const children = cats.filter(c => c.parent_id && c.parent_id[0] === cat.id);
        if (children.length > 0) {
          mapped.subcategories = children
            .filter(c => (countMap[c.id] || 0) > 0) // Seulement ceux avec des produits
            .map(c => c.name);
        }
        return mapped;
      });
      
    productCache.set(cacheKey, result);
    return result;
  }

  // I5 : updateStock() supprimé — qty_available est un champ calculé (read-only) dans Odoo.
  // L'ajustement correct du stock se fait via stock.quant dans admin.routes.js (PATCH /admin/stock/:id).

  // M5 : Invalide le cache produits (à appeler après modifications admin)
  invalidateCache() {
    productCache.cache.clear();
  }
}

module.exports = { ProductService, mapProduct, mapCategory, PRODUCT_FIELDS };
