// accesPages.js
// Droits d'accès aux pages : une page n'est affichée que si l'utilisateur a un des rôles listés.
// Le contrôle est fait par RoleRoute (App.tsx) sur l'adresse tapée dans le navigateur, et pas seulement
// dans le menu : un lien caché dans AppSidebar ne suffit pas à protéger une page.
//
// Règles :
// - Refus par défaut : une route absente de ce tableau est refusée (un message est écrit dans la console).
//   Nouvelle page = une ligne ici.
// - Le super administrateur (39) a accès à tout.
// - TOUS = tout utilisateur connecté.
// - Formulaires de création / régularisation / administration : rôles du menu (AppSidebar).
// - Fiches et écrans d'action ouverts par id : rôles du module, alignés sur le backend
//   (middlewares/droitsModules.js, ROLES_MODULES), car plusieurs rôles absents du menu
//   (2, 8, 9, 10, 13, 29, 34, 38) agissent depuis les fiches, les mails ou les notifications.
// - Demandes de stock et fiches de stock : ouvertes, car le demandeur et les responsables d'un stock
//   (propriétaire, sous-propriétaires) y agissent sans rôle ; le backend vérifie chaque fiche
//   (accesDemande, peutGererStock).
//
// Rappel : ce contrôle évite d'afficher un écran interdit. La vraie protection des données reste
// le backend (authentifier, exigerRole, accesModule) : toute route d'API sensible doit y être protégée.

export const ROLE_SUPER_ADMIN = 39;
// Rôles d'administration (5 gestion des profils, 39 super administrateur) : seul un super administrateur
// peut les attribuer ou modifier un compte qui en possède un. Copie de ROLES_ADMIN
// (backend/controllers/Users/usersController.js) — garder les deux identiques.
export const ROLES_ADMIN = [5, ROLE_SUPER_ADMIN];
export const TOUS = "TOUS";

// Rôles par module (copie de backend/middlewares/droitsModules.js — garder les deux identiques)
const LIVRAISON = [1, 2, 6, 8, 9, 10, 13, 14];
const QR = [15, 16, 17, 18, 19, 20, 21, 22];
const DECOM = [23, 24, 25, 26, 29, 35, 36, 37, 38];
const REBUT = [30, 31, 32, 33, 34];
const STOCK = [3, 4, 7, 11, 12];

// Chemin (syntaxe react-router d'App.tsx) -> rôles autorisés
export const ACCES_PAGES = {
  // Dashboards
  "/": TOUS,
  "/sous-dashboard-livraison": [1],
  "/sous-dashboard-remplacement": [1],
  "/sous-dashboard-chargeurs": [1],
  "/sous-dashboard-qrcode": TOUS,
  "/sous-dashboard-mvt-stock": TOUS,
  "/dashboard-parc-tpe": TOUS,

  // Compte de l'utilisateur connecté
  "/user-profil": TOUS,
  "/modifier-mot-de-passe": TOUS,

  // Livraisons et remplacements
  "/form-livraison": [1],
  "/modifier-livraison/:id": [1, 6],
  "/toutes-les-livraisons": TOUS,
  "/formulaire/:id": TOUS,
  "/regularisation-livraison": [1],
  "/nouveau-remplacement": [1],
  "/tous-les-remplacements": TOUS,
  "/remplacement-details/:id": TOUS,
  "/modifier-remplacement/:id": [1, 6],
  "/regularisation-remplacement": [1],

  // QR codes
  "/demande-qr": [15],
  "/toutes-les-demandes-qr": QR,
  "/tous-les-marchands-qr": QR,
  "/demande-qr-details/:id": QR,
  "/modifier-demande-qr/:id": QR,
  "/regularisation-demande-qr": [21],

  // Stock : catalogue et création réservés à gestion_stock (7)
  "/voir-items": [7],
  "/voir-piece/:id": [7],
  "/ajouter-stock": [7],
  "/ajouter-piece": [7],
  "/ajouter-terminal": [7],
  "/modifier-piece/:id": [7],
  "/creer-stock": [7],
  "/voir-stocks": [7],
  // Fiches de stock et mouvements : propriétaires / sous-propriétaires sans rôle (contrôlé par le backend)
  "/entree-sortie-stock": TOUS,
  "/details-stock/:id": TOUS,
  "/details-mouvement/:id": TOUS,

  // Demandes de stock
  "/nouvelle-demande": [3],
  "/nouvelle-demande-terminal": [3],
  "/regularisation-demande": [3],
  // Demandeur, valideur, responsable du stock qui livre, réceptionnaire : contrôlé fiche par fiche (accesDemande)
  "/toutes-les-demandes": TOUS,
  "/demande-details/:id": TOUS,
  "/modifier-demande/:id": [3],
  "/valider-demande/:id": [4],
  "/livraison-demande/:id": [7],

  // Décommissionnement
  "/nouveau-decommissionnement": [23],
  "/regularisation-decom": [23],
  "/tous-les-decommissionnements": DECOM,
  "/decom-details/:id": DECOM,
  "/modifier-decom/:id": DECOM,
  "/verification-decom/:id": DECOM,
  "/validation-decom/:id": DECOM,
  "/validation-transmission-decom/:id": DECOM,
  "/reg-verification-decom/:id": DECOM,
  "/decom-dashboard": DECOM,
  "/livraison-param-decom": [25],
  "/livraisons-param-decom": DECOM,
  "/livraison-param-decom-details/:id": DECOM,
  "/reception-livraison-param-decom/:id": DECOM,

  // Réparation des TPE
  "/mise-en-reparation": [35],
  "/reparation-tpe": [25, 35],
  "/tpe-a-reparer": DECOM,
  "/reparations-tpe": DECOM,
  "/reparation-tpe-details/:id": DECOM,
  "/validation-reparation-tpe/:id": DECOM,
  "/toutes-livraisons-reparation": DECOM,
  "/livraison-reparation-details/:id": DECOM,
  "/update-reparation-tpe/:id": DECOM,
  "/reception-livraison-reparation/:id": DECOM,

  // Rebut
  "/nouveau-rebut": [30, 32],
  "/toutes-les-demandes-rebut": REBUT,
  "/tpe-rebuts": REBUT,
  "/tpe-rebut-details/:id": REBUT,
  "/pieces-rebuts": REBUT,
  "/demande-rebut-details/:id": REBUT,
  "/modifier-rebut/:id": REBUT,
  "/valider-rebut/:id": REBUT,

  // Maintenance et parc TPE
  "/liaison-tpe-pieces": [6],
  "/parc-tpe": [27, 28],
  "/historique-tpe/:id": [27, 28],
  "/manipulation-tpe": [27],

  // Administration
  "/tous-les-utilisateurs": [5],
  "/créer-utilisateur": [5],
  "/modifier-profil/:id": [5],
  "/types-livraison": [14],
  "/ajouter-type-livraison": [14],
  "/modifier-type-livraison/:id": [14],

  // Pages de démonstration du modèle TailAdmin : super administrateur seulement (à supprimer à terme)
  "/profile": [],
  "/calendar": [],
  "/blank": [],
  "/form-elements": [],
  "/basic-tables": [],
  "/alerts": [],
  "/avatars": [],
  "/badge": [],
  "/buttons": [],
  "/images": [],
  "/videos": [],
  "/line-chart": [],
  "/bar-chart": [],
};

// true si un des rôles de l'utilisateur figure dans la règle (le super administrateur passe toujours)
export const aAcces = (roleList, regle) => {
  const roles = Array.isArray(roleList) ? roleList.map(Number) : [];
  if (roles.includes(ROLE_SUPER_ADMIN)) return true;
  if (regle === TOUS) return true;
  if (!Array.isArray(regle)) return false;
  return roles.some((role) => regle.includes(role));
};
