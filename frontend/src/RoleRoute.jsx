import { Outlet, matchPath, useLocation } from "react-router";
import { useAuth } from "./context/AuthContext";
import { ACCES_PAGES, aAcces } from "./accesPages";
import AccesRefuse from "./pages/OtherPage/AccesRefuse";

// Chemins déclarés, du plus précis au moins précis (les segments fixes passent avant ":id")
const CHEMINS = Object.keys(ACCES_PAGES).sort(
  (a, b) => (a.includes(":") ? 1 : 0) - (b.includes(":") ? 1 : 0) || b.length - a.length
);

// Les routes accentuées (/créer-utilisateur) arrivent encodées dans l'adresse (/cr%C3%A9er-utilisateur)
const decoder = (chemin) => {
  try {
    return decodeURI(chemin);
  } catch (e) {
    return chemin;
  }
};

export const regleDuChemin = (pathname) => {
  const chemin = decoder(pathname);
  const trouve = CHEMINS.find((motif) => matchPath({ path: motif, end: true }, chemin));
  return trouve ? ACCES_PAGES[trouve] : undefined;
};

// Contrôle des droits sur la page demandée (adresse tapée, lien, favori…).
// Monté dans App.tsx sous ProtectedRoutes : l'utilisateur est déjà connecté ici.
const RoleRoute = () => {
  const location = useLocation();
  const { user, loading } = useAuth();
  if (loading) return null;

  const regle = regleDuChemin(location.pathname);
  if (regle === undefined) {
    // Route présente dans App.tsx mais pas dans accesPages.js : refusée par défaut
    console.warn(`[accès] Route sans règle dans accesPages.js : ${location.pathname}`);
  }

  return aAcces(user?.roleList, regle) ? <Outlet /> : <AccesRefuse />;
};

export default RoleRoute;
