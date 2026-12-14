// utils/exportExcel.js
// Outils partagés pour les exports Excel des listes (ExcelJS).
// Un export = un classeur, une ou plusieurs feuilles décrites par leurs colonnes :
//   ajouterFeuille(classeur, "Livraisons", [
//       { entete: "ID", cle: "id", type: "nombre" },
//       { entete: "Date livraison", cle: "date_livraison", type: "date" },
//   ], lignes)
// Types : texte (défaut), nombre, date (jj/mm/aaaa), dateheure (jj/mm/aaaa hh:mm).
// alignement : "center" pour centrer une colonne (ex. colonnes OK / NOK des pièces).
const ExcelJS = require("exceljs");

// Nombre maximum de lignes demandées en un export (taille de la requête et temps de génération)
const MAX_IDS_EXPORT = 20000;

const FORMATS = {
    date: "dd/mm/yyyy",
    dateheure: "dd/mm/yyyy hh:mm",
};

const BORDURE = {
    top: { style: "thin" },
    left: { style: "thin" },
    bottom: { style: "thin" },
    right: { style: "thin" },
};

// Liste d'identifiants envoyée par l'écran (liste filtrée) : entiers, sans doublon, ordre conservé
const lireIds = (valeur) => {
    let liste = valeur;
    if (typeof liste === "string") {
        try {
            liste = JSON.parse(liste);
        } catch (e) {
            return { erreur: "Liste d'identifiants invalide." };
        }
    }
    if (!Array.isArray(liste) || liste.length === 0) {
        return { erreur: "Aucune ligne à exporter." };
    }
    const ids = [...new Set(liste.map((v) => parseInt(v)).filter((v) => Number.isInteger(v) && v > 0))];
    if (ids.length === 0) {
        return { erreur: "Aucune ligne à exporter." };
    }
    if (ids.length > MAX_IDS_EXPORT) {
        return { erreur: `Export limité à ${MAX_IDS_EXPORT} lignes. Affinez les filtres.` };
    }
    return { ids };
};

// Remet les enregistrements dans l'ordre de la liste affichée à l'écran
const trierSelonIds = (enregistrements, ids, cle = "id") => {
    const parId = new Map(enregistrements.map((e) => [e[cle], e]));
    return ids.map((id) => parId.get(id)).filter(Boolean);
};

// Liste JSON stockée en LongText (liste_sn, liste_rebut...) ; [] si vide ou illisible
const parseListe = (valeur) => {
    if (!valeur) return [];
    if (Array.isArray(valeur)) return valeur;
    try {
        const liste = JSON.parse(valeur);
        return Array.isArray(liste) ? liste : [];
    } catch (e) {
        return [];
    }
};

// S/N d'un élément de liste, quel que soit le nom du champ selon le module
const snDe = (item) => String(item?.sn ?? item?.serial_number ?? item?.terminalSN ?? "").trim();

const versDate = (valeur) => {
    if (!valeur) return null;
    const date = valeur instanceof Date ? valeur : new Date(valeur);
    return Number.isNaN(date.valueOf()) ? null : date;
};

const valeurCellule = (valeur, type) => {
    if (valeur === undefined || valeur === null || valeur === "") return null;
    if (type === "date" || type === "dateheure") return versDate(valeur);
    if (type === "nombre") {
        const nombre = Number(valeur);
        return Number.isFinite(nombre) ? nombre : String(valeur);
    }
    if (Array.isArray(valeur)) return valeur.join(", ");
    return String(valeur);
};

const creerClasseur = () => {
    const classeur = new ExcelJS.Workbook();
    classeur.creator = "SYSLIS";
    classeur.created = new Date();
    return classeur;
};

// Feuille avec ligne d'en-tête figée, filtres automatiques et largeurs ajustées au contenu
const ajouterFeuille = (classeur, nom, colonnes, lignes) => {
    // Excel : 31 caractères maximum, pas de : \ / ? * [ ]
    const nomFeuille = String(nom).replace(/[:\\/?*[\]]/g, " ").slice(0, 31);
    const feuille = classeur.addWorksheet(nomFeuille, {
        views: [{ state: "frozen", ySplit: 1 }],
    });

    feuille.columns = colonnes.map((c) => ({ key: c.cle, header: c.entete }));

    const entete = feuille.getRow(1);
    entete.eachCell((cellule) => {
        cellule.font = { bold: true };
        cellule.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
        cellule.border = BORDURE;
        cellule.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    });

    lignes.forEach((ligne) => {
        const valeurs = {};
        colonnes.forEach((c) => {
            valeurs[c.cle] = valeurCellule(ligne[c.cle], c.type);
        });
        feuille.addRow(valeurs);
    });

    colonnes.forEach((c, index) => {
        const colonne = feuille.getColumn(index + 1);
        if (FORMATS[c.type]) colonne.numFmt = FORMATS[c.type];
        if (c.alignement) {
            colonne.eachCell({ includeEmpty: false }, (cellule, numeroLigne) => {
                if (numeroLigne > 1) cellule.alignment = { horizontal: c.alignement };
            });
        }
        // Largeur : en-tête ou plus longue valeur, entre 8 et 60 caractères
        // En-tête en gras : un peu plus large que son nombre de caractères
        let largeur = Math.ceil(String(c.entete).length * 1.15);
        if (c.type === "date") largeur = Math.max(largeur, 11);
        else if (c.type === "dateheure") largeur = Math.max(largeur, 16);
        else {
            colonne.eachCell({ includeEmpty: false }, (cellule, numeroLigne) => {
                if (numeroLigne === 1) return;
                const texte = cellule.value === null || cellule.value === undefined ? "" : String(cellule.value);
                largeur = Math.max(largeur, texte.length);
            });
        }
        colonne.width = c.largeur || Math.min(Math.max(largeur + 2, 8), 60);
    });

    if (colonnes.length > 0) {
        feuille.autoFilter = {
            from: { row: 1, column: 1 },
            to: { row: Math.max(lignes.length + 1, 1), column: colonnes.length },
        };
    }
    return feuille;
};

const horodatage = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, (c) => (c === "T" ? "_" : c === ":" ? "h" : "-"));

const envoyerClasseur = async (res, classeur, prefixe) => {
    const buffer = await classeur.xlsx.writeBuffer();
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${prefixe}_${horodatage()}.xlsx"`);
    res.send(Buffer.from(buffer));
};

const ouiNon = (valeur) => (valeur ? "Oui" : "Non");

module.exports = {
    MAX_IDS_EXPORT,
    lireIds,
    trierSelonIds,
    parseListe,
    snDe,
    creerClasseur,
    ajouterFeuille,
    envoyerClasseur,
    ouiNon,
};
