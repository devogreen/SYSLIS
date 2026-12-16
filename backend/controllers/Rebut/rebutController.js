const TEST_ENV = require("../../utils/consts")
const { echapperHtml } = require("../../utils/securiteHtml");

const puppeteer = require("puppeteer");
const fs = require("fs");
const path = require("path");
const prisma = require('../../prisma/client');
const { toModelId, verifierModelesExistants, creerTpesEtCompleterModeles } = require("../../utils/parcTpeModele");
const { reserverCodeStock } = require("../../utils/gestionStock");
const { getSnEnCorrection } = require("../../utils/decomCorrection");
const { STATUT_PARC_REBUT } = require("../../utils/sessionRebut");
const cloudinary = require("../../config/clouddinaryConifg");
const { get } = require("http");
const { urlToHttpOptions } = require("url");
const { type } = require("os");
const sendMail = require("../../utils/emailSender");
const archiver = require("archiver");
const ExcelJS = require("exceljs");

const configEmail = process.env.NODEMAILER_USER

const formatDate = (isoDate) => {
    const date = new Date(isoDate);
    return date.toLocaleString("fr-FR", {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
};

// baseUrl est l'addresse du site de livraison
const baseUrl = process.env.FRONTEND_BASE_URL || "https://livraisons.greenpayci.com";
// localUrl est l'addresse en local pour les tests
const localUrl = "http://localhost:5173"

// États d'une pièce qui a quitté le lot du terminal (plus disponible au rebut)
const ETAT_EN_STOCK = 'en_stock'
const ETATS_PIECE_RETIREE = ['utilise', ETAT_EN_STOCK]

// Erreur métier avec code HTTP, levée dans une transaction pour la faire échouer proprement
class HttpError extends Error {
    constructor(status, message) {
        super(message)
        this.status = status
    }
}

/**
 * Enregistre l'historique d'un changement d'état de pièces au rebut, terminal par terminal :
 * session sn_rebut (créée si absente), snapshot de l'état complet du terminal, et mouvement_piece_rebut.
 * À appeler dans une transaction, APRÈS la mise à jour de pieces_rebut.
 */
const enregistrerMouvementPiecesRebut = async (tx, {
    snIds,
    pieceId,
    ancienEtat,
    nouvelEtat,
    typeMouvement = 'retrait',
    userId,
    dateAction,
    mouvementStockId = null,
}) => {
    const uniqueSnIds = [...new Set(snIds)]
    if (!uniqueSnIds.length) return []

    // Dernière session rebut de chaque terminal
    const sessions = await tx.sn_rebut.findMany({
        where: { sn_id: { in: uniqueSnIds }, is_deleted: false, is_clos: false },
        orderBy: { created_at: 'desc' },
    })
    const sessionParSn = new Map()
    for (const session of sessions) {
        if (!sessionParSn.has(session.sn_id)) sessionParSn.set(session.sn_id, session)
    }

    for (const snId of uniqueSnIds) {
        if (!sessionParSn.has(snId)) {
            const session = await tx.sn_rebut.create({
                data: {
                    sn_id: snId,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    created_by: userId,
                }
            })
            sessionParSn.set(snId, session)
        }
    }

    await tx.sn_rebut.updateMany({
        where: { id: { in: [...sessionParSn.values()].map((s) => s.id) } },
        data: {
            last_modified_at: dateAction,
            updated_at: dateAction,
            updated_by: userId,
        }
    })

    // État complet (après modification) de chaque terminal concerné
    const piecesActuelles = await tx.pieces_rebut.findMany({
        where: { sn_id: { in: uniqueSnIds } },
    })

    const historyData = []
    const mouvementData = []
    const snapshots = []

    for (const snId of uniqueSnIds) {
        const session = sessionParSn.get(snId)
        const snapshot = await tx.history_snapshot_piece_rebut.create({
            data: {
                rebut_id: session.id,
                created_by: userId,
                created_at: dateAction,
            }
        })
        snapshots.push(snapshot)

        piecesActuelles
            .filter((p) => p.sn_id === snId)
            .forEach((p) => {
                historyData.push({ snap_id: snapshot.id, piece_id: p.piece_id, etat: p.etat })
            })

        mouvementData.push({
            rebut_id: session.id,
            snap_id: snapshot.id,
            piece_id: pieceId,
            mouvement: typeMouvement,
            ancien_etat: ancienEtat,
            nouvel_etat: nouvelEtat,
            created_by: userId,
            created_at: dateAction,
            mouvement_stock_id: mouvementStockId,
        })
    }

    if (historyData.length) {
        await tx.history_piece_rebut.createMany({ data: historyData })
    }
    await tx.mouvement_piece_rebut.createMany({ data: mouvementData })

    return snapshots
}
// GENERAL_URL va être utilisée dans les mails envoyés pour pouvoir rediriger correctement l'utilisateur vers la page avec le bon lien
// En test GENERAL_URL doit avoir la valeur de localUrl et celle de baseUrl lors du deploiement.
let GENERAL_URL = baseUrl
let test_env = TEST_ENV
if (test_env) {
    GENERAL_URL = localUrl
}

// Fonction pour télécharger le template servant à l'import des mise au rebut par excel
const downloadTemplateRebut = async (req, res) => {
    try {
        const {
            userId
        } = req.body

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId),
            },
            select: {
                id_user: true,
                username: true,
            },
        })

        const pieces = await prisma.items.findMany({
            where: {
                type: 'PIECE',
                is_deleted: false,
            }
        })
        const piecesMap = new Map(pieces.map(p => [p.id_piece, p.nom_piece]));

        const workbook = new ExcelJS.Workbook();

        const piecesHeaders = pieces.map((item) => {
            return item.nom_piece.toUpperCase()
        })

        const verificationSheet = workbook.addWorksheet('Liste rebut');
        const verificationHeaders = [
            "Point Marchand",
            "S/N",
            "Modele",
            "Observations",
            ...piecesHeaders,
        ];
        const verificationHeaderRow = verificationSheet.addRow(verificationHeaders);
        verificationHeaderRow.eachCell((cell) => {
            cell.font = { bold: true };
            cell.border = {
                top: { style: "thin" },
                left: { style: "thin" },
                bottom: { style: "thin" },
                right: { style: "thin" },
            };
            cell.alignment = { vertical: "middle", horizontal: "center" };
        });

        const buffer = await workbook.xlsx.writeBuffer();
        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );

        res.setHeader(
            "Content-Disposition",
            `attachment; filename=template_rebut.xlsx`
        );
        res.send(buffer);

        console.log(`Template de mise au rebut téléchargé avec succès par ${utilisateur.username} ID ${utilisateur.id_user} !`);

    } catch (error) {
        console.error('Erreur downloadTemlateRebut:', error);
        return res.status(500).json({ message: 'Erreur serveur' });
    }
}

// Fonction pour extraire la valeur d'une cellule, en gérant les différents types de contenu (texte simple, texte enrichi, etc.)
function getCellValue(cell) {
    if (!cell || cell.value == null) return "";

    // Gestion du rich text
    if (typeof cell.value === "object" && cell.value.richText) {
        return cell.value.richText.map(t => t.text).join("").trim();
    }

    // Gestion des formules Excel
    if (typeof cell.value === "object" && cell.value.formula) {
        return cell.value.result ?? "";
    }

    return String(cell.value).trim();
}
const isOnlyDigits = (str) => /^\d+$/.test(str);

// Fonction pour extraire les données excel pour la mise au rebut
const extractRebut = async (req, res) => {
    try {
        const {
            userId,
        } = req.body

        // Le fichier excel est récupéré ici
        const file = req.file
        // console.log("Fichier reçu : ", file)

        if (!file) {
            console.log("Aucun fichier reçu")
            return res.status(400).json({ message: "Excel file is required" });
        }

        const pieces = await prisma.items.findMany({
            where: {
                type: 'PIECE',
                is_deleted: false,
            }
        })
        const piecesMap = new Map(pieces.map(p => [p.nom_piece.toUpperCase(), p.id_piece]));

        // JAVASCRIPT utilise ExcelJS pour lire comme il faut les fichiers excel
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.readFile(req.file.path);
        const worksheet = workbook.worksheets[0];

        if (!worksheet) {
            console.log("Aucune feuille trouvée dans le fichier Excel")
            return res.status(400).json({ message: "Invalid Excel file" });
        }

        // Récupération des en-têtes 
        const headers = {};
        worksheet.getRow(1).eachCell((cell, col) => {
            headers[String(cell.value).trim().toUpperCase()] = col;
        });

        const pieceColumns = [];

        Object.entries(headers).forEach(([header, colIndex]) => {
            const pieceId = piecesMap.get(header);

            if (pieceId) {
                pieceColumns.push({
                    colIndex,
                    pieceId,
                });
            }
        });

        const requiredHeaders = [
            "S/N",
            "MODELE",
        ];

        for (const header of requiredHeaders) {
            if (!headers[header]) {
                console.log(`Colonne requise manquante : ${header}`)
                return res.status(400).json({
                    message: `Missing required column: ${header}`
                });
            }
        }

        const terminals = [];
        const uniqueKeys = new Set();
        let duplicateError = null;
        let invalidSnRowError = null;
        let invalidModelRowError = null;
        worksheet.eachRow((row, rowNumber) => {
            if (rowNumber === 1) return;

            const pointMarchand = String(getCellValue(row.getCell(headers["POINT MARCHAND"])) || "").trim();
            const terminalSN = String(getCellValue(row.getCell(headers["S/N"])) || "").trim();
            const model = String(getCellValue(row.getCell(headers["MODELE"])) || "").trim();
            const etatTpe = String(getCellValue(row.getCell(headers["OBSERVATIONS"])) || "").trim();
            const listePieceRec = [];
            const listePieceDef = [];
            for (const { colIndex, pieceId } of pieceColumns) {
                const etat = String(
                    getCellValue(row.getCell(colIndex)) || ""
                ).trim().toUpperCase();

                if (etat === "1" || etat === "OK") {
                    listePieceRec.push(pieceId);
                } else if (!etat || etat === "NOK" || etat === "0") {
                    listePieceDef.push(pieceId)
                }
            }

            // Ignore les lignes vides ou inutiles
            if (!terminalSN) {
                return;
            }
            if (terminalSN && (terminalSN.length != 10 || !isOnlyDigits(terminalSN))) {
                invalidSnRowError = {
                    rowNumber,
                    terminal: { terminalSN }
                };
                return;
            }
            if (terminalSN && !model) {
                invalidModelRowError = {
                    rowNumber,
                    terminal: { terminalSN }
                };
                return;
            }

            const terminal = {
                pointMarchand: pointMarchand ? pointMarchand : 'N/A',
                terminalSN,
                model,
                etatTpe,
                listePieceRec,
                listePieceDef,
            };

            const key = `${terminal.terminalSN}`;
            if (uniqueKeys.has(key)) {
                duplicateError = {
                    rowNumber,
                    terminal,
                };
                return;
            }
            uniqueKeys.add(key);
            terminals.push(terminal);

            // console.log("Données extraites ligne", rowNumber, marchand);
        })

        if (duplicateError) {
            return res.status(400).json({
                message: `Doublon de SN trouvé à la ligne ${duplicateError.rowNumber} pour le marchand avec le SN ${duplicateError.terminal.terminalSN}`,
            });
        }

        if (invalidSnRowError) {
            return res.status(400).json({
                message: `S/N invalide à la ligne ${invalidSnRowError.rowNumber} pour le TPE ${invalidSnRowError.terminal.terminalSN}`,
            });
        }

        if (invalidModelRowError) {
            return res.status(400).json({
                message: `Modèle manquant à la ligne ${invalidModelRowError.rowNumber} pour le TPE ${invalidModelRowError.terminal.terminalSN}`,
            });
        }

        console.log(`Extraction complète par utilisateur ${userId} !`)
        return res.status(201).json({
            message: "Extraction complète",
            data: terminals,
        });
    } catch (error) {
        console.error("Erreur lors de l'extraction du fichier Excel :", error);
        return res.status(500).json({ message: "Erreur interne" });
    }
}

// Fonction pour faire une demande de mise au rebut
const demandeRebut = async (req, res) => {
    try {
        const {
            commentaire,
            listeRebut,
            quantite,
            userId,
            dateRebut,
            isReg,
        } = req.body

        const files = req.files?.files || [];
        const files_content = files.length ? files.map(file => ({
            name: file.originalname,
            path: file.path,
            type: file.mimetype,
            size: file.size
        }))
            : [];

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId)
            }
        })
        if (!utilisateur) {
            console.error('Utilisteur introuvable !')
            return res.status(404).json({ message: "Utilisateur introuvable !" });
        }

        const details = typeof listeRebut === "string" ? JSON.parse(listeRebut) : listeRebut;

        // TPE d'un décom rouvert, en attente de nouvelle clôture : pas de mise au rebut
        const enCorrection = await getSnEnCorrection(
            (Array.isArray(details) ? details : []).map((item) => String(item?.terminalSN ?? '').trim()).filter(Boolean)
        )
        if (enCorrection.size > 0) {
            return res.status(400).json({ message: `TPE en cours de correction dans leur décommissionnement : ${[...enCorrection].join(', ')}` });
        }

        const reg = isReg == "false" ? false : true
        let dateAction = new Date()
        const dateVer = new Date(dateRebut)
        if (!isNaN(dateVer.valueOf())) {
            dateAction = new Date(dateRebut)
        }

        const nouveauRebut = await prisma.$transaction(async (tx) => {
            const rebutForm = await tx.forms.create({
                data: {
                    type: 'demande_rebut',
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                    created_by: utilisateur.id_user,
                    is_reg: reg,
                }
            })
            const rebut = await tx.demande_rebut.create({
                data: {
                    form_id: rebutForm.id,
                    statut: 'en_cours',
                    quantite: parseInt(quantite),
                    liste_rebut: JSON.stringify(details),
                }
            })
            if (files_content.length > 0) {
                await tx.fichiers.createMany({
                    data: files_content.map(fichier => ({
                        path: fichier.path,
                        filename: fichier.name,
                        originalName: fichier.name,
                        mimeType: fichier.type,
                        size: fichier.size,
                        uploaded_by: utilisateur.id_user,
                        form_id: rebutForm.id,
                        type_formulaire: 'rebut',
                        role: 'demandeur',
                        created_at: dateAction,
                    }))
                })
            }

            return {
                rebutForm,
                rebut,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 33 },
                include: { users: true }
            })
            const rolesValidation = await prisma.user_roles.findMany({
                where: { role_id: 31 },
                include: { users: true }
            })

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const validateurs = rolesValidation.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/demande-rebut/${nouveauRebut.rebut.id}`;

            let subject = `SYSLIS - MISE AU REBUT`;
            let html = `
                    <p>Bonjour,</p>
                    <p>Une nouvelle demande de mise au rebut a été soumise.</p>
                    <ul>
                    <li><strong>Nombre de TPE :</strong> ${quantite}</li>
                    </ul>
                    <br>
                    <p>Commentaire : ${commentaire_mail}<p>
                    <br>
                    <p>Retrouvez la demande à ce lien : 
                    <span>
                    <a href="${link}" target="_blank" style="background-color: #73dced; color: white; padding: 7px 12px; text-decoration: none; border-radius: 5px;">
                        Cliquez ici !
                    </a>
                    </span>
                    </p>
                    <br><br>
                    <p>Green - Pay vous remercie.</p>
                `;
            if (reg) {
                subject = `SYSLIS - REGULARISATION MISE AU REBUT`;
                html = `
                    <p>Bonjour,</p>
                    <p>Une régularisation de mise au rebut a été soumise.</p>
                    <ul>
                    <li><strong>Nombre de TPE :</strong> ${quantite}</li>
                    </ul>
                    <br>
                    <p>Commentaire : ${commentaire_mail}<p>
                    <br>
                    <p>Retrouvez la demande à ce lien : 
                    <span>
                    <a href="${link}" target="_blank" style="background-color: #73dced; color: white; padding: 7px 12px; text-decoration: none; border-radius: 5px;">
                        Cliquez ici !
                    </a>
                    </span>
                    </p>
                    <br><br>
                    <p>Green - Pay vous remercie.</p>
                `;
            }

            // Dédoublonnage : un utilisateur peut avoir plusieurs rôles
            const destinataires = [...new Set([...superviseurs, ...validateurs].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log(`Demande de mise au rebut enregistrée avec succès par ${utilisateur.username}`)
        res.status(201).json({
            message: `Demande de mise au rebut enregistrée avec succès par ${utilisateur.username}`,
            data: nouveauRebut,
        });
    } catch (error) {
        console.error("Erreur lors de la demande de mise au rebut :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

// Fonction pour avoir la liste de toutes les demandes de mise au rebut et leur statut
const getAllDemandesRebut = async (req, res) => {
    try {
        const demandes = await prisma.demande_rebut.findMany({
            include: {
                forms: true,
                validation_rebut: {
                    include: {
                        forms: true,
                    },
                },
            },
            orderBy: {
                forms: {
                    last_modified_at: 'desc',
                }
            },
        });

        res.status(200).json(demandes);
    } catch (error) {
        console.error("Erreur lors de la récupération des demandes de mise au rebut :", error)
        res.status(500).json({ message: "Erreur lors de la récupération des demandes de mise au rebut" });
    }
}

// Fonction pour avoir les détails de pièces défectueuses et fonctionnelles sur un TPE au rebut
const getTpeRebutDetails = async (req, res) => {
    try {
        const {
            id,
        } = req.params

        const tpe = await prisma.parc_tpe.findUnique({
            where: {
                id: parseInt(id),
            },
            include: {
                statut_tpe: true,
                model_piece: true,
                pieces_rebut: {
                    include: {
                        items: true,
                    },
                },
                sn_rebut: {
                    include: {
                        history_snapshot_piece_rebut: {
                            include: {
                                history_piece_rebut: true,
                            },
                            orderBy: {
                                created_at: 'desc',
                            },
                        },
                        mouvement_piece_rebut: true,
                    },
                },
            },
        })

        if (tpe.statut_tpe.statut != 'rebut') {
            console.error('Statut du terminal non conforme !')
            return res.status(400).json({ message: "Le terminal n'est pas au rebut !" });
        }

        res.status(200).json(tpe);
    } catch (error) {
        console.error("Erreur lors de la récupération du TPE :", error)
        res.status(500).json({ message: "Erreur lors de la récupération du TPE" });
    }
}

// Fonction pour la liste des TPE du parc au staut 'rebut' avec leurs pièces
const getAllTpeRebuts = async (req, res) => {
    try {
        const tpe = await prisma.parc_tpe.findMany({
            where: {
                statut_id: 5,
            },
            include: {
                model_piece: true,
                sn_rebut: true,
                pieces_rebut: {
                    include: {
                        items: true,
                    },
                },
            },
            orderBy: {
                last_modified_at: 'desc',
            },
        });

        res.status(200).json(tpe);
    } catch (error) {
        console.error("Erreur lors de la récupération des TPE au rebut :", error)
        res.status(500).json({ message: "Erreur lors de la récupération des TPE au rebut" });
    }
}

// Fonction pour modifier la liste de pièces fonctionnelles/défectueuses d'un terminal
const changeLotPiece = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            listePieceDef,
            listePieceRec,
            userId,
        } = req.body

        const terminal = await prisma.parc_tpe.findUnique({
            where: {
                id: parseInt(id),
            },
        })

        if (!terminal) {
            console.error('Terminal introuvable !')
            return res.status(404).json({ message: "Terminal introuvable !" });
        }

        if (terminal.is_deleted) {
            console.error('Terminal supprimé !')
            return res.status(400).json({ message: "Terminal supprimé !" });
        }
        if (terminal.statut_id !== STATUT_PARC_REBUT) {
            console.error("Le terminal n'est pas au rebut !")
            return res.status(400).json({ message: "Le terminal n'est pas au rebut !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId)
            }
        })
        if (!utilisateur) {
            console.error('Utilisteur introuvable !')
            return res.status(404).json({ message: "Utilisateur introuvable !" });
        }

        const piecesFonc = typeof listePieceRec === "string" ? JSON.parse(listePieceRec) : listePieceRec;
        const pieceDef = typeof listePieceDef === "string" ? JSON.parse(listePieceDef) : listePieceDef;

        const duplicates = piecesFonc.filter(id =>
            pieceDef.includes(id)
        );

        if (duplicates.length) {
            console.log("Une pièce ne peut pas être à la fois fonctionnelle et défectueuse.")
            return res.status(400).json({
                message: "Une pièce ne peut pas être à la fois fonctionnelle et défectueuse."
            });
        }

        // Les pièces déjà retirées du lot (utilisées ou mises en stock) ne sont plus modifiables :
        // elles sont conservées telles quelles et ne peuvent pas redevenir fonctionnelles/défectueuses.
        const piecesVerrouillees = await prisma.pieces_rebut.findMany({
            where: {
                sn_id: terminal.id,
                etat: { in: ETATS_PIECE_RETIREE },
            },
        })
        const idsVerrouilles = piecesVerrouillees.map((p) => p.piece_id)
        const conflits = [...(piecesFonc || []), ...(pieceDef || [])].filter((pieceId) =>
            idsVerrouilles.includes(Number(pieceId))
        )
        if (conflits.length) {
            console.log("Modification impossible : pièce(s) déjà utilisée(s) ou mise(s) en stock :", conflits)
            return res.status(400).json({
                message: "Certaines pièces ont déjà été utilisées ou mises en stock et ne peuvent plus être modifiées."
            });
        }

        const dateAction = new Date()

        let rebut_session = await prisma.sn_rebut.findFirst({
            where: {
                sn_id: terminal.id,
                is_deleted: false,
                is_clos: false,
            },
            orderBy: {
                created_at: 'desc',
            },
        });

        const data = []
        const historyData = []

        if (Array.isArray(piecesFonc)) {
            data.push(
                ...piecesFonc.map(pieceId => ({
                    sn_id: terminal.id,
                    piece_id: pieceId,
                    etat: 'fonctionnel',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                }))
            );
            historyData.push(
                ...piecesFonc.map(pieceId => ({
                    piece_id: pieceId,
                    etat: 'fonctionnel',
                }))
            )
        }

        if (Array.isArray(pieceDef)) {
            data.push(
                ...pieceDef.map(pieceId => ({
                    sn_id: terminal.id,
                    piece_id: pieceId,
                    etat: 'defectueux',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                }))
            );
            historyData.push(
                ...pieceDef.map(pieceId => ({
                    piece_id: pieceId,
                    etat: 'defectueux',
                }))
            )
        }

        const modification = await prisma.$transaction(async (tx) => {

            if (!rebut_session) {
                rebut_session = await tx.sn_rebut.create({
                    data: {
                        sn_id: terminal.id,
                        created_at: dateAction,
                        last_modified_at: dateAction,
                        created_by: utilisateur.id_user,
                    }
                })
            } else {
                await tx.sn_rebut.update({
                    where: {
                        id: rebut_session.id,
                    },
                    data: {
                        last_modified_at: dateAction,
                        updated_at: dateAction,
                        updated_by: utilisateur.id_user,
                    }
                })
            }

            // On ne supprime que les pièces encore dans le lot (fonctionnelles / défectueuses)
            await tx.pieces_rebut.deleteMany({
                where: {
                    sn_id: terminal.id,
                    etat: { in: ['fonctionnel', 'defectueux'] },
                }
            })

            // L'historique doit refléter l'état complet du terminal, pièces verrouillées comprises
            historyData.push(
                ...piecesVerrouillees.map((p) => ({
                    piece_id: p.piece_id,
                    etat: p.etat,
                }))
            )

            if (data.length) {

                const snapshot = await tx.history_snapshot_piece_rebut.create({
                    data: {
                        rebut_id: rebut_session.id,
                        created_by: utilisateur.id_user,
                        created_at: dateAction,
                    }
                })

                await tx.pieces_rebut.createMany({
                    data,
                });

                await tx.history_piece_rebut.createMany({
                    data: historyData.map(item => ({
                        ...item,
                        snap_id: snapshot.id,
                    })),
                })
            }

            return true
        })

        console.log(`Modification du lot de pièces du TPE ${terminal.id} : ${terminal.serial_number} par ${utilisateur.username}`)
        res.status(200).json({
            data: modification,
            message: `Modification du lot de pièces du TPE ${terminal.id} : ${terminal.serial_number} par ${utilisateur.username}`
        });
    } catch (error) {
        console.error("Erreur lors de la modification de pièces :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

// Fonction pour changer le statut de pièces fonctionnelles d'un TPE en 'utilise'
const recupPieceFonc = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            listePiecesRecup,
            listePiecesFoncReste,
            listePiecesDef,
            userId,
        } = req.body

        const terminal = await prisma.parc_tpe.findUnique({
            where: {
                id: parseInt(id),
            },
        })

        if (!terminal) {
            console.error('Terminal introuvable !')
            return res.status(404).json({ message: "Terminal introuvable !" });
        }

        if (terminal.is_deleted) {
            console.error('Terminal supprimé !')
            return res.status(400).json({ message: "Terminal supprimé !" });
        }
        if (terminal.statut_id !== STATUT_PARC_REBUT) {
            console.error("Le terminal n'est pas au rebut !")
            return res.status(400).json({ message: "Le terminal n'est pas au rebut !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId)
            }
        })
        if (!utilisateur) {
            console.error('Utilisteur introuvable !')
            return res.status(404).json({ message: "Utilisateur introuvable !" });
        }

        const piecesRecup = typeof listePiecesRecup === "string" ? JSON.parse(listePiecesRecup) : listePiecesRecup;
        const piecesFoncReste = typeof listePiecesFoncReste === "string" ? JSON.parse(listePiecesFoncReste) : listePiecesFoncReste;
        const piecesDef = typeof listePiecesDef === "string" ? JSON.parse(listePiecesDef) : listePiecesDef;

        let rebut_session = await prisma.sn_rebut.findFirst({
            where: {
                sn_id: terminal.id,
                is_deleted: false,
                is_clos: false,
            },
            orderBy: {
                created_at: 'desc',
            },
        });

        const dateAction = new Date()

        const dataUpdate = []
        const mouvementData = []
        const historyData = []

        if (Array.isArray(piecesRecup)) {
            // Update de la liste de pièces à récuper: changer de statut de fonctionnel à utilisé
            dataUpdate.push(
                ...piecesRecup.map(pieceId => ({
                    sn_id: terminal.id,
                    piece_id: pieceId,
                    etat: 'utilise',
                    updated_by: utilisateur.id_user,
                    updated_at: dateAction,
                }))
            );
            // Mouvement des pièces fonctionnelles à utilisées
            mouvementData.push(
                ...piecesRecup.map(pieceId => ({
                    piece_id: pieceId,
                    ancien_etat: 'fonctionnel',
                    nouvel_etat: 'utilise',
                    mouvement: 'retrait',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                }))
            );
        }

        // Historique des pièces utilisé au moment de l'action
        if (Array.isArray(piecesRecup)) {
            historyData.push(
                ...piecesRecup.map(pieceId => ({
                    piece_id: pieceId,
                    etat: 'utilise',
                }))
            )
        }
        // Historique des pièces fonctionnelles (non utilisées) au moment de l'action
        if (Array.isArray(piecesFoncReste)) {
            historyData.push(
                ...piecesFoncReste.map(pieceId => ({
                    piece_id: pieceId,
                    etat: 'fonctionnel',
                }))
            )
        }
        // Historique des pièces défectueuses au moment de l'action
        if (Array.isArray(piecesDef)) {
            historyData.push(
                ...piecesDef.map(pieceId => ({
                    piece_id: pieceId,
                    etat: 'defectueux',
                }))
            )
        }

        const recuperation = await prisma.$transaction(async (tx) => {

            await tx.sn_rebut.update({
                where: {
                    id: rebut_session.id,
                },
                data: {
                    last_modified_at: dateAction,
                    updated_at: dateAction,
                    updated_by: utilisateur.id_user,
                }
            })

            await Promise.all(
                dataUpdate.map(piece =>
                    tx.pieces_rebut.updateMany({
                        where: {
                            sn_id: terminal.id,
                            piece_id: piece.piece_id,
                            etat: 'fonctionnel',
                        },
                        data: {
                            etat: piece.etat,
                            updated_by: piece.updated_by,
                            updated_at: piece.updated_at,
                        }
                    })
                )
            );

            const snapshot = await tx.history_snapshot_piece_rebut.create({
                data: {
                    rebut_id: rebut_session.id,
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                }
            })

            await tx.history_piece_rebut.createMany({
                data: historyData.map(item => ({
                    ...item,
                    snap_id: snapshot.id,
                })),
            })

            await tx.mouvement_piece_rebut.createMany({
                data: mouvementData.map(item => ({
                    ...item,
                    rebut_id: rebut_session.id,
                    snap_id: snapshot.id,
                })),
            })

            return {
                snapshot
            }
        })

        console.log(`Récupération des pièces fonctionnelles du TPE ${terminal.id} : ${terminal.serial_number} par ${utilisateur.username}`)
        res.status(200).json({
            data: recuperation,
            message: `Récupération des pièces fonctionnelles du TPE ${terminal.id} : ${terminal.serial_number} par ${utilisateur.username}`
        });
    } catch (error) {
        console.error("Erreur lors de la récupération des pièces fonctionnelles :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

// Fonction pour récupérer les stocks (non supprimés) d'une pièce / d'un modèle dont l'utilisateur est propriétaire ou co-propriétaire
const getStocksPourRebut = async (req, res) => {
    try {
        const {
            pieceId,
            modelId,
            userId,
        } = req.params

        const stocks = await prisma.stocks.findMany({
            where: {
                piece_id: parseInt(pieceId),
                model_id: parseInt(modelId),
                is_deleted: false,
                OR: [
                    { owner: parseInt(userId) },
                    { stock_owners: { some: { user_id: parseInt(userId) } } },
                ],
            },
            include: {
                services: true,
                model_piece: true,
                items: true,
            },
            orderBy: { id: 'desc' },
        })

        res.status(200).json(stocks)
    } catch (error) {
        console.error("Erreur lors de la récupération des stocks pour le rebut :", error)
        res.status(500).json({ message: "Erreur lors de la récupération des stocks" })
    }
}

// Fonction pour créer un stock (ou alimenter un stock existant) à partir des pièces fonctionnelles au rebut.
// Les pièces sont prélevées sur les terminaux du modèle choisi (les plus anciennes d'abord) et passent à l'état 'en_stock'.
const createStockFromRebut = async (req, res) => {
    try {
        const {
            pieceId,
            modelId,
            quantite,
            mode,
            stockId,
            serviceId,
            codeStock,
            motif,
            commentaire,
            userId,
            snIds,      // facultatif : ids parc_tpe des TPE au rebut dont on prend la pièce (choix par S/N)
        } = req.body

        const utilisateur = await prisma.users.findUnique({
            where: { id_user: parseInt(userId) }
        })
        if (!utilisateur) {
            console.error('Utilisateur introuvable !')
            return res.status(404).json({ message: "Utilisateur introuvable !" });
        }

        const piece = await prisma.items.findUnique({
            where: { id_piece: parseInt(pieceId) }
        })
        if (!piece || piece.is_deleted) {
            console.error('Pièce introuvable !')
            return res.status(404).json({ message: "Pièce introuvable !" });
        }

        const model = await prisma.model_piece.findUnique({
            where: { id_model: parseInt(modelId) }
        })
        if (!model) {
            console.error('Modèle introuvable !')
            return res.status(404).json({ message: "Modèle introuvable !" });
        }

        // Choix des pièces : automatique (quantité, plus anciennes d'abord) ou par S/N (TPE choisis)
        let listeSn = snIds
        if (typeof listeSn === "string") {
            try { listeSn = JSON.parse(listeSn) } catch (e) { listeSn = null }
        }
        const parSelection = Array.isArray(listeSn) && listeSn.length > 0
        const selection = parSelection ? [...new Set(listeSn.map((v) => Number(v)))] : []
        if (parSelection && selection.some((n) => !Number.isInteger(n) || n < 1)) {
            return res.status(400).json({ message: "Sélection de TPE invalide !" });
        }

        const nombre = parSelection ? selection.length : Number(quantite)
        if (!Number.isInteger(nombre) || nombre < 1) {
            return res.status(400).json({ message: "Quantité invalide !" });
        }

        if (!['nouveau', 'existant'].includes(mode)) {
            return res.status(400).json({ message: "Mode invalide : choisir un nouveau stock ou un stock existant." });
        }

        if (!motif || !String(motif).trim()) {
            return res.status(400).json({ message: "Vous devez préciser le motif !" });
        }

        const code = codeStock ? String(codeStock).trim() : ''
        if (mode === 'nouveau') {
            if (!serviceId) {
                return res.status(400).json({ message: "Vous devez choisir le service !" });
            }
            if (!code) {
                return res.status(400).json({ message: "Vous devez déterminer un code au stock !" });
            }
            const memeCode = await prisma.stocks.findFirst({
                where: { code_stock: code, is_deleted: false }
            })
            if (memeCode) {
                return res.status(400).json({ message: "Un stock du même code existe déjà !" });
            }
        } else if (!stockId) {
            return res.status(400).json({ message: "Vous devez choisir le stock à alimenter !" });
        }

        const idPiece = piece.id_piece
        const idModel = model.id_model
        const dateAction = new Date()

        const resultat = await prisma.$transaction(async (tx) => {
            // 1. Pièces fonctionnelles disponibles pour ce modèle :
            //    les plus anciennes (FIFO), ou celles des TPE choisis par S/N
            const disponibles = await tx.pieces_rebut.findMany({
                where: {
                    piece_id: idPiece,
                    etat: 'fonctionnel',
                    ...(parSelection ? { sn_id: { in: selection } } : {}),
                    // Seuls les TPE encore au rebut (pièces d'un TPE sorti du rebut : plus disponibles)
                    parc_tpe: { model_id: idModel, is_deleted: false, statut_id: STATUT_PARC_REBUT },
                },
                include: {
                    parc_tpe: { select: { id: true, serial_number: true } },
                },
                orderBy: [{ created_at: 'asc' }, { sn_id: 'asc' }],
                ...(parSelection ? {} : { take: nombre }),
            })

            if (disponibles.length < nombre) {
                if (parSelection) {
                    // TPE choisis dont la pièce n'est plus disponible (déjà prise, TPE sorti du rebut, autre modèle…)
                    const trouves = new Set(disponibles.map((p) => p.sn_id))
                    const manquants = await tx.parc_tpe.findMany({
                        where: { id: { in: selection.filter((id) => !trouves.has(id)) } },
                        select: { serial_number: true },
                    })
                    const liste = manquants.map((t) => t.serial_number).join(', ') || 'TPE inconnus'
                    throw new HttpError(409, `Pièce plus disponible sur : ${liste}. Rechargez la liste et refaites votre sélection.`)
                }
                throw new HttpError(409, `Seulement ${disponibles.length} pièce(s) fonctionnelle(s) disponible(s) pour ce modèle.`)
            }

            const snIds = disponibles.map((p) => p.sn_id)

            // 2. Déduction : fonctionnel -> en_stock (le filtre sur l'état empêche une double consommation)
            const maj = await tx.pieces_rebut.updateMany({
                where: {
                    piece_id: idPiece,
                    etat: 'fonctionnel',
                    sn_id: { in: snIds },
                },
                data: {
                    etat: ETAT_EN_STOCK,
                    updated_by: utilisateur.id_user,
                    updated_at: dateAction,
                }
            })
            if (maj.count !== nombre) {
                throw new HttpError(409, "Les pièces disponibles ont changé entre-temps, veuillez réessayer.")
            }

            const detailsBase = {
                typeMouvement: 5,
                quantiteMouvement: nombre,
                source: 'rebut',
                mode,
                choixPieces: parSelection ? 'par_sn' : 'automatique',
                pieces: disponibles.map((p) => ({
                    snId: p.sn_id,
                    serialNumber: p.parc_tpe?.serial_number,
                })),
            }

            // 3. Stock : création ou alimentation
            let stock = null
            let mouvement = null

            if (mode === 'nouveau') {
                // Verrou + unicité du code dans la transaction (le contrôle d'avant reste pour un refus rapide)
                await reserverCodeStock(tx, code)
                stock = await tx.stocks.create({
                    data: {
                        code_stock: code,
                        piece_id: idPiece,
                        model_id: idModel,
                        service_id: parseInt(serviceId),
                        quantite_lot: 0,
                        quantite_carton: 0,
                        quantite_piece: nombre,
                        created_at: dateAction,
                        created_by: utilisateur.id_user,
                        last_update: dateAction,
                        updated_by: utilisateur.id_user,
                        owner: utilisateur.id_user,
                    }
                })

                await tx.stock_owners.create({
                    data: {
                        user_id: utilisateur.id_user,
                        stock_id: stock.id,
                        type: 'owner',
                    }
                })

                const details = { ...detailsBase, stockInitialPiece: 0, stockFinalPiece: nombre }

                mouvement = await tx.mouvement_stock.create({
                    data: {
                        type: 'entree',
                        mouvement: 5,
                        created_at: dateAction,
                        stock_id: stock.id,
                        piece_id: idPiece,
                        service_origine: null,
                        service_destination: stock.service_id,
                        origine: 'Rebut',
                        model_id: idModel,
                        stock_initial: 0,
                        quantite: nombre,
                        stock_final: nombre,
                        quantite_totale_piece: nombre,
                        motif,
                        commentaire,
                        details_mouvement: JSON.stringify(details),
                        created_by: utilisateur.id_user,
                    }
                })
            } else {
                const stockExistant = await tx.stocks.findUnique({
                    where: { id: parseInt(stockId) },
                    include: { stock_owners: true },
                })

                if (!stockExistant || stockExistant.is_deleted) {
                    throw new HttpError(404, "Stock introuvable ou supprimé !")
                }
                if (stockExistant.piece_id !== idPiece || stockExistant.model_id !== idModel) {
                    throw new HttpError(400, "Le stock choisi ne correspond pas à la pièce et au modèle sélectionnés.")
                }
                const estProprietaire = stockExistant.owner === utilisateur.id_user ||
                    stockExistant.stock_owners.some((o) => o.user_id === utilisateur.id_user)
                if (!estProprietaire) {
                    throw new HttpError(403, "Vous n'êtes ni propriétaire ni co-propriétaire de ce stock.")
                }

                if (stockExistant.quantite_piece == null) {
                    await tx.stocks.update({
                        where: { id: stockExistant.id },
                        data: { quantite_piece: 0 },
                    })
                }

                // Incrément atomique : la quantité finale ne dépend pas d'une valeur lue avant la transaction
                stock = await tx.stocks.update({
                    where: { id: stockExistant.id },
                    data: {
                        quantite_piece: { increment: nombre },
                        last_update: dateAction,
                        updated_by: utilisateur.id_user,
                    }
                })

                const stockFinal = stock.quantite_piece
                const stockInitial = stockFinal - nombre
                const details = { ...detailsBase, stockInitialPiece: stockInitial, stockFinalPiece: stockFinal }

                mouvement = await tx.mouvement_stock.create({
                    data: {
                        type: 'entree',
                        mouvement: 5,
                        created_at: dateAction,
                        stock_id: stock.id,
                        piece_id: idPiece,
                        service_origine: null,
                        service_destination: stock.service_id,
                        origine: 'Rebut',
                        model_id: idModel,
                        stock_initial: stockInitial,
                        quantite: nombre,
                        stock_final: stockFinal,
                        quantite_totale_piece: stockFinal,
                        motif,
                        commentaire,
                        details_mouvement: JSON.stringify(details),
                        created_by: utilisateur.id_user,
                    }
                })
            }

            // 4. Historique des pièces au rebut, terminal par terminal, lié au mouvement de stock
            await enregistrerMouvementPiecesRebut(tx, {
                snIds,
                pieceId: idPiece,
                ancienEtat: 'fonctionnel',
                nouvelEtat: ETAT_EN_STOCK,
                userId: utilisateur.id_user,
                dateAction,
                mouvementStockId: mouvement.id,
            })

            return {
                stock,
                mouvement,
                terminaux: detailsBase.pieces,
            }
        }, { maxWait: 10000, timeout: 60000, isolationLevel: 'ReadCommitted' })

        const message = mode === 'nouveau'
            ? `Stock ${resultat.stock.code_stock} créé avec ${nombre} pièce(s) issues du rebut par ${utilisateur.username}`
            : `${nombre} pièce(s) issues du rebut ajoutée(s) au stock ${resultat.stock.code_stock} par ${utilisateur.username}`

        console.log(message)
        res.status(201).json({
            message,
            data: resultat,
        });
    } catch (error) {
        // HttpError locale, ou celle des utilitaires de stock (reserverCodeStock)
        if (error instanceof HttpError || error.status) {
            console.error(error.message)
            return res.status(error.status).json({ message: error.message });
        }
        console.error("Erreur lors de la création du stock depuis le rebut :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

// Fonction pour récupérér l'historique des états des pièces à chaque mouvement des pièces au cours d'une session rebut
const getTpePieceRebutHistory = async (req, res) => {
    try {
        const {
            id,
        } = req.params

        const history = await prisma.history_snapshot_piece_rebut.findMany({
            where: {
                rebut_id: parseInt(id),
            },
            include: {
                history_piece_rebut: {
                    include: {
                        items: true,
                    },
                },
            },
            select: {
                users: {
                    select: {
                        id_user: true,
                        fullname: true,
                    },
                }
            },
            orderBy: {
                created_at: 'desc',
            },
        })

        res.status(200).json(history);
    } catch (error) {
        console.error("Erreur lors de la récupération de l'historique des pièces rebuts :", error)
        res.status(500).json({ message: "Erreur lors de la récupération de l'historique des pièces rebuts" });
    } res.status(500).json({ message: "Erreur lors de la récupération de l'historique" });
}

// Fonction pour récupérer facilement la liste des pièces au rebut (fonctionnelles/defectueuses)
const getAllPiecesRebut = async (req, res) => {
    try {
        const pieces = await prisma.pieces_rebut.findMany({
            // Pièces des TPE encore au rebut
            where: { parc_tpe: { statut_id: STATUT_PARC_REBUT } },
            include: {
                items: true,
                parc_tpe: true,
            },
            orderBy: {
                items: {
                    nom_piece: 'desc',
                },
            },
        });
        res.status(200).json(pieces);
    } catch (error) {
        console.error("Erreur lors de la récupération des pièces au rebut :", error)
        res.status(500).json({ message: "Erreur lors de la récupération des pièces au rebut" });
    }
}

// Fonction pour récupérer les données d'une demande de mise au rebut
const getOneDemandeRebut = async (req, res) => {
    try {
        const {
            id,
        } = req.params

        const demande = await prisma.demande_rebut.findUnique({
            where: {
                id: parseInt(id),
            },
            include: {
                forms: {
                    include: {
                        users_forms_created_byTousers: true,
                        users_forms_updated_byTousers: true,
                    },
                },
                validation_rebut: {
                    include: {
                        forms: true,
                    },
                },
            },
        })

        res.status(200).json(demande);
    } catch (error) {
        console.error("Erreur lors de la récupération d'une demande de mise au rebut :", error)
        res.status(500).json({ message: "Erreur lors de la récupération d'une demande de mise au rebut" });
    }
}

// Fonction pour modifier la liste d'une mise au rebut en attente de validation
const updateDemandeRebut = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            commentaire,
            listeRebut,
            quantite,
            userId,
            dateRebut,
            isReg,
        } = req.body

        const demandeRebut = await prisma.demande_rebut.findUnique({
            where: {
                id: parseInt(id)
            },
        })

        const rebutForm = await prisma.forms.findUnique({
            where: {
                id: parseInt(demandeRebut.form_id)
            },
        })

        if (!demandeRebut) {
            console.error('Demande de mise au rebut introuvable !')
            return res.status(404).json({ message: "Demande de mise au rebut introuvable !" });
        }
        if (demandeRebut.statut != 'en_cours' && demandeRebut.statut != 'retourne') {
            console.error('Statut de la demande de mise au rebut invalide !')
            return res.status(400).json({ message: "Statut de la demande de mise au rebut invalide !" });
        }
        if (rebutForm.is_deleted) {
            console.error('Demande de mise au rebut déjà supprimée !')
            return res.status(400).json({ message: "Demande de mise au rebut déjà supprimée !" });
        }

        const files = req.files?.files || [];
        const files_content = files.length ? files.map(file => ({
            name: file.originalname,
            path: file.path,
            type: file.mimetype,
            size: file.size
        }))
            : [];

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId)
            }
        })
        if (!utilisateur) {
            console.error('Utilisteur introuvable !')
            return res.status(404).json({ message: "Utilisateur introuvable !" });
        }

        const details = typeof listeRebut === "string" ? JSON.parse(listeRebut) : listeRebut;

        const reg = isReg == "false" ? false : true
        let dateAction = new Date()
        const dateVer = new Date(dateRebut)
        if (!isNaN(dateVer.valueOf())) {
            dateAction = new Date(dateRebut)
        }

        const updateRebut = await prisma.$transaction(async (tx) => {
            const updatedRebutForm = await tx.forms.update({
                where: {
                    id: rebutForm.id,
                },
                data: {
                    last_modified_at: dateAction,
                    updated_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                    updated_by: utilisateur.id_user,
                    is_reg: reg,
                }
            })
            const rebut = await tx.demande_rebut.update({
                where: {
                    id: demandeRebut.id,
                },
                data: {
                    statut: 'en_cours',
                    quantite: parseInt(quantite),
                    liste_rebut: JSON.stringify(details),
                }
            })
            if (files_content.length > 0) {
                await tx.fichiers.createMany({
                    data: files_content.map(fichier => ({
                        path: fichier.path,
                        filename: fichier.name,
                        originalName: fichier.name,
                        mimeType: fichier.type,
                        size: fichier.size,
                        uploaded_by: utilisateur.id_user,
                        form_id: updatedRebutForm.id,
                        type_formulaire: 'rebut',
                        role: 'demandeur',
                        created_at: dateAction,
                    }))
                })
            }

            return {
                updatedRebutForm,
                rebut,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 33 },
                include: { users: true }
            })
            const rolesValidation = await prisma.user_roles.findMany({
                where: { role_id: 31 },
                include: { users: true }
            })

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const validateurs = rolesValidation.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/demande-rebut/${updateRebut.rebut.id}`;

            const subject = `SYSLIS - MODIFICATION DE MISE AU REBUT`;
            const html = `
                    <p>Bonjour,</p>
                    <p>La demande de mise au rebut #${id} a été modifiée.</p>
                    <ul>
                    <li><strong>Nombre de TPE :</strong> ${quantite}</li>
                    </ul>
                    <br>
                    <p>Commentaire : ${commentaire_mail}<p>
                    <br>
                    <p>Retrouvez la demande à ce lien : 
                    <span>
                    <a href="${link}" target="_blank" style="background-color: #73dced; color: white; padding: 7px 12px; text-decoration: none; border-radius: 5px;">
                        Cliquez ici !
                    </a>
                    </span>
                    </p>
                    <br><br>
                    <p>Green - Pay vous remercie.</p>
                `;

            // Dédoublonnage : un utilisateur peut avoir plusieurs rôles
            const destinataires = [...new Set([...superviseurs, ...validateurs].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log(`Demande de mise au rebut ${id} modifiée avec succès par ${utilisateur.username}`)
        res.status(201).json({
            message: `Demande de mise au rebut ${id} modifiée avec succès par ${utilisateur.username}`,
            data: updateRebut,
        });
    } catch (error) {
        console.error("Erreur lors de la modification de la demande de mise au rebut :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

// Fonction pour valider une liste de mise au rebut
const validateDemandeRebut = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            commentaire,
            listeRebut,
            listeValidee,
            quantite,
            userId,
            dateValidation,
            isReg,
        } = req.body

        const demandeRebut = await prisma.demande_rebut.findUnique({
            where: {
                id: parseInt(id)
            },
        })

        const rebutForm = await prisma.forms.findUnique({
            where: {
                id: parseInt(demandeRebut.form_id)
            },
        })

        if (!demandeRebut) {
            console.error('Demande de mise au rebut introuvable !')
            return res.status(404).json({ message: "Demande de mise au rebut introuvable !" });
        }
        if (demandeRebut.statut == 'valide') {
            console.error('Demande de mise au rebut déjà validée !')
            return res.status(400).json({ message: "Demande de mise au rebut déjà validée !" });
        }
        if (demandeRebut.statut != 'en_cours') {
            console.error('Statut de la demande de mise au rebut invalide !')
            return res.status(400).json({ message: "Statut de la demande de mise au rebut invalide !" });
        }
        if (rebutForm.is_deleted) {
            console.error('Demande de mise au rebut déjà supprimée !')
            return res.status(400).json({ message: "Demande de mise au rebut déjà supprimée !" });
        }

        const files = req.files?.files || [];
        const files_content = files.length ? files.map(file => ({
            name: file.originalname,
            path: file.path,
            type: file.mimetype,
            size: file.size
        }))
            : [];

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId)
            }
        })
        if (!utilisateur) {
            console.error('Utilisteur introuvable !')
            return res.status(404).json({ message: "Utilisateur introuvable !" });
        }

        const details = typeof listeRebut === "string" ? JSON.parse(listeRebut) : listeRebut;
        const detailsValidee = typeof listeValidee === "string" ? JSON.parse(listeValidee) : listeValidee;

        const reg = isReg == "false" ? false : true
        let dateAction = new Date()
        const dateVer = new Date(dateValidation)
        if (!isNaN(dateVer.valueOf())) {
            dateAction = new Date(dateValidation)
        }

        const validationRebut = await prisma.$transaction(async (tx) => {
            const validationForm = await tx.forms.create({
                data: {
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    created_by: utilisateur.id_user,
                    nom_user: utilisateur.fullname,
                    commentaire,
                    is_reg: reg,
                    type: 'validation_rebut',
                }
            })
            const validation = await tx.validation_rebut.create({
                data: {
                    demande_id: demandeRebut.id,
                    form_id: validationForm.id,
                    type: 'validation',
                    quantite: parseInt(quantite),
                    liste_rebut: JSON.stringify(detailsValidee),
                }
            })

            const rebut = await tx.demande_rebut.update({
                where: {
                    id: demandeRebut.id,
                },
                data: {
                    statut: 'valide',
                    liste_rebut: JSON.stringify(details),
                }
            })

            if (files_content.length > 0) {
                await tx.fichiers.createMany({
                    data: files_content.map(fichier => ({
                        path: fichier.path,
                        filename: fichier.name,
                        originalName: fichier.name,
                        mimeType: fichier.type,
                        size: fichier.size,
                        uploaded_by: utilisateur.id_user,
                        form_id: validationForm.id,
                        type_formulaire: 'rebut',
                        role: 'validateur',
                        created_at: dateAction,
                    }))
                })
            }

            return {
                validationForm,
                validation,
                rebut,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 33 },
                include: { users: true }
            })
            const rolesDemandeur = await prisma.user_roles.findMany({
                where: { role_id: 30 },
                include: { users: true }
            })

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const demandeurs = rolesDemandeur.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/demande-rebut/${validationRebut.rebut.id}`;

            const subject = `SYSLIS - VALIDATION DE MISE AU REBUT`;
            const html = `
                    <p>Bonjour,</p>
                    <p>La demande de mise au rebut #${id} a été validée.</p>
                    <ul>
                    <li><strong>Nombre de TPE :</strong> ${quantite}</li>
                    </ul>
                    <br>
                    <p>Commentaire : ${commentaire_mail}<p>
                    <br>
                    <p>Retrouvez la demande à ce lien : 
                    <span>
                    <a href="${link}" target="_blank" style="background-color: #73dced; color: white; padding: 7px 12px; text-decoration: none; border-radius: 5px;">
                        Cliquez ici !
                    </a>
                    </span>
                    </p>
                    <br><br>
                    <p>Green - Pay vous remercie.</p>
                `;

            // Dédoublonnage : un utilisateur peut avoir plusieurs rôles
            const destinataires = [...new Set([...superviseurs, ...demandeurs].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log(`Demande de mise au rebut ${id} validée avec succès par ${utilisateur.username}`)
        res.status(201).json({
            message: `Demande de mise au rebut ${id} validée avec succès par ${utilisateur.username}`,
            data: validationRebut,
        });
    } catch (error) {
        console.error("Erreur lors de la validation de la demande de mise au rebut :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

// Fonction pour cloturer une demande de décommisssionnement: Cela créera en même temps une nouvelle session rebut pour chaque TPE de la liste et devra update leur statut dans le parc
// const cloturerDemandeRebut = async (req, res) => {
//     try {
//         const {
//             id
//         } = req.params
//         const {
//             commentaire,
//             listeValidee,
//             quantite,
//             userId,
//             dateValidation,
//             isReg,
//         } = req.body

//         const demandeRebut = await prisma.demande_rebut.findUnique({
//             where: {
//                 id: parseInt(id)
//             },
//         })

//         if (!demandeRebut) {
//             console.error('Demande de mise au rebut introuvable !')
//             return res.status(404).json({ message: "Demande de mise au rebut introuvable !" });
//         }
//         if (demandeRebut.statut != 'valide') {
//             console.error('Statut de la demande de mise au rebut invalide !')
//             return res.status(400).json({ message: "Statut de la demande de mise au rebut invalide !" });
//         }

//         const rebutForm = await prisma.forms.findUnique({
//             where: {
//                 id: parseInt(demandeRebut.form_id)
//             },
//         })

//         if (rebutForm.is_deleted) {
//             console.error('Demande de mise au rebut déjà supprimée !')
//             return res.status(400).json({ message: "Demande de mise au rebut déjà supprimée !" });
//         }

//         const utilisateur = await prisma.users.findUnique({
//             where: {
//                 id_user: parseInt(userId)
//             }
//         })
//         if (!utilisateur) {
//             console.error('Utilisteur introuvable !')
//             return res.status(404).json({ message: "Utilisateur introuvable !" });
//         }

//         const reg = isReg == "false" || isReg == false ? false : true
//         let dateAction = new Date()
//         const dateVer = new Date(dateValidation)
//         if (!isNaN(dateVer.valueOf())) {
//             dateAction = new Date(dateValidation)
//         }

//         const detailsValidee = typeof listeValidee === "string" ? JSON.parse(listeValidee) : listeValidee;

//         const pieceData = []
//         const historyData = []

//         for (const terminal of detailsValidee) {
//             const piecesFonc = terminal.pieces_recuperees
//             const piecesDef = terminal.pieces_defectueuses

//             const duplicates = piecesFonc.filter(id =>
//                 piecesDef.includes(id)
//             );

//             if (duplicates.length) {
//                 console.log(`Le terminal ${terminal.terminalSN} présentes des pièces à la fois fonctionnelles et défectueuses.`)
//                 return res.status(400).json({
//                     message: `Le terminal ${terminal.terminalSN} présentes des pièces à la fois fonctionnelles et défectueuses.`
//                 });
//             }

//             if (Array.isArray(piecesFonc)) {
//                 pieceData.push(
//                     ...piecesFonc.map(pieceId => ({
//                         piece_id: pieceId,
//                         etat: 'fonctionnel',
//                         created_by: utilisateur.id_user,
//                         created_at: dateAction,
//                         serial: terminal.terminalSN,
//                     }))
//                 );
//                 historyData.push(
//                     ...piecesFonc.map(pieceId => ({
//                         piece_id: pieceId,
//                         etat: 'fonctionnel',
//                     }))
//                 )
//             }

//             if (Array.isArray(piecesDef)) {
//                 pieceData.push(
//                     ...piecesDef.map(pieceId => ({
//                         piece_id: pieceId,
//                         etat: 'defectueux',
//                         created_by: utilisateur.id_user,
//                         created_at: dateAction,
//                         serial: terminal.terminalSN,
//                     }))
//                 );
//                 historyData.push(
//                     ...piecesDef.map(pieceId => ({
//                         piece_id: pieceId,
//                         etat: 'defectueux',
//                     }))
//                 )
//             }
//         }

//         let allTpes = null
//         // Récupérer les SN de la liste
//         const serials = detailsValidee.map(item => item.terminalSN);

//         const cloture = await prisma.$transaction(async (tx) => {

//             // 1. Create only missing ones
//             await tx.parc_tpe.createMany({
//                 data: serials.map(item => ({
//                     serial_number: item,
//                     created_by: utilisateur.id_user,
//                     created_at: dateAction,
//                     last_modified_at: dateAction,
//                     statut_id: 5,
//                 })),
//                 skipDuplicates: true
//             });

//             // 2. Update ALL (existing + newly created)
//             await tx.parc_tpe.updateMany({
//                 where: {
//                     serial_number: { in: serials }
//                 },
//                 data: {
//                     updated_by: utilisateur.id_user,
//                     updated_at: dateAction,
//                     last_modified_at: dateAction,
//                     statut_id: 5,
//                 }
//             });

//             // Récupérer tous les TPE du parc maintenant qu'ils sont créés ou updated
//             allTpes = await tx.parc_tpe.findMany({
//                 where: {
//                     serial_number: { in: serials }
//                 },
//                 select: {
//                     id: true,
//                     serial_number: true
//                 }
//             });

//             // Créer les nouveaux historiques pour chaque TPE mis à jour ou nouvellement créé
//             await tx.history_tpe.createMany({
//                 data: allTpes.map(tpe => ({
//                     id_tpe: tpe.id,
//                     created_by: utilisateur.id_user,
//                     created_at: dateAction,
//                     statut_id: 5,
//                     form_id: rebutForm.id,
//                 }))
//             });

//             // Création des sessions rebuts pour chaque TPE
//             const rebutSessions = await Promise.all(
//                 allTpes.map(tpe =>
//                     tx.sn_rebut.create({
//                         data: {
//                             sn_id: tpe.id,
//                             created_at: dateAction,
//                             last_modified_at: dateAction,
//                             created_by: utilisateur.id_user,
//                         }
//                     })
//                 )
//             )

//             // Création des snapshots des pièces pour chaque TPE mis au rebut
//             const snapshots = await Promise.all(
//                 rebutSessions.map(session =>
//                     tx.history_snapshot_piece_rebut.create({
//                         data: {
//                             rebut_id: session.id,
//                             created_by: utilisateur.id_user,
//                             created_at: dateAction,
//                         }
//                     })
//                 )
//             )

//             // Créer les pieces rebuts pour chaque TPE du par nouvellement mis au rebut
//             await Promise.all(
//                 allTpes.map(tpe =>
//                     tx.pieces_rebut.createMany({
//                         data: pieceData.map(item => {
//                             if (item.serial == tpe.serial_number) {
//                                 return {
//                                     ...item,
//                                     sn_id: tpe.id,
//                                 }
//                             }
//                         })
//                     })
//                 )
//             );

//             // Enregistrement des historiques des pièces rebuts
//             await Promise.all(
//                 snapshots.map(snap =>
//                     tx.history_piece_rebut.createMany({
//                         data: historyData.map(item => ({
//                             ...item,
//                             snap_id: snap.id,
//                         }))
//                     })
//                 )
//             )


//             return {
//                 allTpes,
//                 rebut_sessions,
//                 snapshots,
//             }
//         })

//     } catch (error) {

//     }
// }

// Clôture d'une demande de mise au rebut.
const cloturerDemandeRebut = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            commentaire,
            listeValidee,
            quantite,
            userId,
            dateValidation,
            // isReg,
        } = req.body;

        const REBUT_STATUT_ID = 5; // statut "rebut"

        const demandeId = parseInt(id, 10);
        if (Number.isNaN(demandeId)) {
            console.error("Identifiant de demande invalide.")
            return res.status(400).json({ message: "Identifiant de demande invalide." });
        }

        // 1. Charger et valider la demande AVANT d'accéder à ses champs
        const demandeRebut = await prisma.demande_rebut.findUnique({
            where: { id: demandeId },
        });
        if (!demandeRebut) {
            console.error("Demande de mise au rebut introuvable !")
            return res.status(404).json({ message: "Demande de mise au rebut introuvable !" });
        }
        if (demandeRebut.statut !== "valide") {
            console.error("Statut de la demande de mise au rebut invalide !")
            return res.status(400).json({ message: "Statut de la demande de mise au rebut invalide !" });
        }

        const rebutForm = await prisma.forms.findUnique({
            where: { id: parseInt(demandeRebut.form_id, 10) },
        });
        if (!rebutForm) {
            console.error("Formulaire de rebut introuvable !")
            return res.status(404).json({ message: "Formulaire de rebut introuvable !" });
        }
        if (rebutForm.is_deleted) {
            console.error("Demande de mise au rebut déjà supprimée !")
            return res.status(400).json({ message: "Demande de mise au rebut déjà supprimée !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: { id_user: parseInt(userId, 10) },
        });
        if (!utilisateur) {
            console.error("Utilisateur introuvable !")
            return res.status(404).json({ message: "Utilisateur introuvable !" });
        }

        // Date d'action
        let dateAction = new Date();
        const dateVer = new Date(dateValidation);
        if (!Number.isNaN(dateVer.valueOf())) {
            dateAction = dateVer;
        }

        // 2. Parser et valider la liste AVANT la transaction
        const detailsValidee =
            typeof listeValidee === "string" ? JSON.parse(listeValidee) : listeValidee;
        if (!Array.isArray(detailsValidee) || detailsValidee.length === 0) {
            return res.status(400).json({ message: "Liste validée vide ou invalide." });
        }

        // TPE d'un décom rouvert, en attente de nouvelle clôture : pas de mise au rebut
        const enCorrection = await getSnEnCorrection(
            (Array.isArray(detailsValidee) ? detailsValidee : []).map((item) => String(item?.terminalSN ?? '').trim()).filter(Boolean)
        )
        if (enCorrection.size > 0) {
            return res.status(400).json({ message: `TPE en cours de correction dans leur décommissionnement : ${[...enCorrection].join(', ')}` });
        }

        // On garde les pièces groupées PAR terminal pour pouvoir relier
        // chaque pièce à la bonne session / au bon snapshot plus tard.
        const terminaux = [];
        for (const terminal of detailsValidee) {
            const piecesFonc = Array.isArray(terminal.pieces_recuperees)
                ? terminal.pieces_recuperees
                : [];
            const piecesDef = Array.isArray(terminal.pieces_defectueuses)
                ? terminal.pieces_defectueuses
                : [];

            // une pièce ne peut pas être à la fois fonctionnelle et défectueuse
            const duplicates = piecesFonc.filter((pieceId) => piecesDef.includes(pieceId));
            if (duplicates.length) {
                // return ICI fonctionne car on est dans le corps de la fonction (pas un forEach)
                return res.status(400).json({
                    message: `Le terminal ${terminal.terminalSN} présente des pièces à la fois fonctionnelles et défectueuses.`,
                });
            }

            const pieces = [
                ...piecesFonc.map((pieceId) => ({ piece_id: pieceId, etat: "fonctionnel" })),
                ...piecesDef.map((pieceId) => ({ piece_id: pieceId, etat: "defectueux" })),
            ];

            terminaux.push({ serial: terminal.terminalSN, pieces });
        }

        const serials = terminaux.map((t) => t.serial);

        // Modèle de chaque TPE : listes enregistrées côté serveur (validation, puis demande), sinon celui du formulaire.
        // Il est vérifié avant écriture ; un modèle déjà enregistré au parc n'est jamais écrasé.
        const derniereValidation = await prisma.validation_rebut.findFirst({
            where: { demande_id: demandeId, type: 'validation' },
            orderBy: { id: 'desc' },
            select: { liste_rebut: true },
        });
        const modelesEnregistres = new Map();
        for (const liste of [derniereValidation?.liste_rebut, demandeRebut.liste_rebut]) {
            if (!liste) continue;
            for (const item of JSON.parse(liste)) {
                const sn = String(item.terminalSN);
                if (!modelesEnregistres.get(sn) && toModelId(item.modele)) modelesEnregistres.set(sn, toModelId(item.modele));
            }
        }
        const terminauxModele = detailsValidee.map((terminal) => ({
            serial: String(terminal.terminalSN),
            modelId: modelesEnregistres.get(String(terminal.terminalSN)) || toModelId(terminal.modele),
        }));
        const erreurModele = await verifierModelesExistants(prisma, terminauxModele);
        if (erreurModele) {
            console.error(erreurModele);
            return res.status(400).json({ message: erreurModele });
        }

        // 3. Toutes les écritures dans UNE transaction, en séquentiel
        const result = await prisma.$transaction(async (tx) => {

            const clotureForm = await tx.forms.create({
                data: {
                    commentaire,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    created_by: utilisateur.id_user,
                    nom_user: utilisateur.fullname,
                    type: 'validation_rebut',
                }
            })
            const cloture = await tx.validation_rebut.create({
                data: {
                    demande_id: demandeId,
                    form_id: clotureForm.id,
                    type: 'cloture',
                    quantite,
                    liste_rebut: JSON.stringify(listeValidee),
                }
            })
            
            // Créer les parc_tpe manquants avec leur modèle, compléter le modèle des TPE existants sans modèle
            await creerTpesEtCompleterModeles(tx, terminauxModele, {
                created_by: utilisateur.id_user,
                created_at: dateAction,
                last_modified_at: dateAction,
                statut_id: REBUT_STATUT_ID,
            });

            // Mettre TOUS les TPE (existants + nouveaux) au statut rebut
            await tx.parc_tpe.updateMany({
                where: { serial_number: { in: serials } },
                data: {
                    updated_by: utilisateur.id_user,
                    updated_at: dateAction,
                    last_modified_at: dateAction,
                    statut_id: REBUT_STATUT_ID,
                },
            });

            // Récupérer les ids
            const allTpes = await tx.parc_tpe.findMany({
                where: { serial_number: { in: serials } },
                select: { id: true, serial_number: true },
            });
            const tpeBySerial = new Map(allTpes.map((tpe) => [tpe.serial_number, tpe]));

            // Historique du changement de statut parc
            await tx.history_tpe.createMany({
                data: allTpes.map((tpe) => ({
                    id_tpe: tpe.id,
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    statut_id: REBUT_STATUT_ID,
                    form_id: rebutForm.id, // était "decomForm.id" (non défini)
                })),
            });

            // Par terminal : session -> snapshot -> pièces -> historique pièces.
            // Séquentiel : on a besoin des ids générés, et un client tx
            // ne doit pas être utilisé en parallèle (single connection).
            for (const t of terminaux) {
                const tpe = tpeBySerial.get(t.serial);
                if (!tpe) continue;

                // create() (et non createMany) car on a besoin de l'id retourné
                const session = await tx.sn_rebut.create({
                    data: {
                        sn_id: tpe.id,
                        created_at: dateAction,
                        last_modified_at: dateAction,
                        created_by: utilisateur.id_user,
                    },
                });

                const snapshot = await tx.history_snapshot_piece_rebut.create({
                    data: {
                        rebut_id: session.id,
                        created_by: utilisateur.id_user,
                        created_at: dateAction,
                    },
                });

                if (t.pieces.length) {
                    await tx.pieces_rebut.createMany({
                        data: t.pieces.map((p) => ({
                            piece_id: p.piece_id,
                            etat: p.etat,
                            sn_id: tpe.id,
                            created_by: utilisateur.id_user,
                            created_at: dateAction,
                        })),
                    });

                    await tx.history_piece_rebut.createMany({
                        data: t.pieces.map((p) => ({
                            piece_id: p.piece_id,
                            etat: p.etat,
                            snap_id: snapshot.id,
                        })),
                    });
                }
            }

            // CONFIRM: clôturer la demande elle-même (valeur de statut à adapter)
            await tx.demande_rebut.update({
                where: { id: demandeId },
                data: {
                    statut: 'clos', // CONFIRM: la valeur attendue par votre schéma
                },
            });

            return { tpe_traites: allTpes.length };
        });

        console.log(`Demande de mise au rebut ${demandeId} clôturée avec succès par ${utilisateur.username}.`)
        return res.status(200).json({
            message: `Demande de mise au rebut ${demandeId} clôturée avec succès par ${utilisateur.username}.`,
            ...result,
        });
    } catch (error) {
        console.error("Erreur lors de la clôture de la demande de rebut :", error);
        return res
            .status(500)
            .json({ message: "Erreur interne lors de la clôture de la demande de rebut." });
    }
};

module.exports = {
    downloadTemplateRebut,
    extractRebut,
    demandeRebut,
    getAllDemandesRebut,
    getAllTpeRebuts,
    getTpeRebutDetails,
    changeLotPiece,
    recupPieceFonc,
    getAllPiecesRebut,
    getStocksPourRebut,
    createStockFromRebut,
    getOneDemandeRebut,
    updateDemandeRebut,
    validateDemandeRebut,
    cloturerDemandeRebut,
}