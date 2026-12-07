/**
 * What a storefront's refusals say to shoppers, per storefront language (D55).
 *
 * A refusal keeps its `code`, its `details` and its HTTP status in every
 * language — those are what a client acts on. Only the sentence a person reads
 * is translated, and only where a person is reading it: the storefront's own
 * routes (`handler` in `lib/api.ts` words a thrown one; a route that builds its
 * own response asks `shopperWords`). The same refusal raised anywhere else —
 * the dashboard, MCP, an agent — stays English, because the English here is
 * the message those callers have always received, **byte for byte**. A unit
 * test holds every catalogue to the same keys and the same `{placeholders}`.
 *
 * What the merchant wrote — a product name, a tier name — arrives as a
 * placeholder and is never translated here. Neither is a reason Stripe gave:
 * it is Stripe's sentence, passed through.
 *
 * Register matches the mail and labels: ES tú, FR vous, DE du, IT tu, PT você,
 * JA polite.
 */

const EN = {
  storeNotFound: "Store not found",
  storePaused: "This store is currently paused",
  purchasesDisabled: "Purchases are disabled on this store",
  notAcceptingOrders: "This store is not currently accepting orders",

  cartNotFound: "Cart not found",
  cartCheckedOut: "This cart has already been checked out",
  cartExpired: "This cart has expired",
  cartLineNotFound: "Cart line not found",
  cartEmpty: "Cart is empty",
  noChanges: "No changes supplied",
  productNotFound: "Product not found",
  productNotForSale: '"{product}" is not for sale',
  variantNotFound: "Variant not found",
  currencyMismatch:
    'This cart is in {cartCurrency}; "{product}" is priced in {productCurrency}. ' +
    "Start a separate cart — Markii will not convert between currencies at checkout.",

  variantGone: "Variant {variant} no longer exists",
  onlyLeft: 'Only {available} left of "{product}" — {requested} requested',
  noStockLocation: '"{product}" has no stock location configured',

  membersOnlyTier: "This product is available to {tier} members. Sign in with a membership, or buy one first.",
  membersOnly: "This product is available to members only.",
  membershipInactiveOne:
    "{products} is available to members only, and your membership is not active. Remove it or renew before checking out.",
  membershipInactiveMany:
    "{products} are available to members only, and your membership is not active. Remove them or renew before checking out.",
  oneSubscriptionOnly:
    "Only one subscription can be bought at a time. Each renews on its own schedule, so they have to be checked out separately.",
  subscriptionAlone: '"{product}" renews automatically and has to be bought on its own. Check out the other items separately.',
  subscriptionQuantity: '"{product}" is a subscription — one per customer, not {quantity}.',

  railNotAccepted: "This store does not accept {rail} payments",
  useSubscriptionCheckout: '"{product}" renews automatically, so it is bought as a subscription.',
  cartHasIssues: "This cart cannot be checked out yet — some items are unavailable or out of stock.",
  shippingNotConfigured:
    "This cart contains items that require shipping, and this store has not configured shipping rates yet.",
  checkoutNotFound: "Checkout session not found",
  checkoutExpired: "This checkout expired and its stock was released",
  checkoutFailed: "This checkout already failed",
  noPaymentAttached: "This checkout has no payment attached.",
  stripeDisconnected: "This store is no longer connected to Stripe.",
  paymentUnverified: "Could not verify the payment: {reason}",
  paymentIncomplete: 'This payment has not completed (Stripe reports "{status}").',
  amountMismatch: "The amount paid does not match this checkout.",
  transactionReused: "This transaction has already been used for an order",
  noWallet: "This store has no receiving wallet configured",
  paymentVerificationFailed: "Payment verification failed: {reason}",

  noRecurringMembership: "This cart has no recurring membership in it. Use /api/checkout/session for a one-off order.",
  renewalsNeedStripeTax: "This store cannot sell auto-renewing memberships yet.",
  signInForMembership: "Sign in to buy a membership — it renews, so it needs an account to belong to.",
  customerNotFound: "Customer not found",
  membershipsUnavailable: "Memberships are not available on this store yet.",
  paymentsNotReady: "This store cannot take payments yet.",
  cardNotConfigured: "Card payments are not fully configured on this platform.",
  membershipLineVanished: "The membership line vanished while pricing the cart.",
  membershipUnpriced: "A membership must have a price before it can be sold as a subscription.",
  addressNeeded: "An address is needed before this membership can be bought.",
  noPaymentConfirmation: "Stripe did not return a way to confirm this payment.",

  signInMemberships: "Sign in to see your memberships",
  signInManageMembership: "Sign in to manage your membership",
  membershipNotFound: "Membership not found",
  membershipOneOff:
    '"{tier}" does not renew — it was a one-off purchase, and it simply ends when its period does. There is nothing to cancel.',
  renewalAlreadyStopped: "This membership was already set to stop renewing.",
  renewalUnavailable: "This membership cannot be cancelled here right now.",
  renewalRefused: "The membership could not be cancelled — the payment provider refused.",
  renewalStoppedUntil: '"{tier}" will not renew. Access continues until {date}.',
  renewalStopped: '"{tier}" will not renew.',
  couldNotCancelRenewal: "Could not cancel renewal.",

  invalidCredentials: "Invalid email or password",
  invalidCredentialsForm: "Invalid email or password.",
  enterValidCredentials: "Enter a valid email address and password.",
  passwordTooShort: "Password must be at least 8 characters",
  passwordTooLong: "Password is too long",
  accountsNotConfigured: "Accounts are not configured for this store",
  signUpIncomplete: "Sign-up did not complete. Try again.",
  tooManyAttemptsOne: "Too many attempts. Try again in 1 minute.",
  tooManyAttemptsMany: "Too many attempts. Try again in {minutes} minutes.",
};

export type ShopperErrorId = keyof typeof EN;
export type ErrorStrings = Record<ShopperErrorId, string>;

const ES: ErrorStrings = {
  storeNotFound: "No se encontró la tienda",
  storePaused: "Esta tienda está en pausa en este momento",
  purchasesDisabled: "Las compras están desactivadas en esta tienda",
  notAcceptingOrders: "Esta tienda no está aceptando pedidos en este momento",

  cartNotFound: "No se encontró el carrito",
  cartCheckedOut: "Este carrito ya se ha pagado",
  cartExpired: "Este carrito ha caducado",
  cartLineNotFound: "No se encontró el artículo del carrito",
  cartEmpty: "El carrito está vacío",
  noChanges: "No se indicó ningún cambio",
  productNotFound: "No se encontró el producto",
  productNotForSale: '"{product}" no está a la venta',
  variantNotFound: "No se encontró la variante",
  currencyMismatch:
    'Este carrito está en {cartCurrency}; "{product}" tiene su precio en {productCurrency}. ' +
    "Empieza otro carrito: Markii no convierte entre monedas al pagar.",

  variantGone: "La variante {variant} ya no existe",
  onlyLeft: 'Solo quedan {available} de "{product}" y has pedido {requested}',
  noStockLocation: '"{product}" no tiene configurada ninguna ubicación de inventario',

  membersOnlyTier: "Este producto está disponible para miembros {tier}. Inicia sesión con una membresía o compra una primero.",
  membersOnly: "Este producto está disponible solo para miembros.",
  membershipInactiveOne:
    "{products} está disponible solo para miembros y tu membresía no está activa. Quítalo o renuévala antes de pagar.",
  membershipInactiveMany:
    "{products} están disponibles solo para miembros y tu membresía no está activa. Quítalos o renuévala antes de pagar.",
  oneSubscriptionOnly:
    "Solo se puede comprar una suscripción a la vez. Cada una se renueva en su propio calendario, así que hay que pagarlas por separado.",
  subscriptionAlone: '"{product}" se renueva automáticamente y debe comprarse por separado. Paga los demás artículos aparte.',
  subscriptionQuantity: '"{product}" es una suscripción: una por cliente, no {quantity}.',

  railNotAccepted: "Esta tienda no acepta pagos con {rail}",
  useSubscriptionCheckout: '"{product}" se renueva automáticamente, así que se compra como suscripción.',
  cartHasIssues: "Todavía no se puede pagar este carrito: algunos artículos no están disponibles o están agotados.",
  shippingNotConfigured:
    "Este carrito contiene artículos que requieren envío y esta tienda aún no ha configurado tarifas de envío.",
  checkoutNotFound: "No se encontró la sesión de pago",
  checkoutExpired: "Este pago caducó y se liberó su inventario",
  checkoutFailed: "Este pago ya falló",
  noPaymentAttached: "Este pago no tiene ningún cobro asociado.",
  stripeDisconnected: "Esta tienda ya no está conectada a Stripe.",
  paymentUnverified: "No se pudo verificar el pago: {reason}",
  paymentIncomplete: 'Este pago no se ha completado (Stripe indica "{status}").',
  amountMismatch: "El importe pagado no coincide con este pago.",
  transactionReused: "Esta transacción ya se usó para un pedido",
  noWallet: "Esta tienda no tiene configurado ningún monedero de cobro",
  paymentVerificationFailed: "Falló la verificación del pago: {reason}",

  noRecurringMembership: "Este carrito no contiene ninguna membresía recurrente. Usa /api/checkout/session para un pedido único.",
  renewalsNeedStripeTax: "Esta tienda todavía no puede vender membresías con renovación automática.",
  signInForMembership: "Inicia sesión para comprar una membresía: se renueva, así que necesita una cuenta a la que pertenecer.",
  customerNotFound: "No se encontró el cliente",
  membershipsUnavailable: "Las membresías aún no están disponibles en esta tienda.",
  paymentsNotReady: "Esta tienda aún no puede aceptar pagos.",
  cardNotConfigured: "Los pagos con tarjeta no están configurados por completo en esta plataforma.",
  membershipLineVanished: "La línea de la membresía desapareció al calcular el precio del carrito.",
  membershipUnpriced: "Una membresía debe tener precio antes de venderse como suscripción.",
  addressNeeded: "Se necesita una dirección antes de poder comprar esta membresía.",
  noPaymentConfirmation: "Stripe no devolvió ninguna forma de confirmar este pago.",

  signInMemberships: "Inicia sesión para ver tus membresías",
  signInManageMembership: "Inicia sesión para gestionar tu membresía",
  membershipNotFound: "No se encontró la membresía",
  membershipOneOff:
    '"{tier}" no se renueva: fue una compra única y termina cuando acaba su periodo. No hay nada que cancelar.',
  renewalAlreadyStopped: "Esta membresía ya estaba configurada para no renovarse.",
  renewalUnavailable: "Ahora mismo no se puede cancelar esta membresía aquí.",
  renewalRefused: "No se pudo cancelar la membresía: el proveedor de pagos lo rechazó.",
  renewalStoppedUntil: '"{tier}" no se renovará. El acceso continúa hasta el {date}.',
  renewalStopped: '"{tier}" no se renovará.',
  couldNotCancelRenewal: "No se pudo cancelar la renovación.",

  invalidCredentials: "Correo electrónico o contraseña no válidos",
  invalidCredentialsForm: "Correo electrónico o contraseña no válidos.",
  enterValidCredentials: "Introduce un correo electrónico y una contraseña válidos.",
  passwordTooShort: "La contraseña debe tener al menos 8 caracteres",
  passwordTooLong: "La contraseña es demasiado larga",
  accountsNotConfigured: "Las cuentas no están configuradas en esta tienda",
  signUpIncomplete: "El registro no se completó. Inténtalo de nuevo.",
  tooManyAttemptsOne: "Demasiados intentos. Inténtalo de nuevo en 1 minuto.",
  tooManyAttemptsMany: "Demasiados intentos. Inténtalo de nuevo en {minutes} minutos.",
};

/**
 * No space before a colon or semicolon here, French usage notwithstanding:
 * `sanitizePublicCopy` collapses whitespace before punctuation on the way out,
 * so a sentence written with one would leave the server without it anyway.
 */
const FR: ErrorStrings = {
  storeNotFound: "Boutique introuvable",
  storePaused: "Cette boutique est actuellement en pause",
  purchasesDisabled: "Les achats sont désactivés sur cette boutique",
  notAcceptingOrders: "Cette boutique n’accepte pas de commandes pour le moment",

  cartNotFound: "Panier introuvable",
  cartCheckedOut: "Ce panier a déjà été réglé",
  cartExpired: "Ce panier a expiré",
  cartLineNotFound: "Article du panier introuvable",
  cartEmpty: "Le panier est vide",
  noChanges: "Aucune modification fournie",
  productNotFound: "Produit introuvable",
  productNotForSale: "« {product} » n’est pas en vente",
  variantNotFound: "Variante introuvable",
  currencyMismatch:
    "Ce panier est en {cartCurrency}, mais « {product} » est vendu en {productCurrency}. " +
    "Commencez un autre panier — Markii ne convertit pas les devises au moment du paiement.",

  variantGone: "La variante {variant} n’existe plus",
  onlyLeft: "Il ne reste que {available} exemplaire(s) de « {product} » — {requested} demandé(s)",
  noStockLocation: "« {product} » n’a aucun emplacement de stock configuré",

  membersOnlyTier: "Ce produit est réservé aux membres {tier}. Connectez-vous avec une adhésion, ou achetez-en une d’abord.",
  membersOnly: "Ce produit est réservé aux membres.",
  membershipInactiveOne:
    "{products} est réservé aux membres, et votre adhésion n’est pas active. Retirez-le ou renouvelez-la avant de passer commande.",
  membershipInactiveMany:
    "{products} sont réservés aux membres, et votre adhésion n’est pas active. Retirez-les ou renouvelez-la avant de passer commande.",
  oneSubscriptionOnly:
    "Un seul abonnement peut être acheté à la fois. Chacun se renouvelle selon son propre calendrier, il faut donc les régler séparément.",
  subscriptionAlone: "« {product} » se renouvelle automatiquement et doit être acheté seul. Réglez les autres articles séparément.",
  subscriptionQuantity: "« {product} » est un abonnement — un par client, pas {quantity}.",

  railNotAccepted: "Cette boutique n’accepte pas les paiements {rail}",
  useSubscriptionCheckout: "« {product} » se renouvelle automatiquement, il s’achète donc comme un abonnement.",
  cartHasIssues: "Ce panier ne peut pas encore être réglé — certains articles sont indisponibles ou en rupture de stock.",
  shippingNotConfigured:
    "Ce panier contient des articles à expédier, et cette boutique n’a pas encore configuré de tarifs d’expédition.",
  checkoutNotFound: "Session de paiement introuvable",
  checkoutExpired: "Ce paiement a expiré et son stock a été libéré",
  checkoutFailed: "Ce paiement a déjà échoué",
  noPaymentAttached: "Aucun paiement n’est associé à cette commande.",
  stripeDisconnected: "Cette boutique n’est plus connectée à Stripe.",
  paymentUnverified: "Impossible de vérifier le paiement ({reason})",
  paymentIncomplete: "Ce paiement n’est pas finalisé (Stripe indique « {status} »).",
  amountMismatch: "Le montant payé ne correspond pas à cette commande.",
  transactionReused: "Cette transaction a déjà servi pour une commande",
  noWallet: "Cette boutique n’a configuré aucun portefeuille de réception",
  paymentVerificationFailed: "La vérification du paiement a échoué ({reason})",

  noRecurringMembership:
    "Ce panier ne contient aucune adhésion récurrente. Utilisez /api/checkout/session pour une commande ponctuelle.",
  renewalsNeedStripeTax: "Cette boutique ne peut pas encore vendre d’adhésions à renouvellement automatique.",
  signInForMembership: "Connectez-vous pour acheter une adhésion — elle se renouvelle, elle doit donc être rattachée à un compte.",
  customerNotFound: "Client introuvable",
  membershipsUnavailable: "Les adhésions ne sont pas encore disponibles sur cette boutique.",
  paymentsNotReady: "Cette boutique ne peut pas encore accepter de paiements.",
  cardNotConfigured: "Les paiements par carte ne sont pas entièrement configurés sur cette plateforme.",
  membershipLineVanished: "La ligne d’adhésion a disparu pendant le calcul du panier.",
  membershipUnpriced: "Une adhésion doit avoir un prix avant d’être vendue comme abonnement.",
  addressNeeded: "Une adresse est nécessaire avant de pouvoir acheter cette adhésion.",
  noPaymentConfirmation: "Stripe n’a renvoyé aucun moyen de confirmer ce paiement.",

  signInMemberships: "Connectez-vous pour voir vos adhésions",
  signInManageMembership: "Connectez-vous pour gérer votre adhésion",
  membershipNotFound: "Adhésion introuvable",
  membershipOneOff:
    "« {tier} » ne se renouvelle pas — c’était un achat ponctuel, qui prend fin avec sa période. Il n’y a rien à annuler.",
  renewalAlreadyStopped: "Le renouvellement de cette adhésion était déjà arrêté.",
  renewalUnavailable: "Cette adhésion ne peut pas être annulée ici pour le moment.",
  renewalRefused: "L’adhésion n’a pas pu être annulée — le prestataire de paiement a refusé.",
  renewalStoppedUntil: "« {tier} » ne sera pas renouvelée. L’accès continue jusqu’au {date}.",
  renewalStopped: "« {tier} » ne sera pas renouvelée.",
  couldNotCancelRenewal: "Impossible d’annuler le renouvellement.",

  invalidCredentials: "E-mail ou mot de passe incorrect",
  invalidCredentialsForm: "E-mail ou mot de passe incorrect.",
  enterValidCredentials: "Saisissez une adresse e-mail et un mot de passe valides.",
  passwordTooShort: "Le mot de passe doit contenir au moins 8 caractères",
  passwordTooLong: "Le mot de passe est trop long",
  accountsNotConfigured: "Les comptes ne sont pas configurés pour cette boutique",
  signUpIncomplete: "L’inscription n’a pas abouti. Réessayez.",
  tooManyAttemptsOne: "Trop de tentatives. Réessayez dans 1 minute.",
  tooManyAttemptsMany: "Trop de tentatives. Réessayez dans {minutes} minutes.",
};

const DE: ErrorStrings = {
  storeNotFound: "Shop nicht gefunden",
  storePaused: "Dieser Shop ist derzeit pausiert",
  purchasesDisabled: "Käufe sind in diesem Shop deaktiviert",
  notAcceptingOrders: "Dieser Shop nimmt derzeit keine Bestellungen an",

  cartNotFound: "Warenkorb nicht gefunden",
  cartCheckedOut: "Dieser Warenkorb wurde bereits bezahlt",
  cartExpired: "Dieser Warenkorb ist abgelaufen",
  cartLineNotFound: "Warenkorbposition nicht gefunden",
  cartEmpty: "Der Warenkorb ist leer",
  noChanges: "Keine Änderungen angegeben",
  productNotFound: "Produkt nicht gefunden",
  productNotForSale: "„{product}“ ist nicht erhältlich",
  variantNotFound: "Variante nicht gefunden",
  currencyMismatch:
    "Dieser Warenkorb ist in {cartCurrency}; „{product}“ hat einen Preis in {productCurrency}. " +
    "Beginne einen separaten Warenkorb – Markii rechnet beim Bezahlen nicht zwischen Währungen um.",

  variantGone: "Variante {variant} existiert nicht mehr",
  onlyLeft: "Nur noch {available} von „{product}“ verfügbar – {requested} angefragt",
  noStockLocation: "Für „{product}“ ist kein Lagerort eingerichtet",

  membersOnlyTier:
    "Dieses Produkt ist für {tier}-Mitglieder verfügbar. Melde dich mit einer Mitgliedschaft an oder kaufe zuerst eine.",
  membersOnly: "Dieses Produkt ist nur für Mitglieder verfügbar.",
  membershipInactiveOne:
    "{products} ist nur für Mitglieder verfügbar, und deine Mitgliedschaft ist nicht aktiv. Entferne es oder verlängere sie, bevor du bezahlst.",
  membershipInactiveMany:
    "{products} sind nur für Mitglieder verfügbar, und deine Mitgliedschaft ist nicht aktiv. Entferne sie oder verlängere deine Mitgliedschaft, bevor du bezahlst.",
  oneSubscriptionOnly:
    "Es kann jeweils nur ein Abo gekauft werden. Jedes verlängert sich nach eigenem Zeitplan, daher müssen sie getrennt bezahlt werden.",
  subscriptionAlone:
    "„{product}“ verlängert sich automatisch und muss einzeln gekauft werden. Bezahle die anderen Artikel separat.",
  subscriptionQuantity: "„{product}“ ist ein Abo – eines pro Kunde, nicht {quantity}.",

  railNotAccepted: "Dieser Shop akzeptiert keine Zahlungen über {rail}",
  useSubscriptionCheckout: "„{product}“ verlängert sich automatisch und wird daher als Abo gekauft.",
  cartHasIssues: "Dieser Warenkorb kann noch nicht bezahlt werden – einige Artikel sind nicht verfügbar oder ausverkauft.",
  shippingNotConfigured:
    "Dieser Warenkorb enthält Artikel, die versendet werden müssen, und dieser Shop hat noch keine Versandkosten eingerichtet.",
  checkoutNotFound: "Bezahlvorgang nicht gefunden",
  checkoutExpired: "Dieser Bezahlvorgang ist abgelaufen und der reservierte Bestand wurde freigegeben",
  checkoutFailed: "Dieser Bezahlvorgang ist bereits fehlgeschlagen",
  noPaymentAttached: "Mit diesem Bezahlvorgang ist keine Zahlung verknüpft.",
  stripeDisconnected: "Dieser Shop ist nicht mehr mit Stripe verbunden.",
  paymentUnverified: "Die Zahlung konnte nicht überprüft werden: {reason}",
  paymentIncomplete: "Diese Zahlung ist nicht abgeschlossen (Stripe meldet „{status}“).",
  amountMismatch: "Der bezahlte Betrag stimmt nicht mit diesem Bezahlvorgang überein.",
  transactionReused: "Diese Transaktion wurde bereits für eine Bestellung verwendet",
  noWallet: "Für diesen Shop ist keine Empfangs-Wallet eingerichtet",
  paymentVerificationFailed: "Die Zahlungsprüfung ist fehlgeschlagen: {reason}",

  noRecurringMembership:
    "Dieser Warenkorb enthält keine wiederkehrende Mitgliedschaft. Nutze /api/checkout/session für eine einmalige Bestellung.",
  renewalsNeedStripeTax: "Dieser Shop kann noch keine sich automatisch verlängernden Mitgliedschaften verkaufen.",
  signInForMembership: "Melde dich an, um eine Mitgliedschaft zu kaufen – sie verlängert sich und braucht daher ein Konto.",
  customerNotFound: "Kunde nicht gefunden",
  membershipsUnavailable: "Mitgliedschaften sind in diesem Shop noch nicht verfügbar.",
  paymentsNotReady: "Dieser Shop kann noch keine Zahlungen annehmen.",
  cardNotConfigured: "Kartenzahlungen sind auf dieser Plattform nicht vollständig eingerichtet.",
  membershipLineVanished: "Die Mitgliedschaftsposition ist beim Berechnen des Warenkorbs verschwunden.",
  membershipUnpriced: "Eine Mitgliedschaft braucht einen Preis, bevor sie als Abo verkauft werden kann.",
  addressNeeded: "Bevor diese Mitgliedschaft gekauft werden kann, wird eine Adresse benötigt.",
  noPaymentConfirmation: "Stripe hat keine Möglichkeit zurückgegeben, diese Zahlung zu bestätigen.",

  signInMemberships: "Melde dich an, um deine Mitgliedschaften zu sehen",
  signInManageMembership: "Melde dich an, um deine Mitgliedschaft zu verwalten",
  membershipNotFound: "Mitgliedschaft nicht gefunden",
  membershipOneOff:
    "„{tier}“ verlängert sich nicht – es war ein einmaliger Kauf und endet mit seinem Zeitraum. Es gibt nichts zu kündigen.",
  renewalAlreadyStopped: "Diese Mitgliedschaft war bereits so eingestellt, dass sie sich nicht verlängert.",
  renewalUnavailable: "Diese Mitgliedschaft kann hier gerade nicht gekündigt werden.",
  renewalRefused: "Die Mitgliedschaft konnte nicht gekündigt werden – der Zahlungsanbieter hat abgelehnt.",
  renewalStoppedUntil: "„{tier}“ verlängert sich nicht. Der Zugang bleibt bis {date} bestehen.",
  renewalStopped: "„{tier}“ verlängert sich nicht.",
  couldNotCancelRenewal: "Die Verlängerung konnte nicht gekündigt werden.",

  invalidCredentials: "E-Mail-Adresse oder Passwort ungültig",
  invalidCredentialsForm: "E-Mail-Adresse oder Passwort ungültig.",
  enterValidCredentials: "Gib eine gültige E-Mail-Adresse und ein Passwort ein.",
  passwordTooShort: "Das Passwort muss mindestens 8 Zeichen lang sein",
  passwordTooLong: "Das Passwort ist zu lang",
  accountsNotConfigured: "Konten sind für diesen Shop nicht eingerichtet",
  signUpIncomplete: "Die Registrierung wurde nicht abgeschlossen. Versuche es erneut.",
  tooManyAttemptsOne: "Zu viele Versuche. Versuche es in 1 Minute erneut.",
  tooManyAttemptsMany: "Zu viele Versuche. Versuche es in {minutes} Minuten erneut.",
};

const IT: ErrorStrings = {
  storeNotFound: "Negozio non trovato",
  storePaused: "Questo negozio è al momento in pausa",
  purchasesDisabled: "Gli acquisti sono disattivati in questo negozio",
  notAcceptingOrders: "Questo negozio al momento non accetta ordini",

  cartNotFound: "Carrello non trovato",
  cartCheckedOut: "Questo carrello è già stato pagato",
  cartExpired: "Questo carrello è scaduto",
  cartLineNotFound: "Articolo del carrello non trovato",
  cartEmpty: "Il carrello è vuoto",
  noChanges: "Nessuna modifica indicata",
  productNotFound: "Prodotto non trovato",
  productNotForSale: "“{product}” non è in vendita",
  variantNotFound: "Variante non trovata",
  currencyMismatch:
    "Questo carrello è in {cartCurrency}; “{product}” ha un prezzo in {productCurrency}. " +
    "Inizia un carrello separato: Markii non converte tra valute al pagamento.",

  variantGone: "La variante {variant} non esiste più",
  onlyLeft: "Ne restano solo {available} di “{product}”, ne hai richiesti {requested}",
  noStockLocation: "“{product}” non ha un magazzino configurato",

  membersOnlyTier: "Questo prodotto è disponibile per i membri {tier}. Accedi con un’iscrizione oppure acquistane una prima.",
  membersOnly: "Questo prodotto è disponibile solo per i membri.",
  membershipInactiveOne:
    "{products} è disponibile solo per i membri e la tua iscrizione non è attiva. Rimuovilo o rinnova l’iscrizione prima di pagare.",
  membershipInactiveMany:
    "{products} sono disponibili solo per i membri e la tua iscrizione non è attiva. Rimuovili o rinnova l’iscrizione prima di pagare.",
  oneSubscriptionOnly:
    "Si può acquistare un solo abbonamento alla volta. Ognuno si rinnova con la propria cadenza, quindi vanno pagati separatamente.",
  subscriptionAlone: "“{product}” si rinnova automaticamente e va acquistato da solo. Paga gli altri articoli separatamente.",
  subscriptionQuantity: "“{product}” è un abbonamento: uno per cliente, non {quantity}.",

  railNotAccepted: "Questo negozio non accetta pagamenti {rail}",
  useSubscriptionCheckout: "“{product}” si rinnova automaticamente, quindi si acquista come abbonamento.",
  cartHasIssues: "Questo carrello non può ancora essere pagato: alcuni articoli non sono disponibili o sono esauriti.",
  shippingNotConfigured:
    "Questo carrello contiene articoli da spedire e questo negozio non ha ancora configurato le tariffe di spedizione.",
  checkoutNotFound: "Sessione di pagamento non trovata",
  checkoutExpired: "Questo pagamento è scaduto e la merce riservata è stata rilasciata",
  checkoutFailed: "Questo pagamento è già fallito",
  noPaymentAttached: "A questo pagamento non è associato alcun addebito.",
  stripeDisconnected: "Questo negozio non è più collegato a Stripe.",
  paymentUnverified: "Impossibile verificare il pagamento: {reason}",
  paymentIncomplete: "Questo pagamento non è stato completato (Stripe indica “{status}”).",
  amountMismatch: "L’importo pagato non corrisponde a questo pagamento.",
  transactionReused: "Questa transazione è già stata usata per un ordine",
  noWallet: "Questo negozio non ha configurato un wallet di ricezione",
  paymentVerificationFailed: "Verifica del pagamento non riuscita: {reason}",

  noRecurringMembership:
    "Questo carrello non contiene un’iscrizione ricorrente. Usa /api/checkout/session per un ordine singolo.",
  renewalsNeedStripeTax: "Questo negozio non può ancora vendere iscrizioni a rinnovo automatico.",
  signInForMembership: "Accedi per acquistare un’iscrizione: si rinnova, quindi deve essere legata a un account.",
  customerNotFound: "Cliente non trovato",
  membershipsUnavailable: "Le iscrizioni non sono ancora disponibili in questo negozio.",
  paymentsNotReady: "Questo negozio non può ancora accettare pagamenti.",
  cardNotConfigured: "I pagamenti con carta non sono completamente configurati su questa piattaforma.",
  membershipLineVanished: "La riga dell’iscrizione è scomparsa durante il calcolo del carrello.",
  membershipUnpriced: "Un’iscrizione deve avere un prezzo prima di poter essere venduta come abbonamento.",
  addressNeeded: "Serve un indirizzo prima di poter acquistare questa iscrizione.",
  noPaymentConfirmation: "Stripe non ha restituito un modo per confermare questo pagamento.",

  signInMemberships: "Accedi per vedere le tue iscrizioni",
  signInManageMembership: "Accedi per gestire la tua iscrizione",
  membershipNotFound: "Iscrizione non trovata",
  membershipOneOff:
    "“{tier}” non si rinnova: è stato un acquisto singolo e termina semplicemente alla fine del suo periodo. Non c’è nulla da annullare.",
  renewalAlreadyStopped: "Il rinnovo di questa iscrizione era già stato interrotto.",
  renewalUnavailable: "Al momento non è possibile annullare questa iscrizione qui.",
  renewalRefused: "Non è stato possibile annullare l’iscrizione: il fornitore di pagamenti l’ha rifiutato.",
  renewalStoppedUntil: "“{tier}” non si rinnoverà. L’accesso resta attivo fino al {date}.",
  renewalStopped: "“{tier}” non si rinnoverà.",
  couldNotCancelRenewal: "Impossibile annullare il rinnovo.",

  invalidCredentials: "Email o password non validi",
  invalidCredentialsForm: "Email o password non validi.",
  enterValidCredentials: "Inserisci un indirizzo email e una password validi.",
  passwordTooShort: "La password deve contenere almeno 8 caratteri",
  passwordTooLong: "La password è troppo lunga",
  accountsNotConfigured: "Gli account non sono configurati per questo negozio",
  signUpIncomplete: "La registrazione non è stata completata. Riprova.",
  tooManyAttemptsOne: "Troppi tentativi. Riprova tra 1 minuto.",
  tooManyAttemptsMany: "Troppi tentativi. Riprova tra {minutes} minuti.",
};

/** "Assinatura" is the storefront's word for a membership; a renewing one is "assinatura recorrente". */
const PT: ErrorStrings = {
  storeNotFound: "Loja não encontrada",
  storePaused: "Esta loja está pausada no momento",
  purchasesDisabled: "As compras estão desativadas nesta loja",
  notAcceptingOrders: "Esta loja não está aceitando pedidos no momento",

  cartNotFound: "Carrinho não encontrado",
  cartCheckedOut: "Este carrinho já foi finalizado",
  cartExpired: "Este carrinho expirou",
  cartLineNotFound: "Item do carrinho não encontrado",
  cartEmpty: "O carrinho está vazio",
  noChanges: "Nenhuma alteração informada",
  productNotFound: "Produto não encontrado",
  productNotForSale: "“{product}” não está à venda",
  variantNotFound: "Variante não encontrada",
  currencyMismatch:
    "Este carrinho está em {cartCurrency}; “{product}” tem preço em {productCurrency}. " +
    "Comece um carrinho separado — a Markii não converte moedas no pagamento.",

  variantGone: "A variante {variant} não existe mais",
  onlyLeft: "Restam apenas {available} de “{product}” — {requested} solicitado(s)",
  noStockLocation: "“{product}” não tem um local de estoque configurado",

  membersOnlyTier: "Este produto está disponível para membros {tier}. Entre com uma assinatura ou compre uma primeiro.",
  membersOnly: "Este produto está disponível apenas para membros.",
  membershipInactiveOne:
    "{products} está disponível apenas para membros, e sua assinatura não está ativa. Remova-o ou renove antes de finalizar a compra.",
  membershipInactiveMany:
    "{products} estão disponíveis apenas para membros, e sua assinatura não está ativa. Remova-os ou renove antes de finalizar a compra.",
  oneSubscriptionOnly:
    "Só é possível comprar uma assinatura recorrente por vez. Cada uma renova no próprio ciclo, por isso precisam ser pagas separadamente.",
  subscriptionAlone: "“{product}” renova automaticamente e precisa ser comprado sozinho. Pague os outros itens separadamente.",
  subscriptionQuantity: "“{product}” é uma assinatura recorrente — uma por cliente, não {quantity}.",

  railNotAccepted: "Esta loja não aceita pagamentos via {rail}",
  useSubscriptionCheckout: "“{product}” renova automaticamente, por isso é comprado como assinatura recorrente.",
  cartHasIssues: "Este carrinho ainda não pode ser finalizado — alguns itens estão indisponíveis ou esgotados.",
  shippingNotConfigured:
    "Este carrinho contém itens que precisam de envio, e esta loja ainda não configurou tarifas de envio.",
  checkoutNotFound: "Sessão de pagamento não encontrada",
  checkoutExpired: "Este pagamento expirou e o estoque reservado foi liberado",
  checkoutFailed: "Este pagamento já falhou",
  noPaymentAttached: "Este pagamento não tem nenhuma cobrança associada.",
  stripeDisconnected: "Esta loja não está mais conectada ao Stripe.",
  paymentUnverified: "Não foi possível verificar o pagamento: {reason}",
  paymentIncomplete: "Este pagamento não foi concluído (o Stripe informa “{status}”).",
  amountMismatch: "O valor pago não corresponde a este pagamento.",
  transactionReused: "Esta transação já foi usada em um pedido",
  noWallet: "Esta loja não tem uma carteira de recebimento configurada",
  paymentVerificationFailed: "A verificação do pagamento falhou: {reason}",

  noRecurringMembership:
    "Este carrinho não contém nenhuma assinatura recorrente. Use /api/checkout/session para um pedido avulso.",
  renewalsNeedStripeTax: "Esta loja ainda não pode vender assinaturas com renovação automática.",
  signInForMembership: "Entre para comprar uma assinatura — ela renova, por isso precisa de uma conta à qual pertencer.",
  customerNotFound: "Cliente não encontrado",
  membershipsUnavailable: "As assinaturas ainda não estão disponíveis nesta loja.",
  paymentsNotReady: "Esta loja ainda não pode receber pagamentos.",
  cardNotConfigured: "Os pagamentos com cartão não estão totalmente configurados nesta plataforma.",
  membershipLineVanished: "A linha da assinatura desapareceu ao calcular o carrinho.",
  membershipUnpriced: "Uma assinatura precisa ter preço antes de ser vendida como recorrente.",
  addressNeeded: "É preciso um endereço antes de comprar esta assinatura.",
  noPaymentConfirmation: "O Stripe não retornou uma forma de confirmar este pagamento.",

  signInMemberships: "Entre para ver suas assinaturas",
  signInManageMembership: "Entre para gerenciar sua assinatura",
  membershipNotFound: "Assinatura não encontrada",
  membershipOneOff:
    "“{tier}” não renova — foi uma compra avulsa e simplesmente termina quando o período acaba. Não há nada para cancelar.",
  renewalAlreadyStopped: "Esta assinatura já estava configurada para não renovar.",
  renewalUnavailable: "Não é possível cancelar esta assinatura aqui no momento.",
  renewalRefused: "Não foi possível cancelar a assinatura — o provedor de pagamento recusou.",
  renewalStoppedUntil: "“{tier}” não será renovada. O acesso continua até {date}.",
  renewalStopped: "“{tier}” não será renovada.",
  couldNotCancelRenewal: "Não foi possível cancelar a renovação.",

  invalidCredentials: "E-mail ou senha inválidos",
  invalidCredentialsForm: "E-mail ou senha inválidos.",
  enterValidCredentials: "Informe um endereço de e-mail e uma senha válidos.",
  passwordTooShort: "A senha deve ter pelo menos 8 caracteres",
  passwordTooLong: "A senha é longa demais",
  accountsNotConfigured: "As contas não estão configuradas para esta loja",
  signUpIncomplete: "O cadastro não foi concluído. Tente novamente.",
  tooManyAttemptsOne: "Muitas tentativas. Tente novamente em 1 minuto.",
  tooManyAttemptsMany: "Muitas tentativas. Tente novamente em {minutes} minutos.",
};

const JA: ErrorStrings = {
  storeNotFound: "ストアが見つかりません",
  storePaused: "このストアは現在一時停止中です",
  purchasesDisabled: "このストアでは購入が無効になっています",
  notAcceptingOrders: "このストアは現在ご注文を受け付けていません",

  cartNotFound: "カートが見つかりません",
  cartCheckedOut: "このカートはすでに決済済みです",
  cartExpired: "このカートの有効期限が切れました",
  cartLineNotFound: "カートの商品が見つかりません",
  cartEmpty: "カートは空です",
  noChanges: "変更内容が指定されていません",
  productNotFound: "商品が見つかりません",
  productNotForSale: "「{product}」は販売されていません",
  variantNotFound: "バリエーションが見つかりません",
  currencyMismatch:
    "このカートは{cartCurrency}建てですが、「{product}」は{productCurrency}建てです。" +
    "別のカートでご購入ください。Markii は決済時に通貨を換算しません。",

  variantGone: "バリエーション {variant} はもう存在しません",
  onlyLeft: "「{product}」の在庫は残り{available}点です(ご希望の数量: {requested})",
  noStockLocation: "「{product}」には在庫の保管場所が設定されていません",

  membersOnlyTier: "この商品は{tier}会員向けです。会員資格でログインするか、先に会員資格をご購入ください。",
  membersOnly: "この商品は会員限定です。",
  membershipInactiveOne:
    "{products}は会員限定ですが、会員資格が有効ではありません。決済の前にカートから削除するか、会員資格を更新してください。",
  membershipInactiveMany:
    "{products}は会員限定ですが、会員資格が有効ではありません。決済の前にカートから削除するか、会員資格を更新してください。",
  oneSubscriptionOnly:
    "一度に購入できるサブスクリプションは1つだけです。それぞれ独自のスケジュールで更新されるため、別々に決済してください。",
  subscriptionAlone: "「{product}」は自動更新のため、単独でご購入いただく必要があります。ほかの商品は別に決済してください。",
  subscriptionQuantity: "「{product}」はサブスクリプションです。お一人様1つまでで、{quantity}つはご購入いただけません。",

  railNotAccepted: "このストアでは {rail} での支払いを受け付けていません",
  useSubscriptionCheckout: "「{product}」は自動更新のため、サブスクリプションとしてご購入いただきます。",
  cartHasIssues: "このカートはまだ決済できません。購入できない商品や在庫切れの商品があります。",
  shippingNotConfigured: "このカートには配送が必要な商品が含まれていますが、このストアはまだ送料を設定していません。",
  checkoutNotFound: "決済セッションが見つかりません",
  checkoutExpired: "この決済は期限切れとなり、確保していた在庫は解放されました",
  checkoutFailed: "この決済はすでに失敗しています",
  noPaymentAttached: "この決済には支払いが関連付けられていません。",
  stripeDisconnected: "このストアは Stripe との接続が解除されています。",
  paymentUnverified: "支払いを確認できませんでした: {reason}",
  paymentIncomplete: "この支払いは完了していません(Stripe のステータス: 「{status}」)。",
  amountMismatch: "お支払い金額がこの決済と一致しません。",
  transactionReused: "この取引はすでに別の注文に使用されています",
  noWallet: "このストアには受け取り用ウォレットが設定されていません",
  paymentVerificationFailed: "支払いの検証に失敗しました: {reason}",

  noRecurringMembership: "このカートには定期更新の会員資格が含まれていません。単発の注文には /api/checkout/session をご利用ください。",
  renewalsNeedStripeTax: "このストアはまだ自動更新の会員資格を販売できません。",
  signInForMembership: "会員資格を購入するにはログインしてください。自動更新されるため、アカウントへの紐付けが必要です。",
  customerNotFound: "お客様情報が見つかりません",
  membershipsUnavailable: "このストアではまだ会員資格をご利用いただけません。",
  paymentsNotReady: "このストアはまだ支払いを受け付けられません。",
  cardNotConfigured: "このプラットフォームではカード決済の設定が完了していません。",
  membershipLineVanished: "カートの金額計算中に会員資格の明細が見つからなくなりました。",
  membershipUnpriced: "会員資格をサブスクリプションとして販売するには価格の設定が必要です。",
  addressNeeded: "この会員資格を購入するには住所が必要です。",
  noPaymentConfirmation: "Stripe から支払いを確認する手段が返されませんでした。",

  signInMemberships: "会員資格を確認するにはログインしてください",
  signInManageMembership: "会員資格を管理するにはログインしてください",
  membershipNotFound: "会員資格が見つかりません",
  membershipOneOff: "「{tier}」は自動更新されません。単発のご購入のため、期間の終了とともに終了します。解約の手続きは不要です。",
  renewalAlreadyStopped: "この会員資格はすでに自動更新が停止されています。",
  renewalUnavailable: "現在、ここではこの会員資格を解約できません。",
  renewalRefused: "会員資格を解約できませんでした。決済サービスに拒否されました。",
  renewalStoppedUntil: "「{tier}」は更新されません。{date}までご利用いただけます。",
  renewalStopped: "「{tier}」は更新されません。",
  couldNotCancelRenewal: "自動更新を停止できませんでした。",

  invalidCredentials: "メールアドレスまたはパスワードが正しくありません",
  invalidCredentialsForm: "メールアドレスまたはパスワードが正しくありません。",
  enterValidCredentials: "有効なメールアドレスとパスワードを入力してください。",
  passwordTooShort: "パスワードは8文字以上にしてください",
  passwordTooLong: "パスワードが長すぎます",
  accountsNotConfigured: "このストアではアカウント機能が設定されていません",
  signUpIncomplete: "登録が完了しませんでした。もう一度お試しください。",
  tooManyAttemptsOne: "試行回数が多すぎます。1分後にもう一度お試しください。",
  tooManyAttemptsMany: "試行回数が多すぎます。{minutes}分後にもう一度お試しください。",
};

export const ERROR_CATALOGUES: Readonly<Record<string, ErrorStrings>> = {
  en: EN,
  es: ES,
  fr: FR,
  de: DE,
  it: IT,
  pt: PT,
  ja: JA,
};

export type ErrorVars = Record<string, string | number>;

/** What a refusal is, so it can be re-worded later in the shopper's language. */
export type ShopperWording = { id: ShopperErrorId; vars: ErrorVars };

/**
 * The sentence for `id` in `lang`, or in English for anything unknown or
 * absent. An unknown placeholder stays visible rather than vanishing.
 */
export function shopperErrorText(id: ShopperErrorId, vars: ErrorVars = {}, lang?: string | null): string {
  const template = ((lang && ERROR_CATALOGUES[lang]) || EN)[id] ?? EN[id];
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}
