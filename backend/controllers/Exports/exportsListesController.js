// controllers/Exports/exportsListesController.js
// Exports Excel des listes rebut / réparation / livraisons param.
// Chaque export reçoit { ids } : les identifiants de la liste filtrée à l'écran (dans l'ordre affiché).
// Classeur : feuille 1 = une ligne par élément de la liste, feuille 2 = le détail (une ligne par TPE ou par pièce).
// Accès : tout utilisateur connecté (comme les listes elles-mêmes).
// Pièces : une colonne par pièce (nom en majuscules), comme l'export des décoms (exportAllDecomToExcel) :
// toutes les pièces actives de type PIECE + celles présentes dans les données exportées.
// Valeurs : OK (fonctionnelle / récupérée), NOK (défectueuse), RÉPARÉE, UTILISÉE, EN STOCK, vide = non concernée.
const prisma = require("../../prisma/client");
const {
    lireIds, trierSelonIds, parseListe, snDe, creerClasseur, ajouterFeuille, envoyerClasseur, ouiNon,
} = require("../../utils/exportExcel");

// ---------- Libellés (identiques aux listes) ----------
const STATUTS_DEMANDE_REBUT = { en_cours: "en cours", valide: "validée", retourne: "retournée", refuse: "refusée", clos: "clos" };
const ETATS_PIECE_REBUT = { fonctionnel: "fonctionnelle", defectueux: "défectueuse", utilise: "utilisée", en_stock: "en stock" };
const ETATS_A_REPARER = { defectueux: "à réparer", repare: "réparé" };
const STATUTS_LOT_REPARATION = { en_reparation: "en réparation", valide: "validé", livre: "livré", annule: "annulé" };
const STATUTS_LIVRAISON_REPARATION = { en_cours: "en cours", livre: "livré", retourne: "retournée", annule: "annulé", clos: "clos" };
const STATUTS_LIVRAISON_PARAM = { en_cours: "en cours", livre: "livré", clos: "clos", annule: "annulé" };

const CODES_PIECE_REBUT = { fonctionnel: "OK", defectueux: "NOK", utilise: "UTILISÉE", en_stock: "EN STOCK" };
const CODES_PIECE_A_REPARER = { defectueux: "NOK", repare: "RÉPARÉE" };
const CODE_PIECE_REPAREE = "RÉPARÉE";

const libelle = (table, valeur) => table[valeur] || valeur || "";

// ---------- Outils ----------
const derniere = (liste, type) => (Array.isArray(liste) ? liste.filter((e) => !type || e.type === type).at(-1) : undefined);

// Noms des modèles et des pièces (petites tables : chargées une fois par export)
const chargerReferentiels = async () => {
    const [modeles, pieces] = await Promise.all([
        prisma.model_piece.findMany({ select: { id_model: true, nom_model: true } }),
        prisma.items.findMany({
            select: { id_piece: true, nom_piece: true, type: true, is_deleted: true },
            orderBy: { id_piece: "asc" },
        }),
    ]);
    const nomModele = new Map(modeles.map((m) => [m.id_model, m.nom_model]));
    const nomPiece = new Map(pieces.map((p) => [p.id_piece, p.nom_piece]));
    return {
        pieces,
        modele: (id) => nomModele.get(parseInt(id)) || "",
        piece: (id) => nomPiece.get(parseInt(id)) || "",
    };
};

// Identifiant d'une pièce : id simple ("11", 11) ou objet { piece_id } / { id_piece }
const idPiece = (p) => parseInt(p && typeof p === "object" ? (p.piece_id ?? p.id_piece) : p);

// Colonnes pièces : pièces actives de type PIECE + pièces présentes dans les données (même supprimées)
const colonnesPieces = (ref, idsUtilises) => {
    const utilises = new Set([...idsUtilises].map(idPiece).filter(Number.isInteger));
    return ref.pieces
        .filter((p) => (p.type === "PIECE" && !p.is_deleted) || utilises.has(p.id_piece))
        .map((p) => ({
            entete: String(p.nom_piece || `Pièce ${p.id_piece}`).toUpperCase(),
            cle: `piece_${p.id_piece}`,
            alignement: "center",
        }));
};

// Valeurs des colonnes pièces d'une ligne : [[idPiece, "OK"], ...] -> { piece_10: "OK", ... }
const valeursPieces = (paires) => {
    const valeurs = {};
    paires.forEach(([id, valeur]) => {
        const n = idPiece(id);
        if (Number.isInteger(n)) valeurs[`piece_${n}`] = valeur;
    });
    return valeurs;
};

// Modèle au parc de chaque S/N (fait foi) : Map serial -> nom du modèle
const modelesAuParc = async (serials) => {
    const liste = [...new Set(serials.filter(Boolean))];
    if (liste.length === 0) return new Map();
    const tpes = await prisma.parc_tpe.findMany({
        where: { serial_number: { in: liste } },
        select: { serial_number: true, model_piece: { select: { nom_model: true } } },
    });
    return new Map(tpes.map((t) => [t.serial_number, t.model_piece?.nom_model || ""]));
};

// Modèle d'un élément de liste : parc, sinon modèle enregistré dans la liste (id ou nom)
const modeleElement = (item, parc, ref) => {
    const sn = snDe(item);
    if (parc.get(sn)) return parc.get(sn);
    const modele = item?.modele ?? item?.model_id;
    if (modele === undefined || modele === null || modele === "") return "";
    return ref.modele(modele) || String(modele);
};

const repondreErreur = (res, nomExport, error) => {
    console.error(`Erreur lors de l'export ${nomExport} :`, error);
    res.status(500).json({ message: `Erreur lors de l'export ${nomExport}` });
};

const journaliser = (req, nomExport, nombre) => {
    console.log(`Export ${nomExport} (${nombre} ligne(s)) par l'utilisateur ${req.user?.id_user}`);
};

// ======================================================================
// 1. Demandes de mise au rebut — /toutes-les-demandes-rebut
// ======================================================================
const exportDemandesRebut = async (req, res) => {
    try {
        const { ids, erreur } = lireIds(req.body?.ids);
        if (erreur) return res.status(400).json({ message: erreur });

        const demandes = trierSelonIds(await prisma.demande_rebut.findMany({
            where: { id: { in: ids } },
            include: {
                forms: true,
                validation_rebut: { include: { forms: true }, orderBy: { id: "asc" } },
            },
        }), ids);

        const ref = await chargerReferentiels();
        const listes = demandes.map((d) => parseListe(d.liste_rebut));
        const parc = await modelesAuParc(listes.flat().map(snDe));

        const lignesDemandes = [];
        const lignesTpe = [];
        const piecesUtilisees = new Set();
        demandes.forEach((demande, index) => {
            const validation = derniere(demande.validation_rebut, "validation");
            const cloture = derniere(demande.validation_rebut, "cloture");
            // Liste retenue : clôture si elle existe, sinon dernière validation
            const decision = cloture || validation;
            const snRetenus = decision ? new Set(parseListe(decision.liste_rebut).map(snDe)) : null;

            lignesDemandes.push({
                id: demande.id,
                statut: libelle(STATUTS_DEMANDE_REBUT, demande.statut),
                reg: ouiNon(demande.forms?.is_reg),
                quantite: demande.quantite,
                quantite_validee: validation?.quantite,
                demandeur: demande.forms?.nom_user,
                date_demande: demande.forms?.created_at,
                date_maj: demande.forms?.last_modified_at,
                date_validation: validation?.forms?.last_modified_at,
                date_cloture: cloture?.forms?.last_modified_at,
                commentaire: demande.forms?.commentaire,
            });

            listes[index].forEach((item) => {
                const sn = snDe(item);
                const recuperees = Array.isArray(item.pieces_recuperees) ? item.pieces_recuperees : [];
                const defectueuses = Array.isArray(item.pieces_defectueuses) ? item.pieces_defectueuses : [];
                [...recuperees, ...defectueuses].forEach((p) => piecesUtilisees.add(p));
                lignesTpe.push({
                    demande_id: demande.id,
                    statut: libelle(STATUTS_DEMANDE_REBUT, demande.statut),
                    sn,
                    modele: modeleElement(item, parc, ref),
                    point_marchand: item.pointMarchand ?? item.point_marchand,
                    etat_tpe: item.etatTpe ?? item.etat,
                    retenu: snRetenus ? ouiNon(snRetenus.has(sn)) : "En attente",
                    date_demande: demande.forms?.created_at,
                    date_validation: validation?.forms?.last_modified_at,
                    date_cloture: cloture?.forms?.last_modified_at,
                    ...valeursPieces([
                        ...recuperees.map((p) => [p, "OK"]),
                        ...defectueuses.map((p) => [p, "NOK"]),
                    ]),
                });
            });
        });

        const classeur = creerClasseur();
        ajouterFeuille(classeur, "Demandes", [
            { entete: "ID", cle: "id", type: "nombre" },
            { entete: "Statut", cle: "statut" },
            { entete: "Régularisation", cle: "reg" },
            { entete: "Quantité demandée", cle: "quantite", type: "nombre" },
            { entete: "Quantité validée", cle: "quantite_validee", type: "nombre" },
            { entete: "Demandeur", cle: "demandeur" },
            { entete: "Date demande", cle: "date_demande", type: "date" },
            { entete: "Dernière mise à jour", cle: "date_maj", type: "date" },
            { entete: "Date validation", cle: "date_validation", type: "date" },
            { entete: "Date clôture", cle: "date_cloture", type: "date" },
            { entete: "Commentaire", cle: "commentaire" },
        ], lignesDemandes);
        ajouterFeuille(classeur, "TPE", [
            { entete: "Demande", cle: "demande_id", type: "nombre" },
            { entete: "Statut demande", cle: "statut" },
            { entete: "S/N", cle: "sn" },
            { entete: "Modèle", cle: "modele" },
            { entete: "Point marchand", cle: "point_marchand" },
            { entete: "État TPE", cle: "etat_tpe" },
            { entete: "Validé", cle: "retenu" },
            { entete: "Date demande", cle: "date_demande", type: "date" },
            { entete: "Date validation", cle: "date_validation", type: "date" },
            { entete: "Date clôture", cle: "date_cloture", type: "date" },
            ...colonnesPieces(ref, piecesUtilisees),
        ], lignesTpe);

        journaliser(req, "des demandes de rebut", demandes.length);
        await envoyerClasseur(res, classeur, "demandes_rebut");
    } catch (error) {
        repondreErreur(res, "des demandes de rebut", error);
    }
};

// ======================================================================
// 2. TPE au rebut — /tpe-rebuts
// ======================================================================
const exportTpeRebuts = async (req, res) => {
    try {
        const { ids, erreur } = lireIds(req.body?.ids);
        if (erreur) return res.status(400).json({ message: erreur });

        const tpes = trierSelonIds(await prisma.parc_tpe.findMany({
            where: { id: { in: ids } },
            include: {
                model_piece: true,
                statut_tpe: true,
                sn_rebut: {
                    select: { rebut_id: true, decom_id: true, point_marchand: true, last_modified_at: true },
                    orderBy: { id: "asc" },
                },
                pieces_rebut: { include: { items: true }, orderBy: { piece_id: "asc" } },
            },
        }), ids);

        const ref = await chargerReferentiels();
        const lignesTpe = [];
        const lignesPieces = [];
        tpes.forEach((tpe) => {
            const session = tpe.sn_rebut.at(-1);
            const parEtat = (etat) => tpe.pieces_rebut.filter((p) => p.etat === etat);

            lignesTpe.push({
                id: tpe.id,
                sn: tpe.serial_number,
                modele: tpe.model_piece?.nom_model,
                statut: tpe.statut_tpe?.statut,
                nb_fonc: parEtat("fonctionnel").length,
                nb_def: parEtat("defectueux").length,
                nb_utilise: parEtat("utilise").length,
                nb_stock: parEtat("en_stock").length,
                demande_rebut: session?.rebut_id,
                decom: session?.decom_id,
                point_marchand: session?.point_marchand,
                date_maj: session?.last_modified_at,
                ...valeursPieces(tpe.pieces_rebut.map((p) => [p.piece_id, libelle(CODES_PIECE_REBUT, p.etat)])),
            });

            tpe.pieces_rebut.forEach((piece) => {
                lignesPieces.push({
                    sn: tpe.serial_number,
                    modele: tpe.model_piece?.nom_model,
                    piece: piece.items?.nom_piece,
                    etat: libelle(ETATS_PIECE_REBUT, piece.etat),
                    date_ajout: piece.created_at,
                    date_maj: piece.updated_at,
                });
            });
        });

        const classeur = creerClasseur();
        ajouterFeuille(classeur, "TPE au rebut", [
            { entete: "ID", cle: "id", type: "nombre" },
            { entete: "S/N", cle: "sn" },
            { entete: "Modèle", cle: "modele" },
            { entete: "Statut actuel", cle: "statut" },
            { entete: "Nb pièces fonctionnelles", cle: "nb_fonc", type: "nombre" },
            { entete: "Nb pièces défectueuses", cle: "nb_def", type: "nombre" },
            { entete: "Nb pièces utilisées", cle: "nb_utilise", type: "nombre" },
            { entete: "Nb pièces en stock", cle: "nb_stock", type: "nombre" },
            { entete: "Demande de rebut", cle: "demande_rebut", type: "nombre" },
            { entete: "Décom", cle: "decom", type: "nombre" },
            { entete: "Point marchand", cle: "point_marchand" },
            { entete: "Dernière modification", cle: "date_maj", type: "date" },
            ...colonnesPieces(ref, tpes.flatMap((t) => t.pieces_rebut.map((p) => p.piece_id))),
        ], lignesTpe);
        ajouterFeuille(classeur, "Pièces", [
            { entete: "S/N", cle: "sn" },
            { entete: "Modèle", cle: "modele" },
            { entete: "Pièce", cle: "piece" },
            { entete: "État", cle: "etat" },
            { entete: "Date ajout", cle: "date_ajout", type: "date" },
            { entete: "Dernière mise à jour", cle: "date_maj", type: "date" },
        ], lignesPieces);

        journaliser(req, "des TPE au rebut", tpes.length);
        await envoyerClasseur(res, classeur, "tpe_rebut");
    } catch (error) {
        repondreErreur(res, "des TPE au rebut", error);
    }
};

// ======================================================================
// 3. Pièces au rebut — /pieces-rebuts
// Body : { ids: [id_piece...], modelIds?: [id_model...] } (filtre modèle de l'écran, appliqué aux totaux)
// ======================================================================
const exportPiecesRebut = async (req, res) => {
    try {
        const { ids, erreur } = lireIds(req.body?.ids);
        if (erreur) return res.status(400).json({ message: erreur });

        const modelIds = Array.isArray(req.body?.modelIds)
            ? req.body.modelIds.map((v) => parseInt(v)).filter((v) => Number.isInteger(v))
            : [];

        const pieces = trierSelonIds(await prisma.items.findMany({
            where: { id_piece: { in: ids } },
            select: { id_piece: true, nom_piece: true },
        }), ids, "id_piece");

        const rebuts = await prisma.pieces_rebut.findMany({
            where: {
                piece_id: { in: ids },
                ...(modelIds.length > 0 ? { parc_tpe: { model_id: { in: modelIds } } } : {}),
            },
            include: {
                items: { select: { nom_piece: true } },
                parc_tpe: { select: { serial_number: true, model_piece: { select: { nom_model: true } } } },
            },
            orderBy: [{ piece_id: "asc" }, { sn_id: "asc" }],
        });

        const totaux = new Map();
        rebuts.forEach((r) => {
            const t = totaux.get(r.piece_id) || { fonctionnel: 0, defectueux: 0, utilise: 0, en_stock: 0 };
            t[r.etat] = (t[r.etat] || 0) + 1;
            totaux.set(r.piece_id, t);
        });

        const lignesPieces = pieces.map((p) => {
            const t = totaux.get(p.id_piece) || { fonctionnel: 0, defectueux: 0, utilise: 0, en_stock: 0 };
            return {
                id: p.id_piece,
                piece: p.nom_piece,
                fonctionnel: t.fonctionnel,
                defectueux: t.defectueux,
                utilise: t.utilise,
                en_stock: t.en_stock,
                total: t.fonctionnel + t.defectueux + t.utilise + t.en_stock,
            };
        });

        // Détail dans l'ordre des pièces de la liste
        const rangPiece = new Map(ids.map((id, i) => [id, i]));
        const lignesDetail = [...rebuts]
            .sort((a, b) => (rangPiece.get(a.piece_id) ?? 0) - (rangPiece.get(b.piece_id) ?? 0))
            .map((r) => ({
                piece: r.items?.nom_piece,
                sn: r.parc_tpe?.serial_number,
                modele: r.parc_tpe?.model_piece?.nom_model,
                etat: libelle(ETATS_PIECE_REBUT, r.etat),
                date_ajout: r.created_at,
                date_maj: r.updated_at,
            }));

        const classeur = creerClasseur();
        ajouterFeuille(classeur, "Pièces", [
            { entete: "ID", cle: "id", type: "nombre" },
            { entete: "Pièce", cle: "piece" },
            { entete: "Fonctionnelles", cle: "fonctionnel", type: "nombre" },
            { entete: "Défectueuses", cle: "defectueux", type: "nombre" },
            { entete: "Utilisées", cle: "utilise", type: "nombre" },
            { entete: "En stock", cle: "en_stock", type: "nombre" },
            { entete: "Total", cle: "total", type: "nombre" },
        ], lignesPieces);
        ajouterFeuille(classeur, "Détail par TPE", [
            { entete: "Pièce", cle: "piece" },
            { entete: "S/N du TPE", cle: "sn" },
            { entete: "Modèle", cle: "modele" },
            { entete: "État", cle: "etat" },
            { entete: "Date ajout", cle: "date_ajout", type: "date" },
            { entete: "Dernière mise à jour", cle: "date_maj", type: "date" },
        ], lignesDetail);

        journaliser(req, "des pièces au rebut", pieces.length);
        await envoyerClasseur(res, classeur, "pieces_rebut");
    } catch (error) {
        repondreErreur(res, "des pièces au rebut", error);
    }
};

// ======================================================================
// 4. TPE à réparer — /tpe-a-reparer
// ======================================================================
const exportTpeRepare = async (req, res) => {
    try {
        const { ids, erreur } = lireIds(req.body?.ids);
        if (erreur) return res.status(400).json({ message: erreur });

        const tpes = trierSelonIds(await prisma.tpe_a_reparer.findMany({
            where: { id: { in: ids } },
            include: {
                parc_tpe: {
                    select: {
                        serial_number: true,
                        model_piece: { select: { nom_model: true } },
                        statut_tpe: { select: { statut: true } },
                    },
                },
                pieces_a_reparer: { include: { items: { select: { nom_piece: true } } }, orderBy: { piece_id: "asc" } },
            },
        }), ids);

        const ref = await chargerReferentiels();
        const lignesTpe = [];
        const lignesPieces = [];
        tpes.forEach((tpe) => {
            lignesTpe.push({
                id: tpe.id,
                sn: tpe.parc_tpe?.serial_number,
                modele: tpe.parc_tpe?.model_piece?.nom_model,
                point_marchand: tpe.nom_marchand,
                etat: libelle(ETATS_A_REPARER, tpe.etat),
                decom: tpe.decom_id,
                lot: tpe.reparation_id,
                statut_parc: tpe.parc_tpe?.statut_tpe?.statut,
                date_creation: tpe.created_at,
                date_maj: tpe.last_modified_at,
                commentaire: tpe.commentaire,
                ...valeursPieces(tpe.pieces_a_reparer.map((p) => [p.piece_id, libelle(CODES_PIECE_A_REPARER, p.etat)])),
            });
            tpe.pieces_a_reparer.forEach((piece) => {
                lignesPieces.push({
                    sn: tpe.parc_tpe?.serial_number,
                    point_marchand: tpe.nom_marchand,
                    piece: piece.items?.nom_piece,
                    etat: libelle(ETATS_A_REPARER, piece.etat),
                    date_ajout: piece.created_at,
                    date_maj: piece.updated_at,
                });
            });
        });

        const classeur = creerClasseur();
        ajouterFeuille(classeur, "TPE à réparer", [
            { entete: "ID", cle: "id", type: "nombre" },
            { entete: "S/N", cle: "sn" },
            { entete: "Modèle", cle: "modele" },
            { entete: "Point marchand", cle: "point_marchand" },
            { entete: "État", cle: "etat" },
            { entete: "Décom", cle: "decom", type: "nombre" },
            { entete: "Lot de réparation", cle: "lot", type: "nombre" },
            { entete: "Statut au parc", cle: "statut_parc" },
            { entete: "Date de création", cle: "date_creation", type: "date" },
            { entete: "Dernière modification", cle: "date_maj", type: "date" },
            { entete: "Commentaire", cle: "commentaire" },
            ...colonnesPieces(ref, tpes.flatMap((t) => t.pieces_a_reparer.map((p) => p.piece_id))),
        ], lignesTpe);
        ajouterFeuille(classeur, "Pièces", [
            { entete: "S/N", cle: "sn" },
            { entete: "Point marchand", cle: "point_marchand" },
            { entete: "Pièce", cle: "piece" },
            { entete: "État", cle: "etat" },
            { entete: "Date ajout", cle: "date_ajout", type: "date" },
            { entete: "Dernière mise à jour", cle: "date_maj", type: "date" },
        ], lignesPieces);

        journaliser(req, "des TPE à réparer", tpes.length);
        await envoyerClasseur(res, classeur, "tpe_a_reparer");
    } catch (error) {
        repondreErreur(res, "des TPE à réparer", error);
    }
};

// ======================================================================
// 5. Lots de réparation — /reparations-tpe
// ======================================================================
const exportReparationsTpe = async (req, res) => {
    try {
        const { ids, erreur } = lireIds(req.body?.ids);
        if (erreur) return res.status(400).json({ message: erreur });

        const lots = trierSelonIds(await prisma.reparation_tpe.findMany({
            where: { id: { in: ids } },
            include: {
                forms: true,
                validation_reparation_tpe: { include: { forms: true }, orderBy: { id: "asc" } },
            },
        }), ids);
        const livraisons = await prisma.livraison_tpe_repare.findMany({
            where: { reparation_id: { in: ids } },
            select: { id: true, reparation_id: true, statut: true, forms: { select: { created_at: true } } },
        });
        const livraisonParLot = new Map(livraisons.map((l) => [l.reparation_id, l]));

        const ref = await chargerReferentiels();
        const listes = lots.map((l) => parseListe(l.liste_sn));
        const parc = await modelesAuParc(listes.flat().map(snDe));

        const lignesLots = [];
        const lignesTpe = [];
        const piecesUtilisees = new Set();
        lots.forEach((lot, index) => {
            const validation = lot.validation_reparation_tpe.at(-1);
            const snValides = new Set(lot.validation_reparation_tpe.flatMap((v) => parseListe(v.liste_sn).map(snDe)));
            const aValidation = lot.validation_reparation_tpe.length > 0;
            const livraison = livraisonParLot.get(lot.id);
            const statut = libelle(STATUTS_LOT_REPARATION, lot.statut);

            lignesLots.push({
                id: lot.id,
                statut,
                decom: lot.decom_id,
                quantite: lot.quantite,
                valides: aValidation ? snValides.size : null,
                refuses: aValidation ? Math.max((lot.quantite || listes[index].length) - snValides.size, 0) : null,
                cree_par: lot.forms?.nom_user,
                date_reparation: lot.forms?.created_at,
                date_validation: validation?.forms?.last_modified_at,
                livraison: livraison?.id,
                statut_livraison: livraison ? libelle(STATUTS_LIVRAISON_REPARATION, livraison.statut) : null,
                commentaire: lot.forms?.commentaire,
            });

            listes[index].forEach((item) => {
                const sn = snDe(item);
                const reparees = Array.isArray(item.listePiece) ? item.listePiece : [];
                reparees.forEach((p) => piecesUtilisees.add(p));
                lignesTpe.push({
                    lot: lot.id,
                    statut,
                    decom: item.decom_id ?? lot.decom_id,
                    sn,
                    modele: modeleElement(item, parc, ref),
                    point_marchand: item.marchand ?? item.point_marchand ?? item.pointMarchand,
                    resultat: aValidation ? (snValides.has(sn) ? "Validé" : "Refusé") : "En attente",
                    date_reparation: lot.forms?.created_at,
                    date_validation: validation?.forms?.last_modified_at,
                    date_livraison: livraison?.forms?.created_at,
                    ...valeursPieces(reparees.map((p) => [p, CODE_PIECE_REPAREE])),
                });
            });
        });

        const classeur = creerClasseur();
        ajouterFeuille(classeur, "Lots", [
            { entete: "ID", cle: "id", type: "nombre" },
            { entete: "Statut", cle: "statut" },
            { entete: "Décom", cle: "decom", type: "nombre" },
            { entete: "Quantité", cle: "quantite", type: "nombre" },
            { entete: "Validés", cle: "valides", type: "nombre" },
            { entete: "Refusés", cle: "refuses", type: "nombre" },
            { entete: "Créé par", cle: "cree_par" },
            { entete: "Date réparation", cle: "date_reparation", type: "date" },
            { entete: "Date validation", cle: "date_validation", type: "date" },
            { entete: "Livraison", cle: "livraison", type: "nombre" },
            { entete: "Statut livraison", cle: "statut_livraison" },
            { entete: "Commentaire", cle: "commentaire" },
        ], lignesLots);
        ajouterFeuille(classeur, "TPE", [
            { entete: "Lot", cle: "lot", type: "nombre" },
            { entete: "Statut lot", cle: "statut" },
            { entete: "Décom", cle: "decom", type: "nombre" },
            { entete: "S/N", cle: "sn" },
            { entete: "Modèle", cle: "modele" },
            { entete: "Point marchand", cle: "point_marchand" },
            { entete: "Validation", cle: "resultat" },
            { entete: "Date réparation", cle: "date_reparation", type: "date" },
            { entete: "Date validation", cle: "date_validation", type: "date" },
            { entete: "Date livraison", cle: "date_livraison", type: "date" },
            ...colonnesPieces(ref, piecesUtilisees),
        ], lignesTpe);

        journaliser(req, "des lots de réparation", lots.length);
        await envoyerClasseur(res, classeur, "lots_reparation");
    } catch (error) {
        repondreErreur(res, "des lots de réparation", error);
    }
};

// ======================================================================
// 6. Livraisons de TPE réparés — /toutes-livraisons-reparation
// ======================================================================
const exportLivraisonsReparation = async (req, res) => {
    try {
        const { ids, erreur } = lireIds(req.body?.ids);
        if (erreur) return res.status(400).json({ message: erreur });

        const livraisons = trierSelonIds(await prisma.livraison_tpe_repare.findMany({
            where: { id: { in: ids } },
            include: {
                forms: true,
                reception_tpe_repare: { include: { forms: true }, orderBy: { id: "asc" } },
            },
        }), ids);

        const ref = await chargerReferentiels();
        const listes = livraisons.map((l) => parseListe(l.liste_sn));
        const parc = await modelesAuParc(listes.flat().map(snDe));

        const lignesLivraisons = [];
        const lignesTpe = [];
        const piecesUtilisees = new Set();
        livraisons.forEach((livraison, index) => {
            const reception = derniere(livraison.reception_tpe_repare, "reception");
            const cloture = derniere(livraison.reception_tpe_repare, "cloture");
            const snRecus = reception ? new Set(parseListe(reception.liste_sn).map(snDe)) : null;
            const statut = libelle(STATUTS_LIVRAISON_REPARATION, livraison.statut);

            lignesLivraisons.push({
                id: livraison.id,
                statut,
                lot: livraison.reparation_id,
                reg: ouiNon(livraison.forms?.is_reg),
                quantite: livraison.quantite,
                quantite_recue: reception?.quantite,
                livre_par: livraison.forms?.nom_user,
                date_livraison: livraison.forms?.created_at,
                date_maj: livraison.forms?.updated_at,
                date_reception: reception?.forms?.last_modified_at,
                date_cloture: cloture?.forms?.last_modified_at,
                commentaire: livraison.forms?.commentaire,
            });

            listes[index].forEach((item) => {
                const sn = snDe(item);
                const reparees = Array.isArray(item.listePiece) ? item.listePiece : [];
                reparees.forEach((p) => piecesUtilisees.add(p));
                lignesTpe.push({
                    livraison: livraison.id,
                    statut,
                    sn,
                    modele: modeleElement(item, parc, ref),
                    point_marchand: item.marchand ?? item.point_marchand ?? item.pointMarchand,
                    recu: snRecus ? ouiNon(snRecus.has(sn)) : "En attente",
                    date_livraison: livraison.forms?.created_at,
                    date_reception: reception?.forms?.last_modified_at,
                    date_cloture: cloture?.forms?.last_modified_at,
                    ...valeursPieces(reparees.map((p) => [p, CODE_PIECE_REPAREE])),
                });
            });
        });

        const classeur = creerClasseur();
        ajouterFeuille(classeur, "Livraisons", [
            { entete: "ID", cle: "id", type: "nombre" },
            { entete: "Statut", cle: "statut" },
            { entete: "Lot de réparation", cle: "lot", type: "nombre" },
            { entete: "Régularisation", cle: "reg" },
            { entete: "Quantité livrée", cle: "quantite", type: "nombre" },
            { entete: "Quantité reçue", cle: "quantite_recue", type: "nombre" },
            { entete: "Livré par", cle: "livre_par" },
            { entete: "Date livraison", cle: "date_livraison", type: "date" },
            { entete: "Dernière mise à jour", cle: "date_maj", type: "date" },
            { entete: "Date réception", cle: "date_reception", type: "date" },
            { entete: "Date clôture", cle: "date_cloture", type: "date" },
            { entete: "Commentaire", cle: "commentaire" },
        ], lignesLivraisons);
        ajouterFeuille(classeur, "TPE", [
            { entete: "Livraison", cle: "livraison", type: "nombre" },
            { entete: "Statut livraison", cle: "statut" },
            { entete: "S/N", cle: "sn" },
            { entete: "Modèle", cle: "modele" },
            { entete: "Point marchand", cle: "point_marchand" },
            { entete: "Reçu", cle: "recu" },
            { entete: "Date livraison", cle: "date_livraison", type: "date" },
            { entete: "Date réception", cle: "date_reception", type: "date" },
            { entete: "Date clôture", cle: "date_cloture", type: "date" },
            ...colonnesPieces(ref, piecesUtilisees),
        ], lignesTpe);

        journaliser(req, "des livraisons de TPE réparés", livraisons.length);
        await envoyerClasseur(res, classeur, "livraisons_reparation");
    } catch (error) {
        repondreErreur(res, "des livraisons de TPE réparés", error);
    }
};

// ======================================================================
// 7. Livraisons des TPE param — /livraisons-param-decom
// ======================================================================
const exportLivraisonsParamDecom = async (req, res) => {
    try {
        const { ids, erreur } = lireIds(req.body?.ids);
        if (erreur) return res.status(400).json({ message: erreur });

        const livraisons = trierSelonIds(await prisma.livraison_param_decom.findMany({
            where: { id: { in: ids } },
            include: {
                forms: true,
                reception_param_decom: { include: { forms: true }, orderBy: { id: "asc" } },
            },
        }), ids);

        const ref = await chargerReferentiels();
        const listes = livraisons.map((l) => parseListe(l.liste_sn));
        const parc = await modelesAuParc(listes.flat().map(snDe));

        const lignesLivraisons = [];
        const lignesTpe = [];
        livraisons.forEach((livraison, index) => {
            const reception = derniere(livraison.reception_param_decom, "reception");
            const cloture = derniere(livraison.reception_param_decom, "cloture");
            const snRecus = reception ? new Set(parseListe(reception.liste_sn).map(snDe)) : null;
            const statut = libelle(STATUTS_LIVRAISON_PARAM, livraison.statut);

            lignesLivraisons.push({
                id: livraison.id,
                statut,
                decom: livraison.decom_id,
                quantite: livraison.quantite,
                recus: reception?.quantite,
                livre_par: livraison.forms?.nom_user,
                date_livraison: livraison.forms?.created_at,
                date_reception: reception?.forms?.last_modified_at,
                date_cloture: cloture?.forms?.last_modified_at,
                commentaire: livraison.forms?.commentaire,
            });

            listes[index].forEach((item) => {
                const sn = snDe(item);
                lignesTpe.push({
                    livraison: livraison.id,
                    statut,
                    decom: item.decom_id ?? livraison.decom_id,
                    sn,
                    modele: modeleElement(item, parc, ref),
                    point_marchand: item.point_marchand ?? item.pointMarchand ?? item.marchand,
                    recu: snRecus ? ouiNon(snRecus.has(sn)) : "En attente",
                    date_livraison: livraison.forms?.created_at,
                    date_reception: reception?.forms?.last_modified_at,
                    date_cloture: cloture?.forms?.last_modified_at,
                });
            });
        });

        const classeur = creerClasseur();
        ajouterFeuille(classeur, "Livraisons", [
            { entete: "ID", cle: "id", type: "nombre" },
            { entete: "Statut", cle: "statut" },
            { entete: "Décom", cle: "decom", type: "nombre" },
            { entete: "Quantité", cle: "quantite", type: "nombre" },
            { entete: "Reçus", cle: "recus", type: "nombre" },
            { entete: "Livré par", cle: "livre_par" },
            { entete: "Date livraison", cle: "date_livraison", type: "date" },
            { entete: "Date réception", cle: "date_reception", type: "date" },
            { entete: "Date clôture", cle: "date_cloture", type: "date" },
            { entete: "Commentaire", cle: "commentaire" },
        ], lignesLivraisons);
        ajouterFeuille(classeur, "TPE", [
            { entete: "Livraison", cle: "livraison", type: "nombre" },
            { entete: "Statut livraison", cle: "statut" },
            { entete: "Décom", cle: "decom", type: "nombre" },
            { entete: "S/N", cle: "sn" },
            { entete: "Modèle", cle: "modele" },
            { entete: "Point marchand", cle: "point_marchand" },
            { entete: "Reçu", cle: "recu" },
            { entete: "Date livraison", cle: "date_livraison", type: "date" },
            { entete: "Date réception", cle: "date_reception", type: "date" },
            { entete: "Date clôture", cle: "date_cloture", type: "date" },
        ], lignesTpe);

        journaliser(req, "des livraisons param", livraisons.length);
        await envoyerClasseur(res, classeur, "livraisons_param");
    } catch (error) {
        repondreErreur(res, "des livraisons param", error);
    }
};

module.exports = {
    exportDemandesRebut,
    exportTpeRebuts,
    exportPiecesRebut,
    exportTpeRepare,
    exportReparationsTpe,
    exportLivraisonsReparation,
    exportLivraisonsParamDecom,
};
