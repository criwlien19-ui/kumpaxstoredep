/**
 * ============================================================
 * KUMPAX STORE — Service WhatsApp
 * ============================================================
 * Envoie des notifications WhatsApp au client après confirmation
 * de commande. Utilise l'API WhatsApp Cloud (Meta) si configurée,
 * sinon génère un lien wa.me en fallback.
 *
 * Variables d'environnement :
 *   WHATSAPP_BUSINESS_NUMBER  → Numéro WhatsApp Business (ex: 221789232828)
 *   WHATSAPP_API_TOKEN        → Token API Meta (optionnel)
 *   WHATSAPP_PHONE_ID         → Phone ID Meta (optionnel)
 * ============================================================
 */

const axios = require("axios");

class WhatsAppService {
  constructor() {
    // m1 : numéro business via env ou la valeur demandée par le client
    this.businessNumber = process.env.WHATSAPP_BUSINESS_NUMBER || "221789232828";
    this.apiToken = process.env.WHATSAPP_API_TOKEN || "";
    this.phoneId = process.env.WHATSAPP_PHONE_ID || "";
    this.useApi = !!(this.apiToken && this.phoneId);
  }

  /**
   * Formate le numéro de téléphone pour WhatsApp (format international sans +)
   * @param {string} phone - ex: "+221 78 923 28 28" ou "783849197"
   * @returns {string} - ex: "221789232828"
   */
  formatPhone(phone) {
    const cleaned = String(phone || "").replace(/[\s\-()]/g, "");
    if (cleaned.startsWith("+")) return cleaned.slice(1);
    if (cleaned.startsWith("221")) return cleaned;
    // Numéro sénégalais sans indicatif
    if (/^\d{9}$/.test(cleaned)) return `221${cleaned}`;
    return cleaned;
  }

  /**
   * Construit le message de confirmation de commande (état : confirmée)
   */
  buildOrderConfirmationMessage({ customerName, orderRef, totalAmount, items = [], trackingLink = null }) {
    const prenom = (customerName || "").split(" ")[0] || "Client";
    const montant = Number(totalAmount || 0).toLocaleString("fr-FR");

    let message = `Bonjour ${prenom} 👋,\n\n`;
    message += `Merci pour votre commande sur *Kumpax Store* ! 🛍️\n\n`;
    message += `🧾 *Commande n° :* ${orderRef}\n`;
    message += `💰 *Montant total :* ${montant} FCFA\n`;
    message += `📦 *Statut :* ✅ Confirmée — En cours de traitement\n`;
    message += `🚚 *Livraison :* 24–48h\n\n`;

    // Détails des articles si disponibles
    if (items.length > 0) {
      message += `📋 *Détails de la commande :*\n`;
      items.forEach((item, i) => {
        const itemTotal = Number(item.unitPrice || item.price || 0) * Number(item.qty || 1);
        message += `  ${i + 1}. ${item.name} × ${item.qty || 1} — ${itemTotal.toLocaleString("fr-FR")} FCFA\n`;
      });
      message += `\n`;
    }

    if (trackingLink) {
      message += `📍 Suivi de commande : ${trackingLink}\n\n`;
    }

    message += `Nous vous contacterons dès que votre commande sera expédiée.\n`;
    message += `Pour toute question : orders.kumpastore@emab.sn\n\n`;
    message += `Merci de nous faire confiance ! 🙏\n`;
    message += `— L'équipe Kumpax Store`;

    return message;
  }

  /**
   * Construit le message de livraison (état : livrée)
   */
  buildDeliveryMessage({ customerName, orderRef, totalAmount }) {
    const prenom = (customerName || "").split(" ")[0] || "Client";
    const montant = Number(totalAmount || 0).toLocaleString("fr-FR");

    let message = `Bonjour ${prenom} 👋,\n\n`;
    message += `🎉 Bonne nouvelle ! Votre commande *${orderRef}* a été *livrée* !\n\n`;
    message += `💰 *Montant :* ${montant} FCFA\n\n`;
    message += `Nous espérons que vos produits vous plairont.\n`;
    message += `N'hésitez pas à nous contacter si vous avez des questions :\n`;
    message += `📧 orders.kumpastore@emab.sn\n\n`;
    message += `Merci de votre confiance ! 🙏\n`;
    message += `À bientôt sur *Kumpax Store* 🛍️\n`;
    message += `— L'équipe Kumpax Store`;

    return message;
  }

  /**
   * Génère le lien wa.me pour ouverture manuelle
   * Le lien cible le numéro du CLIENT avec le message pré-rempli
   */
  generateWaMeLink(customerPhone, message) {
    const phone = this.formatPhone(customerPhone);
    const encoded = encodeURIComponent(message);
    return `https://wa.me/${phone}?text=${encoded}`;
  }

  /**
   * Envoie un message WhatsApp via l'API Cloud Meta
   * @returns {Object} { success, messageId?, error? }
   */
  async sendViaApi(customerPhone, message) {
    if (!this.useApi) {
      return { success: false, error: "API WhatsApp non configurée" };
    }

    try {
      const phone = this.formatPhone(customerPhone);
      const res = await axios.post(
        `https://graph.facebook.com/v18.0/${this.phoneId}/messages`,
        {
          messaging_product: "whatsapp",
          to: phone,
          type: "text",
          text: { body: message },
        },
        {
          headers: {
            Authorization: `Bearer ${this.apiToken}`,
            "Content-Type": "application/json",
          },
          timeout: 10000,
        }
      );

      const msgId = res.data?.messages?.[0]?.id;
      console.log(`[WhatsApp] ✅ Message envoyé via API Meta — id=${msgId}`);
      return { success: true, messageId: msgId };
    } catch (err) {
      const errorMsg = err.response?.data?.error?.message || err.message;
      console.error(`[WhatsApp] ❌ Erreur API Meta :`, errorMsg);
      return { success: false, error: errorMsg };
    }
  }

  /**
   * Envoie une notification WhatsApp pour confirmation de commande.
   * Tente l'API Meta d'abord, puis génère un lien wa.me en fallback.
   *
   * @param {Object} orderData
   * @param {string} orderData.customerName  - Nom du client
   * @param {string} orderData.customerPhone - Téléphone du client
   * @param {string} orderData.orderRef      - Référence commande (ex: "S00042")
   * @param {number} orderData.totalAmount   - Montant total en FCFA
   * @param {Array}  [orderData.items]       - Articles commandés [{name, qty, unitPrice}]
   * @param {string} [orderData.trackingLink]- Lien de suivi (optionnel)
   * @param {string} [orderData.status]      - "sale" (confirmée) ou "done" (livrée)
   *
   * @returns {Object} { success, method, waLink, messageId? }
   */
  async sendOrderConfirmation(orderData) {
    const { customerName, customerPhone, orderRef, totalAmount, items = [], trackingLink, status = "sale" } = orderData;

    if (!customerPhone) {
      console.warn("[WhatsApp] ⚠️ Pas de numéro de téléphone client, notification ignorée.");
      return { success: false, error: "Numéro client manquant", waLink: null };
    }

    // Construire le message selon le statut
    const message = status === "done"
      ? this.buildDeliveryMessage({ customerName, orderRef, totalAmount })
      : this.buildOrderConfirmationMessage({ customerName, orderRef, totalAmount, items, trackingLink });

    // Toujours générer le lien wa.me (utile pour l'admin)
    const waLink = this.generateWaMeLink(customerPhone, message);

    // Tenter l'API Meta si configurée
    if (this.useApi) {
      const apiResult = await this.sendViaApi(customerPhone, message);
      if (apiResult.success) {
        return {
          success: true,
          method: "api",
          waLink,
          messageId: apiResult.messageId,
        };
      }
      console.warn("[WhatsApp] API échouée, fallback wa.me link disponible.");
    }

    // Fallback : lien wa.me (l'admin l'ouvrira manuellement)
    console.log(`[WhatsApp] 📱 Lien WhatsApp pour ${orderRef} : ${waLink}`);
    return {
      success: true,
      method: "wa_link",
      waLink,
    };
  }
}

module.exports = new WhatsAppService();

