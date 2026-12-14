import { useState } from "react";
import { ProgressSpinner } from "primereact/progressspinner";
import Swal from "sweetalert2";

// Bouton d'export Excel d'une liste filtrée.
// - exporter : fonction async qui renvoie le fichier (Blob) généré par l'API
// - prefixe : début du nom de fichier (ex. "demandes_rebut" -> demandes_rebut_2026-12-14_09h31.xlsx)
// - nombre : nombre de lignes de la liste filtrée (bouton désactivé à 0)
const horodatage = () => {
    const d = new Date();
    const deux = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}_${deux(d.getHours())}h${deux(d.getMinutes())}`;
};

// Avec responseType "blob", l'erreur renvoyée par l'API est elle-même un Blob contenant le JSON { message }
const messageErreur = async (error) => {
    try {
        if (error instanceof Blob) {
            const texte = await error.text();
            return JSON.parse(texte)?.message;
        }
        return error?.message;
    } catch (e) {
        return null;
    }
};

export default function BoutonExportExcel({ exporter, prefixe, nombre = 0, libelle = "Exporter" }) {
    const [loading, setLoading] = useState(false);

    const handleExport = async () => {
        if (nombre === 0) {
            Swal.fire({ title: "Attention", text: "Aucune ligne à exporter", icon: "warning" });
            return;
        }
        try {
            setLoading(true);
            const fichier = await exporter();
            const url = window.URL.createObjectURL(new Blob([fichier]));
            const a = document.createElement("a");
            a.href = url;
            a.download = `${prefixe}_${horodatage()}.xlsx`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
        } catch (error) {
            console.log(error);
            Swal.fire({
                title: "Attention",
                text: (await messageErreur(error)) || "Une erreur s'est produite lors de l'export",
                icon: "warning",
            });
        } finally {
            setLoading(false);
        }
    };

    if (loading) {
        return (
            <span className="flex items-center justify-center h-8 px-3">
                <ProgressSpinner style={{ width: "20px", height: "20px" }} strokeWidth="8" animationDuration=".5s" />
            </span>
        );
    }

    return (
        <button
            type="button"
            onClick={handleExport}
            disabled={nombre === 0}
            title={`Exporter les ${nombre} ligne(s) de la liste filtrée (Excel)`}
            className="flex items-center gap-2 h-8 px-3 border rounded-full text-xs font-medium hover:text-white hover:bg-gray-dark hover:border-black transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-current"
        >
            <i className="pi pi-download"></i>
            <span>{libelle}</span>
        </button>
    );
}
