const jwt   = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

// ── C2 : Fail-fast si secrets manquants ou trop courts ────
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_USER = process.env.ADMIN_USER;
const ADMIN_HASH = process.env.ADMIN_PASS_HASH;

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error(
    "\n❌ FATAL: JWT_SECRET manquant ou trop court (minimum 32 caractères).\n" +
    "   Générez-en un avec : node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"\n"
  );
  process.exit(1);
}

if (!ADMIN_USER) {
  console.error("\n❌ FATAL: ADMIN_USER manquant dans .env\n");
  process.exit(1);
}

// ── C3 : Vérification du hash bcrypt obligatoire ──────────
// Le fallback plaintext (ADMIN_PASS / ADMIN_PASS_PLAIN) est supprimé.
// Générez le hash avec :
//   node -e "require('bcryptjs').hash('VOTRE_MOT_DE_PASSE', 12).then(console.log)"
if (!ADMIN_HASH || !/^\$2[aby]\$\d{2}\$/.test(ADMIN_HASH)) {
  console.error(
    "\n❌ FATAL: ADMIN_PASS_HASH manquant ou invalide dans .env\n" +
    "   Générez-le avec : node -e \"require('bcryptjs').hash('VOTRE_MDP', 12).then(console.log)\"\n"
  );
  process.exit(1);
}

async function checkCredentials(username, password) {
  const normalizedUser = String(username || "").trim();
  const normalizedPass = String(password || "");
  if (!normalizedUser || !normalizedPass) return false;

  if (normalizedUser.toLowerCase() !== ADMIN_USER.trim().toLowerCase()) return false;

  // Comparaison bcrypt (résistante au timing attack)
  return bcrypt.compare(normalizedPass, ADMIN_HASH);
}

function generateToken(username) {
  return jwt.sign(
    { username, role: "admin" },
    JWT_SECRET,
    { expiresIn: "8h" }
  );
}

function verifyAdminJWT(req, res, next) {
  const authHeader = req.headers["authorization"] || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ success: false, error: "Token manquant — authentification requise." });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role !== "admin") throw new Error("Rôle insuffisant");
    req.adminUser = decoded.username;
    next();
  } catch {
    return res.status(401).json({ success: false, error: "Token invalide ou expiré." });
  }
}

module.exports = { checkCredentials, generateToken, verifyAdminJWT };
