// middlewares/droitsActions.js
// Droits sur les ACTIONS (routes qui créent, modifient, valident, livrent, réceptionnent…).
// Complète droitsModules.js (lecture d'une fiche par id) : ici on vérifie que l'utilisateur
// connecté a le rôle de l'étape qu'il veut réaliser, quel que soit l'écran d'où vient l'appel.
//
// Règles :
// - role(...ids) : l'utilisateur doit avoir un de ces rôles ; le super administrateur (39) passe toujours.
// - role() sans argument : super administrateur seulement.
// - Le contrôle est placé AVANT multer sur les routes avec fichiers : un utilisateur refusé n'envoie rien.
// - Les contrôles plus fins déjà présents dans les contrôleurs (propriétaire d'un stock, créateur
//   d'une demande, rôle vérifié en base…) restent en place : ils s'ajoutent à celui-ci.
// - Les rôles retenus pour chaque route sont ceux qui affichent le bouton ou le formulaire correspondant
//   dans le frontend (voir accesPages.js côté front et la doc projet « acces-api-roles »).
const { exigerRole, ROLE_SUPER_ADMIN } = require("./authMiddleware");

// Table `roles` (voir le chapitre « Rôles » du guide utilisateur)
const R = Object.freeze({
  LIVRAISON: 1,
  RECEPTION: 2,
  DEMANDE: 3,
  VALIDATION: 4,
  GESTION_COMPTES: 5,
  MODIFICATION: 6,
  GESTION_STOCK: 7,
  RECEPTION_COMMERCIALE: 8,
  RECEPTION_SUPPORT: 9,
  RECEPTION_MAINTENANCE: 10,
  VOIR_DEMANDE: 11,
  RECEPTION_PIECE: 12,
  SUPERVISION_LIVRAISONS: 13,
  GESTION_LIVRAISONS: 14,
  DEMANDE_QR: 15,
  GENERATEUR_QR: 16,
  IMPRESSION_QR: 17,
  LIVRAISON_QR: 18,
  RECEPTION_QR: 19,
  TELECHARGER_QR: 20,
  ADMIN_QR: 21,
  SUPERVISION_QR: 22,
  DECOM: 23,
  RECEPTION_DECOM: 24,
  VERIFICATION_DECOM: 25,
  SUPERVISION_DECOM: 26,
  GESTION_TPE: 27,
  SUPERVISION_TPE: 28,
  CLOTURE_DECOM: 29,
  DEMANDE_REBUT: 30,
  VALIDATION_REBUT: 31,
  GESTION_REBUT: 32,
  SUPERVISION_REBUT: 33,
  ADMIN_REBUT: 34,
  REPARATION: 35,
  RECEPTION_REPARATION: 36,
  SUPERVISION_REPARATION: 37,
  VALIDATION_DECOM: 38,
  SUPER_ADMIN: ROLE_SUPER_ADMIN,
});

// Réception d'une livraison / d'un remplacement : rôle réception générique ou rôle du service destinataire
const RECEPTEURS_LIVRAISON = [R.RECEPTION, R.RECEPTION_COMMERCIALE, R.RECEPTION_SUPPORT, R.RECEPTION_MAINTENANCE];

const role = (...ids) => exigerRole(...ids, ROLE_SUPER_ADMIN);

module.exports = { R, RECEPTEURS_LIVRAISON, role };
