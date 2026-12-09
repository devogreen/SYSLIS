import { Link } from "react-router";
import PageMeta from "../../components/common/PageMeta";

// Affichée à la place d'une page quand l'utilisateur n'a pas le rôle requis (voir RoleRoute / accesPages.js)
export default function AccesRefuse() {
  return (
    <>
      <PageMeta title="Accès refusé | SYSLIS" description="Vous n'avez pas les droits pour cette page." />
      <div className="flex flex-col items-center justify-center min-h-[60vh] p-6 text-center">
        <p className="text-6xl font-bold text-gray-300 dark:text-gray-700">403</p>
        <h1 className="mt-4 text-xl font-semibold text-gray-800 dark:text-white/90">Accès refusé</h1>
        <p className="mt-3 max-w-md text-sm text-gray-600 dark:text-gray-400">
          Vous n'avez pas les droits nécessaires pour consulter cette page. Si vous pensez que c'est une erreur,
          contactez un administrateur pour faire ajouter le rôle correspondant à votre compte.
        </p>
        <Link
          to="/"
          className="mt-8 inline-flex items-center justify-center rounded-lg bg-brand-500 px-5 py-3 text-sm font-medium text-white shadow-theme-xs hover:bg-brand-600"
        >
          Retour au tableau de bord
        </Link>
      </div>
    </>
  );
}
