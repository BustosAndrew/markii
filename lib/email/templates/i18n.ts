/**
 * The wording of the mail a store sends its shoppers, per storefront language
 * (D55). Pure data plus one lookup, so templates stay pure functions.
 *
 * **Every catalogue holds every key with the same `{placeholders}`** — a unit
 * test holds them to it (`templates.test.ts`), the same rule the storefront's
 * label catalogues follow. A missing language falls back to English whole,
 * never key by key, so a mail never switches language mid-sentence.
 *
 * Only Markii's own wording is here. What the merchant wrote — a cancellation
 * reason, a product name — is theirs and arrives as data; product names are
 * translated from the store's translations before a template sees them.
 *
 * Amounts are formatted the same in every language (`money`), as on the
 * storefront: a receipt must state what was charged in one unambiguous form.
 */

const EN = {
  qty: "Qty {count}",
  sku: "SKU {sku}",
  subtotal: "Subtotal",
  discount: "Discount",
  shipping: "Shipping",
  tax: "Tax",
  total: "Total",
  refunded: "Refunded",
  signoff: "— {store}",
  orderQuestionsContact: "Questions about this order? Reply to this email or contact {email}.",
  orderQuestionsReply: "Questions about this order? Just reply to this email.",

  confirmSubject: "Order #{id} confirmed — {store}",
  confirmHeading: "Thanks for your order",
  confirmBody: "Order #{id} is confirmed. Here is what you bought.",
  confirmBodyText: "Order #{id} is confirmed.",
  viewOrder: "View your order",

  shipSubject: "Order #{id} has shipped — {store}",
  shipHeadingAll: "Your order is on its way",
  shipHeadingPart: "Part of your order is on its way",
  shipBodyAll: "Order #{id} has shipped.",
  shipBodyPart: "Some of order #{id} has shipped. The rest will follow separately.",
  carrier: "Carrier: {carrier}",
  tracking: "Tracking: {number}",
  trackShipment: "Track your shipment",

  refundSubject: "Refund of {amount} for order #{id} — {store}",
  refundHeading: "Your refund",
  refundSettled: "A refund of {amount} has been sent back to your original payment method. Depending on your bank it can take a few days to appear.",
  refundManual:
    "{store} has issued a refund of {amount} for this order. It was sent by the store directly rather than reversed through your original payment, so how it reaches you depends on the method they used.",

  cancelSubject: "Order #{id} was cancelled — {store}",
  cancelHeading: "Your order was cancelled",
  cancelBody: "Order #{id} has been cancelled.",
  cancelReason: "Reason: {reason}",
  cancelRefunded: "A refund of {amount} has been recorded for this order.",
  cancelNotCharged: "You have not been charged for this order.",

  deliverySubjectOne: "Your download is ready — {store}",
  deliverySubjectMany: "Your downloads are ready — {store}",
  deliveryHeadingOne: "Your download is ready",
  deliveryHeadingMany: "Your downloads are ready",
  deliveryBodyOne: "Your download from order #{id} is ready.",
  deliveryBodyMany: "Your {count} downloads from order #{id} are ready.",
  downloadsUnlimited: "Unlimited downloads",
  downloadsOne: "1 download",
  downloadsMany: "{count} downloads",
  availableUntil: "available until {date}",
  download: "Download",
  licenceKeyOne: "Your licence key",
  licenceKeyMany: "Your licence keys",
  keepEmail: "Keep this email — these links are how you get to your files, so treat them like a receipt you would not forward.",
  keepEmailText: "Keep this email — these links are how you get to your files.",
  troubleContact: "Trouble downloading? Contact {email}.",
  troubleReply: "Trouble downloading? Just reply to this email.",
  orderLine: "Order #{id}",

  cartSubject: "Your cart at {store}",
  cartHeading: "You left something behind",
  cartBody: "Your cart at {store} is still here, exactly as you left it.",
  cartSubtotal: "Subtotal: {amount}",
  cartReturn: "Return to your cart",
  cartShippingTax: "Shipping and tax are worked out at checkout.",
  cartWhy: "You are receiving this because you left items in your cart at {store}.",
  cartOnce: "This is the only reminder we will send.",
  cartQuestions: "Questions? {email}",
};

export type MailStrings = typeof EN;

const ES: MailStrings = {
  qty: "Cant. {count}",
  sku: "SKU {sku}",
  subtotal: "Subtotal",
  discount: "Descuento",
  shipping: "Envío",
  tax: "Impuestos",
  total: "Total",
  refunded: "Reembolsado",
  signoff: "— {store}",
  orderQuestionsContact: "¿Tienes preguntas sobre este pedido? Responde a este correo o escribe a {email}.",
  orderQuestionsReply: "¿Tienes preguntas sobre este pedido? Solo responde a este correo.",

  confirmSubject: "Pedido n.º {id} confirmado — {store}",
  confirmHeading: "Gracias por tu pedido",
  confirmBody: "El pedido n.º {id} está confirmado. Esto es lo que has comprado.",
  confirmBodyText: "El pedido n.º {id} está confirmado.",
  viewOrder: "Ver tu pedido",

  shipSubject: "El pedido n.º {id} ha sido enviado — {store}",
  shipHeadingAll: "Tu pedido está en camino",
  shipHeadingPart: "Parte de tu pedido está en camino",
  shipBodyAll: "El pedido n.º {id} ha sido enviado.",
  shipBodyPart: "Parte del pedido n.º {id} ha sido enviada. El resto llegará por separado.",
  carrier: "Transportista: {carrier}",
  tracking: "Seguimiento: {number}",
  trackShipment: "Seguir tu envío",

  refundSubject: "Reembolso de {amount} del pedido n.º {id} — {store}",
  refundHeading: "Tu reembolso",
  refundSettled:
    "Se ha devuelto un reembolso de {amount} a tu método de pago original. Según tu banco, puede tardar unos días en aparecer.",
  refundManual:
    "{store} ha emitido un reembolso de {amount} por este pedido. Lo envió la tienda directamente en lugar de revertir tu pago original, así que la forma en que te llegue depende del método que haya usado.",

  cancelSubject: "El pedido n.º {id} ha sido cancelado — {store}",
  cancelHeading: "Tu pedido ha sido cancelado",
  cancelBody: "El pedido n.º {id} ha sido cancelado.",
  cancelReason: "Motivo: {reason}",
  cancelRefunded: "Se ha registrado un reembolso de {amount} para este pedido.",
  cancelNotCharged: "No se te ha cobrado este pedido.",

  deliverySubjectOne: "Tu descarga está lista — {store}",
  deliverySubjectMany: "Tus descargas están listas — {store}",
  deliveryHeadingOne: "Tu descarga está lista",
  deliveryHeadingMany: "Tus descargas están listas",
  deliveryBodyOne: "La descarga del pedido n.º {id} está lista.",
  deliveryBodyMany: "Las {count} descargas del pedido n.º {id} están listas.",
  downloadsUnlimited: "Descargas ilimitadas",
  downloadsOne: "1 descarga",
  downloadsMany: "{count} descargas",
  availableUntil: "disponible hasta el {date}",
  download: "Descargar",
  licenceKeyOne: "Tu clave de licencia",
  licenceKeyMany: "Tus claves de licencia",
  keepEmail: "Guarda este correo: estos enlaces son la forma de acceder a tus archivos, así que trátalo como un recibo que no reenviarías.",
  keepEmailText: "Guarda este correo: estos enlaces son la forma de acceder a tus archivos.",
  troubleContact: "¿Problemas con la descarga? Escribe a {email}.",
  troubleReply: "¿Problemas con la descarga? Solo responde a este correo.",
  orderLine: "Pedido n.º {id}",

  cartSubject: "Tu carrito en {store}",
  cartHeading: "Te dejaste algo",
  cartBody: "Tu carrito en {store} sigue aquí, tal como lo dejaste.",
  cartSubtotal: "Subtotal: {amount}",
  cartReturn: "Volver a tu carrito",
  cartShippingTax: "El envío y los impuestos se calculan al pagar.",
  cartWhy: "Recibes este correo porque dejaste artículos en tu carrito en {store}.",
  cartOnce: "Es el único recordatorio que te enviaremos.",
  cartQuestions: "¿Preguntas? {email}",
};

const FR: MailStrings = {
  qty: "Qté {count}",
  sku: "Réf. {sku}",
  subtotal: "Sous-total",
  discount: "Remise",
  shipping: "Livraison",
  tax: "Taxes",
  total: "Total",
  refunded: "Remboursé",
  signoff: "— {store}",
  orderQuestionsContact: "Une question sur cette commande ? Répondez à cet e-mail ou écrivez à {email}.",
  orderQuestionsReply: "Une question sur cette commande ? Répondez simplement à cet e-mail.",

  confirmSubject: "Commande n° {id} confirmée — {store}",
  confirmHeading: "Merci pour votre commande",
  confirmBody: "La commande n° {id} est confirmée. Voici ce que vous avez acheté.",
  confirmBodyText: "La commande n° {id} est confirmée.",
  viewOrder: "Voir votre commande",

  shipSubject: "La commande n° {id} a été expédiée — {store}",
  shipHeadingAll: "Votre commande est en route",
  shipHeadingPart: "Une partie de votre commande est en route",
  shipBodyAll: "La commande n° {id} a été expédiée.",
  shipBodyPart: "Une partie de la commande n° {id} a été expédiée. Le reste suivra séparément.",
  carrier: "Transporteur : {carrier}",
  tracking: "Suivi : {number}",
  trackShipment: "Suivre votre colis",

  refundSubject: "Remboursement de {amount} pour la commande n° {id} — {store}",
  refundHeading: "Votre remboursement",
  refundSettled:
    "Un remboursement de {amount} a été renvoyé sur votre moyen de paiement d’origine. Selon votre banque, il peut mettre quelques jours à apparaître.",
  refundManual:
    "{store} a effectué un remboursement de {amount} pour cette commande. Il a été envoyé directement par la boutique et non annulé sur votre paiement d’origine : la façon dont il vous parvient dépend du moyen qu’elle a utilisé.",

  cancelSubject: "La commande n° {id} a été annulée — {store}",
  cancelHeading: "Votre commande a été annulée",
  cancelBody: "La commande n° {id} a été annulée.",
  cancelReason: "Motif : {reason}",
  cancelRefunded: "Un remboursement de {amount} a été enregistré pour cette commande.",
  cancelNotCharged: "Cette commande ne vous a pas été facturée.",

  deliverySubjectOne: "Votre téléchargement est prêt — {store}",
  deliverySubjectMany: "Vos téléchargements sont prêts — {store}",
  deliveryHeadingOne: "Votre téléchargement est prêt",
  deliveryHeadingMany: "Vos téléchargements sont prêts",
  deliveryBodyOne: "Le téléchargement de la commande n° {id} est prêt.",
  deliveryBodyMany: "Les {count} téléchargements de la commande n° {id} sont prêts.",
  downloadsUnlimited: "Téléchargements illimités",
  downloadsOne: "1 téléchargement",
  downloadsMany: "{count} téléchargements",
  availableUntil: "disponible jusqu’au {date}",
  download: "Télécharger",
  licenceKeyOne: "Votre clé de licence",
  licenceKeyMany: "Vos clés de licence",
  keepEmail:
    "Conservez cet e-mail : ces liens vous donnent accès à vos fichiers, traitez-le comme un reçu que vous ne transféreriez pas.",
  keepEmailText: "Conservez cet e-mail : ces liens vous donnent accès à vos fichiers.",
  troubleContact: "Un problème de téléchargement ? Écrivez à {email}.",
  troubleReply: "Un problème de téléchargement ? Répondez simplement à cet e-mail.",
  orderLine: "Commande n° {id}",

  cartSubject: "Votre panier chez {store}",
  cartHeading: "Vous avez oublié quelque chose",
  cartBody: "Votre panier chez {store} vous attend, tel que vous l’avez laissé.",
  cartSubtotal: "Sous-total : {amount}",
  cartReturn: "Revenir à votre panier",
  cartShippingTax: "La livraison et les taxes sont calculées au paiement.",
  cartWhy: "Vous recevez cet e-mail car vous avez laissé des articles dans votre panier chez {store}.",
  cartOnce: "C’est le seul rappel que nous vous enverrons.",
  cartQuestions: "Des questions ? {email}",
};

const DE: MailStrings = {
  qty: "Menge {count}",
  sku: "Art.-Nr. {sku}",
  subtotal: "Zwischensumme",
  discount: "Rabatt",
  shipping: "Versand",
  tax: "Steuern",
  total: "Gesamt",
  refunded: "Erstattet",
  signoff: "— {store}",
  orderQuestionsContact: "Fragen zu dieser Bestellung? Antworte auf diese E-Mail oder schreib an {email}.",
  orderQuestionsReply: "Fragen zu dieser Bestellung? Antworte einfach auf diese E-Mail.",

  confirmSubject: "Bestellung Nr. {id} bestätigt — {store}",
  confirmHeading: "Danke für deine Bestellung",
  confirmBody: "Bestellung Nr. {id} ist bestätigt. Das hast du gekauft.",
  confirmBodyText: "Bestellung Nr. {id} ist bestätigt.",
  viewOrder: "Bestellung ansehen",

  shipSubject: "Bestellung Nr. {id} wurde versendet — {store}",
  shipHeadingAll: "Deine Bestellung ist unterwegs",
  shipHeadingPart: "Ein Teil deiner Bestellung ist unterwegs",
  shipBodyAll: "Bestellung Nr. {id} wurde versendet.",
  shipBodyPart: "Ein Teil von Bestellung Nr. {id} wurde versendet. Der Rest folgt separat.",
  carrier: "Versanddienst: {carrier}",
  tracking: "Sendungsnummer: {number}",
  trackShipment: "Sendung verfolgen",

  refundSubject: "Erstattung von {amount} für Bestellung Nr. {id} — {store}",
  refundHeading: "Deine Erstattung",
  refundSettled:
    "Eine Erstattung von {amount} wurde auf deine ursprüngliche Zahlungsmethode zurückgebucht. Je nach Bank kann es einige Tage dauern, bis sie erscheint.",
  refundManual:
    "{store} hat für diese Bestellung {amount} erstattet. Der Betrag wurde direkt vom Shop überwiesen und nicht über deine ursprüngliche Zahlung zurückgebucht – wie er dich erreicht, hängt von der verwendeten Methode ab.",

  cancelSubject: "Bestellung Nr. {id} wurde storniert — {store}",
  cancelHeading: "Deine Bestellung wurde storniert",
  cancelBody: "Bestellung Nr. {id} wurde storniert.",
  cancelReason: "Grund: {reason}",
  cancelRefunded: "Für diese Bestellung wurde eine Erstattung von {amount} erfasst.",
  cancelNotCharged: "Diese Bestellung wurde dir nicht berechnet.",

  deliverySubjectOne: "Dein Download ist bereit — {store}",
  deliverySubjectMany: "Deine Downloads sind bereit — {store}",
  deliveryHeadingOne: "Dein Download ist bereit",
  deliveryHeadingMany: "Deine Downloads sind bereit",
  deliveryBodyOne: "Der Download aus Bestellung Nr. {id} ist bereit.",
  deliveryBodyMany: "Die {count} Downloads aus Bestellung Nr. {id} sind bereit.",
  downloadsUnlimited: "Unbegrenzte Downloads",
  downloadsOne: "1 Download",
  downloadsMany: "{count} Downloads",
  availableUntil: "verfügbar bis {date}",
  download: "Herunterladen",
  licenceKeyOne: "Dein Lizenzschlüssel",
  licenceKeyMany: "Deine Lizenzschlüssel",
  keepEmail:
    "Bewahre diese E-Mail auf – über diese Links kommst du an deine Dateien. Behandle sie wie einen Beleg, den du nicht weiterleiten würdest.",
  keepEmailText: "Bewahre diese E-Mail auf – über diese Links kommst du an deine Dateien.",
  troubleContact: "Probleme beim Herunterladen? Schreib an {email}.",
  troubleReply: "Probleme beim Herunterladen? Antworte einfach auf diese E-Mail.",
  orderLine: "Bestellung Nr. {id}",

  cartSubject: "Dein Warenkorb bei {store}",
  cartHeading: "Du hast etwas vergessen",
  cartBody: "Dein Warenkorb bei {store} ist noch da, genau so, wie du ihn verlassen hast.",
  cartSubtotal: "Zwischensumme: {amount}",
  cartReturn: "Zurück zum Warenkorb",
  cartShippingTax: "Versand und Steuern werden an der Kasse berechnet.",
  cartWhy: "Du erhältst diese E-Mail, weil du Artikel in deinem Warenkorb bei {store} gelassen hast.",
  cartOnce: "Das ist die einzige Erinnerung, die wir senden.",
  cartQuestions: "Fragen? {email}",
};

const IT: MailStrings = {
  qty: "Qtà {count}",
  sku: "Cod. {sku}",
  subtotal: "Subtotale",
  discount: "Sconto",
  shipping: "Spedizione",
  tax: "Imposte",
  total: "Totale",
  refunded: "Rimborsato",
  signoff: "— {store}",
  orderQuestionsContact: "Domande su questo ordine? Rispondi a questa email o scrivi a {email}.",
  orderQuestionsReply: "Domande su questo ordine? Basta rispondere a questa email.",

  confirmSubject: "Ordine n. {id} confermato — {store}",
  confirmHeading: "Grazie per il tuo ordine",
  confirmBody: "L'ordine n. {id} è confermato. Ecco cosa hai acquistato.",
  confirmBodyText: "L'ordine n. {id} è confermato.",
  viewOrder: "Vedi il tuo ordine",

  shipSubject: "L'ordine n. {id} è stato spedito — {store}",
  shipHeadingAll: "Il tuo ordine è in arrivo",
  shipHeadingPart: "Parte del tuo ordine è in arrivo",
  shipBodyAll: "L'ordine n. {id} è stato spedito.",
  shipBodyPart: "Parte dell'ordine n. {id} è stata spedita. Il resto arriverà separatamente.",
  carrier: "Corriere: {carrier}",
  tracking: "Tracciamento: {number}",
  trackShipment: "Traccia la spedizione",

  refundSubject: "Rimborso di {amount} per l'ordine n. {id} — {store}",
  refundHeading: "Il tuo rimborso",
  refundSettled:
    "Un rimborso di {amount} è stato restituito al tuo metodo di pagamento originale. A seconda della banca, potrebbero volerci alcuni giorni prima che compaia.",
  refundManual:
    "{store} ha emesso un rimborso di {amount} per questo ordine. È stato inviato direttamente dal negozio anziché stornato sul pagamento originale, quindi il modo in cui ti arriva dipende dal metodo usato.",

  cancelSubject: "L'ordine n. {id} è stato annullato — {store}",
  cancelHeading: "Il tuo ordine è stato annullato",
  cancelBody: "L'ordine n. {id} è stato annullato.",
  cancelReason: "Motivo: {reason}",
  cancelRefunded: "Per questo ordine è stato registrato un rimborso di {amount}.",
  cancelNotCharged: "Questo ordine non ti è stato addebitato.",

  deliverySubjectOne: "Il tuo download è pronto — {store}",
  deliverySubjectMany: "I tuoi download sono pronti — {store}",
  deliveryHeadingOne: "Il tuo download è pronto",
  deliveryHeadingMany: "I tuoi download sono pronti",
  deliveryBodyOne: "Il download dell'ordine n. {id} è pronto.",
  deliveryBodyMany: "I {count} download dell'ordine n. {id} sono pronti.",
  downloadsUnlimited: "Download illimitati",
  downloadsOne: "1 download",
  downloadsMany: "{count} download",
  availableUntil: "disponibile fino al {date}",
  download: "Scarica",
  licenceKeyOne: "La tua chiave di licenza",
  licenceKeyMany: "Le tue chiavi di licenza",
  keepEmail:
    "Conserva questa email: questi link sono il modo per accedere ai tuoi file, trattala come una ricevuta che non inoltreresti.",
  keepEmailText: "Conserva questa email: questi link sono il modo per accedere ai tuoi file.",
  troubleContact: "Problemi con il download? Scrivi a {email}.",
  troubleReply: "Problemi con il download? Basta rispondere a questa email.",
  orderLine: "Ordine n. {id}",

  cartSubject: "Il tuo carrello su {store}",
  cartHeading: "Hai dimenticato qualcosa",
  cartBody: "Il tuo carrello su {store} è ancora qui, esattamente come l'hai lasciato.",
  cartSubtotal: "Subtotale: {amount}",
  cartReturn: "Torna al carrello",
  cartShippingTax: "Spedizione e imposte vengono calcolate al pagamento.",
  cartWhy: "Ricevi questa email perché hai lasciato degli articoli nel carrello su {store}.",
  cartOnce: "È l'unico promemoria che ti invieremo.",
  cartQuestions: "Domande? {email}",
};

const PT: MailStrings = {
  qty: "Qtd. {count}",
  sku: "SKU {sku}",
  subtotal: "Subtotal",
  discount: "Desconto",
  shipping: "Frete",
  tax: "Impostos",
  total: "Total",
  refunded: "Reembolsado",
  signoff: "— {store}",
  orderQuestionsContact: "Dúvidas sobre este pedido? Responda a este e-mail ou escreva para {email}.",
  orderQuestionsReply: "Dúvidas sobre este pedido? É só responder a este e-mail.",

  confirmSubject: "Pedido nº {id} confirmado — {store}",
  confirmHeading: "Obrigado pelo seu pedido",
  confirmBody: "O pedido nº {id} está confirmado. Veja o que você comprou.",
  confirmBodyText: "O pedido nº {id} está confirmado.",
  viewOrder: "Ver seu pedido",

  shipSubject: "O pedido nº {id} foi enviado — {store}",
  shipHeadingAll: "Seu pedido está a caminho",
  shipHeadingPart: "Parte do seu pedido está a caminho",
  shipBodyAll: "O pedido nº {id} foi enviado.",
  shipBodyPart: "Parte do pedido nº {id} foi enviada. O restante seguirá separadamente.",
  carrier: "Transportadora: {carrier}",
  tracking: "Rastreamento: {number}",
  trackShipment: "Rastrear seu envio",

  refundSubject: "Reembolso de {amount} do pedido nº {id} — {store}",
  refundHeading: "Seu reembolso",
  refundSettled:
    "Um reembolso de {amount} foi devolvido à sua forma de pagamento original. Dependendo do seu banco, pode levar alguns dias para aparecer.",
  refundManual:
    "{store} emitiu um reembolso de {amount} para este pedido. Ele foi enviado diretamente pela loja, e não estornado no seu pagamento original, então a forma como chega até você depende do método que ela usou.",

  cancelSubject: "O pedido nº {id} foi cancelado — {store}",
  cancelHeading: "Seu pedido foi cancelado",
  cancelBody: "O pedido nº {id} foi cancelado.",
  cancelReason: "Motivo: {reason}",
  cancelRefunded: "Um reembolso de {amount} foi registrado para este pedido.",
  cancelNotCharged: "Você não foi cobrado por este pedido.",

  deliverySubjectOne: "Seu download está pronto — {store}",
  deliverySubjectMany: "Seus downloads estão prontos — {store}",
  deliveryHeadingOne: "Seu download está pronto",
  deliveryHeadingMany: "Seus downloads estão prontos",
  deliveryBodyOne: "O download do pedido nº {id} está pronto.",
  deliveryBodyMany: "Os {count} downloads do pedido nº {id} estão prontos.",
  downloadsUnlimited: "Downloads ilimitados",
  downloadsOne: "1 download",
  downloadsMany: "{count} downloads",
  availableUntil: "disponível até {date}",
  download: "Baixar",
  licenceKeyOne: "Sua chave de licença",
  licenceKeyMany: "Suas chaves de licença",
  keepEmail:
    "Guarde este e-mail: estes links são o caminho para os seus arquivos, então trate-o como um recibo que você não encaminharia.",
  keepEmailText: "Guarde este e-mail: estes links são o caminho para os seus arquivos.",
  troubleContact: "Problemas para baixar? Escreva para {email}.",
  troubleReply: "Problemas para baixar? É só responder a este e-mail.",
  orderLine: "Pedido nº {id}",

  cartSubject: "Seu carrinho na {store}",
  cartHeading: "Você esqueceu algo",
  cartBody: "Seu carrinho na {store} continua aqui, do jeito que você deixou.",
  cartSubtotal: "Subtotal: {amount}",
  cartReturn: "Voltar ao carrinho",
  cartShippingTax: "Frete e impostos são calculados no checkout.",
  cartWhy: "Você está recebendo este e-mail porque deixou itens no seu carrinho na {store}.",
  cartOnce: "Este é o único lembrete que enviaremos.",
  cartQuestions: "Dúvidas? {email}",
};

const JA: MailStrings = {
  qty: "数量 {count}",
  sku: "SKU {sku}",
  subtotal: "小計",
  discount: "割引",
  shipping: "送料",
  tax: "税",
  total: "合計",
  refunded: "返金額",
  signoff: "— {store}",
  orderQuestionsContact: "ご注文についてのご質問は、このメールに返信するか {email} までご連絡ください。",
  orderQuestionsReply: "ご注文についてのご質問は、このメールに返信してください。",

  confirmSubject: "ご注文 #{id} を承りました — {store}",
  confirmHeading: "ご注文ありがとうございます",
  confirmBody: "ご注文 #{id} を承りました。ご購入内容は以下のとおりです。",
  confirmBodyText: "ご注文 #{id} を承りました。",
  viewOrder: "ご注文を確認する",

  shipSubject: "ご注文 #{id} を発送しました — {store}",
  shipHeadingAll: "ご注文の商品を発送しました",
  shipHeadingPart: "ご注文の一部を発送しました",
  shipBodyAll: "ご注文 #{id} を発送しました。",
  shipBodyPart: "ご注文 #{id} の一部を発送しました。残りは別途お届けします。",
  carrier: "配送業者: {carrier}",
  tracking: "追跡番号: {number}",
  trackShipment: "配送状況を確認する",

  refundSubject: "ご注文 #{id} の返金 {amount} — {store}",
  refundHeading: "返金のお知らせ",
  refundSettled: "{amount} を元のお支払い方法に返金しました。銀行によっては反映まで数日かかる場合があります。",
  refundManual:
    "{store} がこのご注文について {amount} を返金しました。元のお支払いを取り消す形ではなくストアから直接送金されたため、受け取り方法はストアが使用した方法によって異なります。",

  cancelSubject: "ご注文 #{id} はキャンセルされました — {store}",
  cancelHeading: "ご注文はキャンセルされました",
  cancelBody: "ご注文 #{id} はキャンセルされました。",
  cancelReason: "理由: {reason}",
  cancelRefunded: "このご注文について {amount} の返金が記録されました。",
  cancelNotCharged: "このご注文の代金は請求されていません。",

  deliverySubjectOne: "ダウンロードの準備ができました — {store}",
  deliverySubjectMany: "ダウンロードの準備ができました — {store}",
  deliveryHeadingOne: "ダウンロードの準備ができました",
  deliveryHeadingMany: "ダウンロードの準備ができました",
  deliveryBodyOne: "ご注文 #{id} のダウンロードの準備ができました。",
  deliveryBodyMany: "ご注文 #{id} の {count} 件のダウンロードの準備ができました。",
  downloadsUnlimited: "ダウンロード回数無制限",
  downloadsOne: "ダウンロード 1 回",
  downloadsMany: "ダウンロード {count} 回",
  availableUntil: "{date} まで利用可能",
  download: "ダウンロード",
  licenceKeyOne: "ライセンスキー",
  licenceKeyMany: "ライセンスキー",
  keepEmail: "このメールは保管してください。ファイルへのアクセスにはこれらのリンクが必要です。転送しない領収書としてお取り扱いください。",
  keepEmailText: "このメールは保管してください。ファイルへのアクセスにはこれらのリンクが必要です。",
  troubleContact: "ダウンロードできない場合は {email} までご連絡ください。",
  troubleReply: "ダウンロードできない場合は、このメールに返信してください。",
  orderLine: "ご注文 #{id}",

  cartSubject: "{store} のカート",
  cartHeading: "カートに商品が残っています",
  cartBody: "{store} のカートは、そのままの状態で保存されています。",
  cartSubtotal: "小計: {amount}",
  cartReturn: "カートに戻る",
  cartShippingTax: "送料と税はご購入手続きの際に計算されます。",
  cartWhy: "{store} のカートに商品を残されたため、このメールをお送りしています。",
  cartOnce: "このお知らせをお送りするのは一度だけです。",
  cartQuestions: "ご質問: {email}",
};

export const MAIL_CATALOGUES: Readonly<Record<string, MailStrings>> = { en: EN, es: ES, fr: FR, de: DE, it: IT, pt: PT, ja: JA };

/** The wording for a language, or English whole for anything unknown or absent. */
export function mailStrings(lang: string | null | undefined): MailStrings {
  return (lang && MAIL_CATALOGUES[lang]) || EN;
}

/** `{name}` placeholders filled from `vars`; an unknown placeholder stays visible rather than vanishing. */
export function fillMail(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}
