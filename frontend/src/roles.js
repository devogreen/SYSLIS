// roles.js
// Identifiants de la table `roles` et contrôle commun des rôles dans les écrans.
// Copie de R (backend/middlewares/droitsActions.js) — garder les deux identiques.
//
// Règles :
// - Toujours tester un rôle par son id (R.XXX), jamais par son nom (roles.nom_role) : un renommage en base
//   ne doit rien casser.
// - Les rôles de l'utilisateur connecté viennent de la session (useAuth().user.roleList), pas d'un appel
//   à getUserRoles.
// - Le super administrateur (39) passe toujours, comme côté API (role(...) dans droitsActions.js).
//
// Étape suivante prévue : remplacer aUnRole(roles, R.X) par une permission (voir doc « inventaire-roles-permissions »).
import { ROLE_SUPER_ADMIN } from "./accesPages";

export const R = Object.freeze({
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

// Liste d'ids de rôles normalisée (nombres)
const normaliser = (roleList) => (Array.isArray(roleList) ? roleList.map(Number) : []);

export const estSuperAdmin = (roleList) => normaliser(roleList).includes(ROLE_SUPER_ADMIN);

// true si l'utilisateur a un des rôles donnés ; le super administrateur passe toujours.
// Sans rôle demandé : false (sauf super administrateur).
export const aUnRole = (roleList, ...ids) => {
  const roles = normaliser(roleList);
  if (roles.includes(ROLE_SUPER_ADMIN)) return true;
  return ids.some((id) => id != null && roles.includes(Number(id)));
};
