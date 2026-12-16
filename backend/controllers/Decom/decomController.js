const TEST_ENV = require("../../utils/consts")
const { echapperHtml } = require("../../utils/securiteHtml");

const puppeteer = require("puppeteer");
const fs = require("fs");
const path = require("path");
const prisma = require('../../prisma/client');
const cloudinary = require("../../config/clouddinaryConifg");
const { get } = require("http");
const { urlToHttpOptions } = require("url");
const { type } = require("os");
const sendMail = require("../../utils/emailSender");
const archiver = require("archiver");
const ExcelJS = require("exceljs");
const { avancerDecomApresReceptionReparation } = require("./reparationTpeController");
const { STATUTS_PARC_REPARATION, cloturerSessionsReparation } = require("../../utils/sessionReparation");
const { STATUT_PARC_REBUT, cloturerSessionRebut } = require("../../utils/sessionRebut");
const {
    ErreurMetier,
    recalculerStatutDecom,
    creerSuiviRebutEtReparation,
    instantaneTpesDecom,
    reclotureTpesCorriges,
    verifierPiecesRebut,
} = require("./correctionDecomController");
const {
    toModelId,
    verifierModelesExistants,
    getTpesParc,
    creerTpesEtCompleterModeles,
} = require("../../utils/parcTpeModele");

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
// GENERAL_URL va être utilisée dans les mails envoyés pour pouvoir rediriger correctement l'utilisateur vers la page avec le bon lien
// En test GENERAL_URL doit avoir la valeur de localUrl et celle de baseUrl lors du deploiement.
let GENERAL_URL = baseUrl
let test_env = TEST_ENV
if (test_env) {
    GENERAL_URL = localUrl
}

// Les champs FormData arrivent en chaîne ("true" / "false")
const toBoolean = (value) => value === true || value === 'true' || value === '1' || value === 1

// Statut parc des TPE à l'entrée dans un décom :
// attente_decom (8) pour un décom classique, decom_remplacement (16) pour un décom de remplacement
const STATUT_ATTENTE_DECOM = 8
const STATUT_DECOM_REMPLACEMENT = 16
const getStatutEntreeDecom = (isRemplacement) => isRemplacement ? STATUT_DECOM_REMPLACEMENT : STATUT_ATTENTE_DECOM

// Vérifie que chaque TPE de la liste a un modèle existant (model_piece) et normalise item.modele en nombre.
// Retourne un message d'erreur, ou null si tout est correct.
const verifierModelesDecom = async (details) => {
    if (!Array.isArray(details) || details.length === 0) {
        return "Liste de décommissionnement vide ou invalide !"
    }
    const sansModele = details.find((item) => !Number(item.modele))
    if (sansModele) {
        return `Modèle manquant pour le TPE ${sansModele.terminalSN} !`
    }
    const ids = [...new Set(details.map((item) => Number(item.modele)))]
    const modeles = await prisma.model_piece.findMany({
        where: { id_model: { in: ids } },
        select: { id_model: true },
    })
    const existants = new Set(modeles.map((m) => m.id_model))
    const inconnu = details.find((item) => !existants.has(Number(item.modele)))
    if (inconnu) {
        return `Modèle invalide pour le TPE ${inconnu.terminalSN} !`
    }
    details.forEach((item) => { item.modele = Number(item.modele) })
    return null
}

const faireDecom = async (req, res) => {
    try {
        const {
            commentaire,
            listeDecom,
            quantite,
            userId,
            dateDecom,
            isRemplacement,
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

        const details = typeof listeDecom === "string" ? JSON.parse(listeDecom) : listeDecom;

        // Chaque TPE doit avoir un modèle : il sera enregistré au parc lors de la validation (validationListeDecom)
        const erreurModele = await verifierModelesDecom(details)
        if (erreurModele) {
            console.error(erreurModele)
            return res.status(400).json({ message: erreurModele });
        }

        let isReg = false
        let dateAction = new Date()
        const dateVer = new Date(dateDecom)
        if (!isNaN(dateVer.valueOf())) {
            dateAction = new Date(dateDecom)
            isReg = true
        }

        // Le parc (parc_tpe / history_tpe) n'est pas modifié ici : les TPE sont créés / mis à jour
        // uniquement à la validation de la liste (validationListeDecom).
        const decom = await prisma.$transaction(async (tx) => {
            const decomForm = await tx.forms.create({
                data: {
                    type: 'decom',
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                    created_by: utilisateur.id_user,
                    is_reg: isReg,
                }
            })
            const nouveauDecom = await tx.form_decom.create({
                data: {
                    statut: 'en_cours',
                    quantite: Number(quantite),
                    liste_decom: JSON.stringify(details),
                    form_id: decomForm.id,
                    is_remplacement: toBoolean(isRemplacement),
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
                        uploaded_by: +userId,
                        form_id: decomForm.id,
                        type_formulaire: 'decom',
                        role: 'livreur',
                        created_at: dateAction,
                    }))
                })
            }

            return {
                decomForm,
                nouveauDecom,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 26 },
                include: { users: true }
            })
            const rolesReception = await prisma.user_roles.findMany({
                where: { role_id: 24 },
                include: { users: true }
            })

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const receveurs = rolesReception.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/decom-details/${decom.nouveauDecom.id}`;

            let subject = `SYSLIS - NOUVEAU DECOMMISSIONNEMENT`;
            let html = `
                <p>Bonjour,</p>
                <p>Un nouveau décommissionnement a été soumis.</p>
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
            if (isReg) {
                subject = `SYSLIS - RÉGULARISATION DECOMMISSIONNEMENT`;
                html = `
                <p>Bonjour,</p>
                <p>Une régularisation de décommissionnement a été soumise.</p>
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
            const destinataires = [...new Set([...superviseurs, ...receveurs].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log("Décommissionnement enregistré avec succès ! ")
        res.status(201).json({
            message: "Décommissionnement enregistré avec succès !",
            data: decom,
        });
    } catch (error) {
        console.error("Erreur lors du décommissionnement :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const getAllDecoms = async (req, res) => {
    try {
        const decoms = await prisma.form_decom.findMany({
            include: {
                forms: true,
                reception_decom: {
                    include: {
                        forms: true,
                    },
                },
                retour_decom: {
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

        res.status(200).json(decoms);
    } catch (error) {
        console.error("Erreur lors de la récupération des décoms :", error)
        res.status(500).json({ message: "Erreur lors de la récupération des décoms" });
    }
}

const getOneDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id)
            }, include: {
                forms: true,
                reception_decom: {
                    include: {
                        forms: true,
                    },
                },
                retour_decom: {
                    include: {
                        forms: true,
                    },
                },
                livraison_param_decom: {
                    include: {
                        forms: true,
                    },
                },
                reparation_tpe: {
                    include: {
                        forms: true,
                        validation_reparation_tpe: true,
                    },
                },
            },
        })
        console.log(`Décommissionnement ${id}`)
        res.status(200).json(decom);
    } catch (error) {
        console.error("Erreur lors de la récupération du décommissionnement : ", error)
        res.status(500).json({ message: "Erreur lors de la récupération du décommissionnement : " });
    }
}

const modifyDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            commentaire,
            listeDecom,
            quantite,
            userId,
            isRemplacement,
        } = req.body

        const files = req.files?.files || [];
        const files_content = files.length
            ? files.map(file => ({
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

        const details = typeof listeDecom === "string"
            ? JSON.parse(listeDecom)
            : listeDecom;

        // Chaque TPE doit avoir un modèle : il sera enregistré au parc lors de la validation (validationListeDecom)
        const erreurModele = await verifierModelesDecom(details)
        if (erreurModele) {
            console.error(erreurModele)
            return res.status(400).json({ message: erreurModele });
        }

        const dateAction = new Date()

        const decomActuel = await prisma.form_decom.findUnique({
            where: { id: parseInt(id) },
            select: { is_remplacement: true },
        })
        if (!decomActuel) {
            console.error('Décommissionnement introuvable !')
            return res.status(404).json({ message: "Décommissionnement introuvable !" });
        }

        const updatedDecom = await prisma.$transaction(async (tx) => {
            const decom = await tx.form_decom.findUnique({
                where: {
                    id: parseInt(id)
                }
            })
            const decomForm = await tx.forms.findUnique({
                where: {
                    id: decom.form_id
                }
            })
            await tx.forms.update({
                where: {
                    id: decomForm.id
                },
                data: {
                    updated_by: utilisateur.id_user,
                    updated_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                },
            })
            await tx.form_decom.update({
                where: {
                    id: parseInt(id)
                },
                data: {
                    statut: 'en_cours',
                    quantite: Number(quantite),
                    liste_decom: JSON.stringify(details),
                    // On ne touche à l'option que si elle est envoyée
                    ...(isRemplacement !== undefined && { is_remplacement: toBoolean(isRemplacement) }),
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
                        uploaded_by: +userId,
                        form_id: decomForm.id,
                        type_formulaire: 'decom',
                        role: 'livreur',
                        created_at: dateAction,
                    }))
                })
            }

            // Le parc n'est pas modifié ici : les TPE sont créés / mis à jour à la validation (validationListeDecom).

            return {
                decomForm, decom
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 26 },
                include: { users: true }
            })
            const rolesReception = await prisma.user_roles.findMany({
                where: { role_id: 24 },
                include: { users: true }
            })

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const receveurs = rolesReception.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/decom-details/${updatedDecom.decom.id}`;

            const subject = `SYSLIS - MODIFICATION DECOMMISSIONNEMENT`;
            const html = `
                <p>Bonjour,</p>
                <p>Le décommissionnement ${updatedDecom.decom.id} a été modifié.</p>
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
            const destinataires = [...new Set([...superviseurs, ...receveurs].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log("Décommissionnement modifié avec succès ! ")
        res.status(201).json({
            message: "Décommissionnement modifié avec succès",
            data: updatedDecom,
        });

    } catch (error) {
        console.error("Erreur lors de la modification du décommissionnement :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const cancelDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            userId,
        } = req.body

        const dateAction = new Date()

        const canceledDecom = await prisma.$transaction(async (tx) => {
            const decom = await tx.form_decom.findUnique({
                where: {
                    id: parseInt(id)
                }
            })
            if (!decom) {
                console.error('Décommissionnement introuvable !')
                return res.status(404).json({ message: "decom introuvable !" });
            }
            const decomForm = await tx.forms.findUnique({
                where: {
                    id: decom.form_id
                }
            })
            if (decomForm.is_deleted) {
                console.error('Décommissionnement déjà annulé !')
                return res.status(400).json({ message: "Décommissionnement déjà annulé !" });
            }
            await tx.forms.update({
                where: {
                    id: decom.form_id
                },
                data: {
                    updated_by: parseInt(userId),
                    updated_at: dateAction,
                    last_modified_at: dateAction,
                    is_deleted: true
                }
            });
            await tx.fichiers.updateMany({
                where: {
                    form_id: decom.form_id,
                },
                data: {
                    is_deleted: true,
                }
            })
            return {
                decom,
                decomForm,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 26 },
                include: { users: true }
            })
            const rolesReception = await prisma.user_roles.findMany({
                where: { role_id: 24 },
                include: { users: true }
            })

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const receveurs = rolesReception.map(us => us.users.email)

            const url = GENERAL_URL
            const link = `${url}/decom-details/${canceledDecom.decom.id}`;

            const subject = `SYSLIS - ANNULATION DECOMMISSIONNEMENT`;
            const html = `
                <p>Bonjour,</p>
                    <p>Le décommissionnement ${canceledDecom.decom.id} a été annulé.</p>
                    <p><strong>Plus d'actions ne seront menées sur cette demande</strong</p>
                    <br>
                    <br>
                    <br>
                    <p>Green - Pay vous remercie.</p>
            `;

            // Dédoublonnage : un utilisateur peut avoir plusieurs rôles
            const destinataires = [...new Set([...superviseurs, ...receveurs].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log(`Décommissionnement annulé avec succès par : ${userId}! `)
        res.status(201).json({
            message: "Décommissionnement annulé avec succès",
            data: canceledDecom,
        });
    } catch (error) {
        console.error("Erreur lors de l'annulation du décommissionnement :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const receptionDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            userId,
            commentaire,
            date_reception,
        } = req.body

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id),
            },
        })
        if (!decom) {
            console.error('Erreur: décommissionnement introuvale !')
            return res.status(404).json({ message: "decom introuvable !" });
        }
        if (decom.statut != 'en_cours') {
            console.error('Statut de décommissionnement non conforme !')
            return res.status(400).json({ message: "Statut de décommissionnement non conforme !" });
        }
        const decomForm = await prisma.forms.findUnique({
            where: {
                id: decom.form_id
            }
        })
        if (decomForm.is_deleted) {
            console.error('Décommissionnement annulé !')
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId),
            },
        })
        if (!utilisateur) {
            console.error('Utilisateur non enregistré !')
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }

        let isReg = false
        let dateAction = new Date()
        const dateVer = new Date(date_reception)
        if (!isNaN(dateVer.valueOf())) {
            dateAction = addOneSecond(date_reception)
            isReg = true
        }

        const detailsListe = typeof decom.liste_decom === "string"
            ? JSON.parse(decom.liste_decom)
            : decom.liste_decom;

        const serials = detailsListe.map((t) => t.terminalSN);

        const STATUT_DECOM = 12

        const operation = await prisma.$transaction(async (tx) => {
            const receptionForm = await tx.forms.create({
                data: {
                    type: 'reception_decom',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                    is_reg: isReg,
                }
            })
            const reception = await tx.reception_decom.create({
                data: {
                    form_id: receptionForm.id,
                    decom_id: decom.id,
                    type: 'reception',
                }
            })
            await tx.form_decom.update({
                where: {
                    id: decom.id,
                },
                data: {
                    statut: 'recu',
                },
            })

            return {
                receptionForm,
                reception,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesDecom = await prisma.user_roles.findMany({
                where: { role_id: 23 },
                include: { users: true }
            })
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 26 },
                include: { users: true }
            })
            // NOTE: removed the role_id 25 (verificateurs) query — it was fetched but
            // never used. Re-add it here and include it in the mail loop if needed.

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const decoms = rolesDecom.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/decom-details/${decom.id}`;

            const subject = `SYSLIS - RECEPTION TPE DECOM`;
            // FIX #1: was ${quantite} (undefined in this scope → ReferenceError).
            const html = `
                <p>Bonjour,</p>
                <p>Les TPE du lot ${id} ont été réceptionnés par ${echapperHtml(utilisateur.fullname)}.</p>
                <ul>
                <li><strong>Nombre de TPE :</strong> ${detailsListe.length}</li>
                </ul>
                <br>
                <p>Commentaire : ${commentaire_mail}<p>
                <br>
                <p>Retrouvez la livraison à ce lien : 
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
            const destinataires = [...new Set([...superviseurs, ...decoms].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log(`Réception du lot de décommissionnement ${decom.id} effectué avec succès par ${utilisateur.username} !`)
        res.status(201).json({
            message: 'Liste de décom réceptionnée avec succès !',
            data: operation,
        });

    } catch (error) {
        console.error(`Erreur lors de la réception du lot de décommissionnement :`, error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const transmisDecomMaintenance = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            userId,
            commentaire,
            date_transmission,
        } = req.body

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id),
            },
            include: {
                reception_decom: true,
            },
        })
        if (!decom) {
            console.error('Erreur: décommissionnement introuvable !')
            return res.status(404).json({ message: "decom introuvable !" });
        }
        if (decom.statut == 'transmis_decom') {
            console.error('Décommissionnement déjà transmis à la maintenance !')
            return res.status(400).json({ message: "Décommissionnement déjà transmis à la maintenance !" });
        }
        if (decom.statut != 'valide_decom') {
            console.error('Statut de décommissionnement non conforme !')
            return res.status(400).json({ message: "Statut de décommissionnement non conforme !" });
        }
        const decomForm = await prisma.forms.findUnique({
            where: {
                id: decom.form_id
            }
        })
        if (decomForm.is_deleted) {
            console.error('Décommissionnement annulé !')
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId),
            },
        })
        if (!utilisateur) {
            console.error('Utilisateur non enregistré !')
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }

        // Régularisation : si une date valide est fournie, elle remplace la date du jour
        let isReg = false
        let dateAction = new Date()
        const dateVer = new Date(date_transmission)
        if (date_transmission && !isNaN(dateVer.valueOf())) {
            dateAction = dateVer
            isReg = true
        }

        // On transmet uniquement la liste validée (dernière validation enregistrée)
        const validation = decom.reception_decom
            .filter((item) => item.type === 'validation')
            .at(-1)
        const listeValidee = validation?.liste_decom
            ? (typeof validation.liste_decom === "string" ? JSON.parse(validation.liste_decom) : validation.liste_decom)
            : []
        if (listeValidee.length == 0) {
            console.error('Aucun TPE validé à transmettre !')
            return res.status(400).json({ message: "Aucun TPE validé à transmettre !" });
        }

        const operation = await prisma.$transaction(async (tx) => {
            const transmissionForm = await tx.forms.create({
                data: {
                    type: 'reception_decom',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                    is_reg: isReg,
                }
            })
            const transmission = await tx.reception_decom.create({
                data: {
                    form_id: transmissionForm.id,
                    decom_id: decom.id,
                    type: 'transmission_maintenance',
                    quantite: listeValidee.length,
                    liste_decom: JSON.stringify(listeValidee),
                }
            })
            await tx.form_decom.update({
                where: {
                    id: decom.id,
                },
                data: {
                    statut: 'transmis_decom',
                },
            })

            return {
                transmissionForm,
                transmission,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler la transmission.
        try {
            const rolesMaintenance = await prisma.user_roles.findMany({
                where: { role_id: 25 },
                include: { users: true }
            })
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 26 },
                include: { users: true }
            })

            const maintenance = rolesMaintenance.map(us => us.users.email)
            const superviseurs = rolesSupervision.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/decom-details/${decom.id}`;

            const subject = `SYSLIS - TRANSMISSION TPE DECOM A LA MAINTENANCE`;
            const html = `
                <p>Bonjour,</p>
                <p>Les TPE validés du lot ${id} ont été transmis à la maintenance par ${echapperHtml(utilisateur.fullname)}.</p>
                <ul>
                <li><strong>Nombre de TPE :</strong> ${listeValidee.length}</li>
                </ul>
                <br>
                <p>Commentaire : ${commentaire_mail}<p>
                <br>
                <p>Retrouvez le décommissionnement à ce lien : 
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
            const destinataires = [...new Set([...maintenance, ...superviseurs].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log(`Transmission à la maintenance du lot de décommissionnement ${decom.id} effectuée avec succès par ${utilisateur.username} !`)
        res.status(201).json({
            message: 'Liste de décom transmise à la maintenance avec succès !',
            data: operation,
        });

    } catch (error) {
        console.error(`Erreur lors de la transmission du lot de décommissionnement à la maintenance :`, error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const validationListeDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            commentaire,
            listeDecom,
            listeValidee,
            quantite,
            userId,
            dateReception,
        } = req.body

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id)
            },
        })
        if (!decom) {
            console.error('Décommissionnement introuvable !')
            return res.status(404).json({ message: "Décommissionnement introuvable !" });
        }

        const decomForm = await prisma.forms.findUnique({
            where: {
                id: parseInt(decom.form_id)
            },
        })
        if (decom.statut == 'valide_decom') {
            console.error('Décommissionnement déjà validé !')
            return res.status(400).json({ message: "Décommissionnement déjà validé !" });
        }
        if (decom.statut != 'recu') {
            console.error('Statut du décommissionnement invalide !')
            return res.status(400).json({ message: "Statut du décommissionnement invalide !" });
        }
        if (decomForm.is_deleted) {
            console.error('Décommissionnement déjà supprimée !')
            return res.status(400).json({ message: "Décommissionnement déjà supprimée !" });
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

        // Le formulaire de validation n'envoie pas listeDecom : on reprend la liste enregistrée
        const details = listeDecom
            ? (typeof listeDecom === "string" ? JSON.parse(listeDecom) : listeDecom)
            : JSON.parse(decom.liste_decom);
        const detailsValidee = (typeof listeValidee === "string" ? JSON.parse(listeValidee) : listeValidee) || [];
        // Les TPE non validés ne sont pas touchés : leur statut actuel au parc est conservé.

        let dateAction = new Date()
        // Le formulaire envoie "date_reception" : on accepte les deux noms
        const dateRegValidation = dateReception || req.body.date_reception
        const dateVer = new Date(dateRegValidation)
        if (dateRegValidation && !isNaN(dateVer.valueOf())) {
            dateAction = dateVer
        }

        // Statut des TPE : attente_decom (8), ou decom_remplacement (16) si le décom est un remplacement
        const statutEntree = getStatutEntreeDecom(decom.is_remplacement)
        const serialsValidees = [...new Set(detailsValidee.map((item) => String(item.terminalSN)))];

        // Modèle de chaque TPE validé : pris dans la liste ENREGISTRÉE du décom (pas dans celle envoyée par le client)
        const listeEnregistree = decom.liste_decom ? JSON.parse(decom.liste_decom) : []
        const modeleEnregistreParSn = new Map(
            listeEnregistree.map((item) => [String(item.terminalSN), toModelId(item.modele)])
        )
        const terminals = serialsValidees.map((serial) => ({
            serial,
            modelId: modeleEnregistreParSn.get(serial) || null,
        }))
        const erreurModele = await verifierModelesExistants(prisma, terminals)
        if (erreurModele) {
            console.error(erreurModele)
            return res.status(400).json({ message: erreurModele });
        }

        // TPE déjà au parc : leur modèle fait foi (aligné dans les listes du décom) et leur date de dernier statut
        // sert à détecter les régularisations antérieures au statut actuel.
        const tpesParc = await getTpesParc(prisma, serialsValidees)
        const alignerModele = (item) => {
            const tpe = tpesParc.get(String(item.terminalSN))
            return tpe?.modelId
                ? { ...item, modele: tpe.modelId, nomModele: tpe.nomModele || item.nomModele }
                : item
        }
        const detailsAlignes = details.map(alignerModele)
        const detailsValideeAlignes = detailsValidee.map(alignerModele)

        // Partition des TPE validés déjà au parc (les absents sont créés directement au bon statut) :
        // - statut mis à jour si la date de validation est postérieure au dernier changement de statut ;
        // - sinon (régularisation antidatée) : historique seul, le statut actuel plus récent est conservé.
        const serialsAMettreAJour = []
        for (const serial of serialsValidees) {
            const tpe = tpesParc.get(serial)
            if (!tpe) continue
            const estAntidate = tpe.lastModifiedAt && dateAction < new Date(tpe.lastModifiedAt)
            if (!estAntidate) serialsAMettreAJour.push(serial)
        }

        const operation = await prisma.$transaction(async (tx) => {
            const receptionForm = await tx.forms.create({
                data: {
                    type: 'reception_decom',
                    created_by: utilisateur.id_user,
                    nom_user: utilisateur.fullname,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    commentaire,
                }
            })

            const reception = await tx.reception_decom.create({
                data: {
                    form_id: receptionForm.id,
                    decom_id: decom.id,
                    type: 'validation',
                    quantite: Number(quantite),
                    liste_decom: JSON.stringify(detailsValideeAlignes),
                }
            })

            const updatedDecom = await tx.form_decom.update({
                where: {
                    id: decom.id
                },
                data: {
                    statut: 'valide_decom',
                    liste_decom: JSON.stringify(detailsAlignes),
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
                        form_id: decomForm.id,
                        type_formulaire: 'decom',
                        role: 'receveur',
                        created_at: dateAction,
                    }))
                })
            }

            // 1. Créer les TPE manquants (avec leur modèle) et compléter le modèle des TPE existants sans modèle
            await creerTpesEtCompleterModeles(tx, terminals, {
                created_by: utilisateur.id_user,
                created_at: dateAction,
                last_modified_at: dateAction,
                statut_id: statutEntree,
            })

            // 2. Mettre à jour le statut des TPE existants, sauf régularisation antérieure à leur statut actuel
            if (serialsAMettreAJour.length > 0) {
                await tx.parc_tpe.updateMany({
                    where: {
                        serial_number: { in: serialsAMettreAJour }
                    },
                    data: {
                        updated_by: utilisateur.id_user,
                        updated_at: dateAction,
                        last_modified_at: dateAction,
                        statut_id: statutEntree,
                    }
                });
            }

            // 3. Historique pour TOUS les TPE validés (créés, mis à jour, ou régularisation antérieure)
            const allTpes = await tx.parc_tpe.findMany({
                where: {
                    serial_number: { in: serialsValidees }
                },
                select: {
                    id: true,
                    serial_number: true
                }
            });

            await tx.history_tpe.createMany({
                data: allTpes.map(tpe => ({
                    id_tpe: tpe.id,
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    statut_id: statutEntree,
                    form_id: decomForm.id,
                }))
            });

            return {
                receptionForm,
                reception,
                updatedDecom,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesDecom = await prisma.user_roles.findMany({
                where: { role_id: 23 },
                include: { users: true }
            })
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 26 },
                include: { users: true }
            })
            // NOTE: removed the role_id 25 (verificateurs) query — it was fetched but
            // never used. Re-add it here and include it in the mail loop if needed.

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const decoms = rolesDecom.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/decom-details/${decom.id}`;

            const subject = `SYSLIS - VALIDATION TPE DECOM`;
            const html = `
                <p>Bonjour,</p>
                <p>${detailsValidee.length} sur ${details.length} des TPE du lot ${id} ont été validés par ${echapperHtml(utilisateur.fullname)}.</p>
                <br>
                <p>Commentaire : ${commentaire_mail}<p>
                <br>
                <p>Retrouvez le décommissionnement à ce lien : 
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
            const destinataires = [...new Set([...superviseurs, ...decoms].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log(`Validation de TPE décommissionnés ${id} effectuée avec succès par ${utilisateur.username}`)
        res.status(201).json({
            message: `Validation de TPE décommissionnés ${id} effectuée avec succès par ${utilisateur.username}`,
            data: operation,
        });
    } catch (error) {
        console.error("Erreur lors de la validation du lot de décommissionnements :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const validationTransmissionDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            commentaire,
            listeValidee,
            listeNonValidee,
            userId,
            date_validation,
        } = req.body

        const ROLE_VERIFICATION_DECOM = 25

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id)
            },
            include: {
                reception_decom: true,
            },
        })
        if (!decom) {
            console.error('Décommissionnement introuvable !')
            return res.status(404).json({ message: "Décommissionnement introuvable !" });
        }
        if (decom.statut == 'verification') {
            console.error('Transmission déjà validée par la maintenance !')
            return res.status(400).json({ message: "Transmission déjà validée par la maintenance !" });
        }
        if (decom.statut != 'transmis_decom') {
            console.error('Statut du décommissionnement invalide !')
            return res.status(400).json({ message: "Statut du décommissionnement invalide !" });
        }
        const decomForm = await prisma.forms.findUnique({
            where: {
                id: decom.form_id
            },
        })
        if (decomForm.is_deleted) {
            console.error('Décommissionnement annulé !')
            return res.status(400).json({ message: "Décommissionnement annulé !" });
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

        // Seuls les utilisateurs ayant le rôle verification_decom (id 25) peuvent valider une transmission
        const roleVerification = await prisma.user_roles.findFirst({
            where: {
                user_id: utilisateur.id_user,
                role_id: ROLE_VERIFICATION_DECOM,
            }
        })
        if (!roleVerification) {
            console.error(`Utilisateur ${utilisateur.username} non autorisé à valider une transmission !`)
            return res.status(403).json({ message: "Vous n'êtes pas autorisé à valider cette transmission !" });
        }

        const detailsValidee = typeof listeValidee === "string" ? JSON.parse(listeValidee) : (listeValidee || []);
        const detailsNonValidee = typeof listeNonValidee === "string" ? JSON.parse(listeNonValidee) : (listeNonValidee || []);
        if (detailsValidee.length == 0) {
            console.error('Aucun TPE validé !')
            return res.status(400).json({ message: "Vous devez valider au moins un TPE !" });
        }

        // Liste transmise à la maintenance (dernière transmission enregistrée)
        const transmission = decom.reception_decom
            .filter((item) => item.type === 'transmission_maintenance')
            .at(-1)
        const listeTransmise = transmission?.liste_decom ? JSON.parse(transmission.liste_decom) : []

        // Régularisation : si une date valide est fournie, elle remplace la date du jour
        let isReg = false
        let dateAction = new Date()
        const dateVer = new Date(date_validation)
        if (date_validation && !isNaN(dateVer.valueOf())) {
            dateAction = dateVer
            isReg = true
        }

        const files = req.files?.files || [];
        const files_content = files.length ? files.map(file => ({
            name: file.originalname,
            path: file.path,
            type: file.mimetype,
            size: file.size
        }))
            : [];

        const operation = await prisma.$transaction(async (tx) => {
            const validationForm = await tx.forms.create({
                data: {
                    type: 'reception_decom',
                    created_by: utilisateur.id_user,
                    nom_user: utilisateur.fullname,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    commentaire,
                    is_reg: isReg,
                }
            })

            const validation = await tx.reception_decom.create({
                data: {
                    form_id: validationForm.id,
                    decom_id: decom.id,
                    type: 'validation_maintenance',
                    quantite: detailsValidee.length,
                    liste_decom: JSON.stringify(detailsValidee),
                }
            })

            // Création des lignes sn_decom pour les TPE reçus par la maintenance :
            // ce sont elles que la vérification technique va traiter (statut 'checking' par défaut)
            const snExistants = await tx.sn_decom.findMany({
                where: { decom_id: decom.id, is_deleted: false },
                select: { serial_number: true },
            })
            const dejaPresents = new Set(snExistants.map((s) => s.serial_number))
            const aCreer = detailsValidee.filter((item) => item.terminalSN && !dejaPresents.has(String(item.terminalSN)))
            const coupe = (valeur) => (valeur === undefined || valeur === null || valeur === '') ? null : String(valeur).slice(0, 255)
            // Modèle : celui du parc fait foi (renseigné à la validation de la liste),
            // sinon celui de la liste enregistrée du décom (jamais celui envoyé par le client)
            const tpesParc = await getTpesParc(tx, aCreer.map((item) => item.terminalSN))
            const modeleDecomParSn = new Map(
                (decom.liste_decom ? JSON.parse(decom.liste_decom) : [])
                    .map((item) => [String(item.terminalSN), toModelId(item.modele)])
            )
            if (aCreer.length > 0) {
                await tx.sn_decom.createMany({
                    data: aCreer.map((item) => ({
                        decom_id: decom.id,
                        serial_number: String(item.terminalSN),
                        point_marchand: coupe(item.pointMarchand),
                        tid_gim: coupe(item.idGim),
                        tid_ecobank: coupe(item.idEcobank),
                        banque: coupe(item.banque),
                        etat: coupe(item.etat),
                        ri: coupe(item.RI),
                        commercial: coupe(item.nomCommercial),
                        commentaire: coupe(item.commentaire),
                        model_id: tpesParc.get(String(item.terminalSN))?.modelId
                            || modeleDecomParSn.get(String(item.terminalSN))
                            || null,
                        has_carton: toBoolean(item.hasCarton),
                        has_chargeur: toBoolean(item.hasChargeur),
                        has_carte_sim: toBoolean(item.hasCarteSim),
                        created_at: dateAction,
                        last_modified_at: dateAction,
                    }))
                })
            }

            const updatedDecom = await tx.form_decom.update({
                where: {
                    id: decom.id
                },
                data: {
                    statut: 'verification',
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
                        form_id: decomForm.id,
                        type_formulaire: 'decom',
                        role: 'validateur',
                        created_at: dateAction,
                    }))
                })
            }

            return {
                validationForm,
                validation,
                updatedDecom,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler la validation.
        try {
            const rolesDecom = await prisma.user_roles.findMany({
                where: { role_id: 23 },
                include: { users: true }
            })
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 26 },
                include: { users: true }
            })

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const decoms = rolesDecom.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const totalTransmis = listeTransmise.length || (detailsValidee.length + detailsNonValidee.length)

            const url = GENERAL_URL
            const link = `${url}/decom-details/${decom.id}`;

            const subject = `SYSLIS - VALIDATION MAINTENANCE TPE DECOM`;
            const html = `
                <p>Bonjour,</p>
                <p>${detailsValidee.length} sur ${totalTransmis} des TPE transmis du lot ${id} ont été validés par la maintenance (${echapperHtml(utilisateur.fullname)}).</p>
                <p>Le décommissionnement passe en vérification.</p>
                <br>
                <p>Commentaire : ${commentaire_mail}<p>
                <br>
                <p>Retrouvez le décommissionnement à ce lien : 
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
            const destinataires = [...new Set([...superviseurs, ...decoms].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log(`Validation maintenance du décommissionnement ${id} effectuée avec succès par ${utilisateur.username}`)
        res.status(201).json({
            message: `Transmission du décommissionnement ${id} validée avec succès par la maintenance !`,
            data: operation,
        });
    } catch (error) {
        console.error("Erreur lors de la validation maintenance du décommissionnement :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const returnDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            userId,
            commentaire,
        } = req.body

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id),
            },
        })
        if (!decom) {
            console.error('Erreur: décommissionnement introuvale !')
            return res.status(404).json({ message: "decom introuvable !" });
        }
        if (decom.statut != 'en_cours' && decom.statut != 'recu') {
            console.error('Statut de décommissionnement non conforme !')
            return res.status(400).json({ message: "Statut de décommissionnement non conforme !" });
        }
        const decomForm = await prisma.forms.findUnique({
            where: {
                id: decom.form_id
            }
        })
        if (decomForm.is_deleted) {
            console.error('Décommissionnement annulé !')
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId),
            },
        })
        if (!utilisateur) {
            console.error('Utilisateur non enregistré !')
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }

        const dateAction = new Date()

        const validationListeDecom = await prisma.$transaction(async (tx) => {
            const receptionForm = await tx.forms.create({
                data: {
                    type: 'reception_decom',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                }
            })
            const reception = await tx.reception_decom.create({
                data: {
                    form_id: receptionForm.id,
                    decom_id: decom.id,
                    type: 'retour',
                }
            })
            await tx.form_decom.update({
                where: {
                    id: decom.id,
                },
                data: {
                    statut: 'retourne',
                },
            })

            return {
                receptionForm, reception
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 26 },
                include: { users: true }
            })
            const rolesDecom = await prisma.user_roles.findMany({
                where: { role_id: 23 },
                include: { users: true }
            })
            // Vérificateurs (rôle 25) non notifiés (l'envoi était déjà commenté).

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const demandeurs = rolesDecom.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/decom-details/${decom.id}`;

            const subject = `SYSLIS - RETOUR DE DECOMMISSIONNEMENT`;
            const html = `
                <p>Bonjour,</p>
                <p>Le décommissionnement ${decom.id} a été retourné pour modification ou annulation.</p>
                <ul>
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

        console.log('Liste de décom retournée avec succès !')
        res.status(201).json({
            message: 'Liste de décom retournée avec succès !',
            data: validationListeDecom,
        });

    } catch (error) {
        console.error("Erreur lors de la réception :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const getSnDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id),
            },
        })
        if (!decom) {
            console.error('Erreur: décommissionnement introuvale !')
            return res.status(404).json({ message: "decom introuvable !" });
        }

        const listeSn = await prisma.sn_decom.findMany({
            where: {
                decom_id: parseInt(id),
            },
            // Dernier utilisateur ayant modifié la vérification du TPE (verifie_par / verifie_le)
            include: {
                user_verification: { select: { fullname: true } },
            },
            // include: {
            //     retour_technique: {
            //         include: {
            //             forms: true,
            //         },
            //     },
            // },
        })
        res.status(200).json(listeSn);
    } catch (error) {
        console.error("Erreur lors de la récupération des sn décom :", error)
        res.status(500).json({ message: "Erreur lors de la récupération des sn décom" });
    }
}

// Normalise une liste de pièces (JSON ou tableau) pour comparer deux vérifications
const piecesNormalisees = (valeur) => {
    let liste = valeur
    if (typeof valeur === "string") {
        try { liste = JSON.parse(valeur || "[]") } catch (e) { liste = [] }
    }
    if (!Array.isArray(liste)) liste = []
    return JSON.stringify(liste.map((p) => Number(p)).filter((n) => !isNaN(n)).sort((a, b) => a - b))
}

// Vérification technique : met à jour les TPE envoyés et trace les TPE réellement modifiés
// (statut, pièces, retour technique ou is_ok) dans retour_technique : qui, quand, avant -> après.
// Le dernier vérificateur est aussi gardé sur sn_decom (verifie_par / verifie_le).
const enregistrerVerificationTpes = async (tx, { decom, retourDecomForm, retourDecom, liste, statutMap, utilisateur, dateLigne }) => {
    const ids = liste.map((item) => parseInt(item?.id)).filter((n) => !isNaN(n))
    const actuelles = ids.length ? await tx.sn_decom.findMany({ where: { id: { in: ids } } }) : []
    const parId = new Map(actuelles.map((l) => [l.id, l]))

    const historique = []
    for (const item of liste) {
        const actuel = parId.get(parseInt(item?.id))
        if (!actuel) continue
        const date = dateLigne(item)
        const statut = statutMap[item.statut] ?? actuel.statut
        const isOk = item.is_ok === undefined ? actuel.is_ok : Boolean(item.is_ok)
        const commentaire = item.retour ?? null

        const modifie =
            statut !== actuel.statut ||
            piecesNormalisees(item.pieces_recuperees) !== piecesNormalisees(actuel.pieces_recuperees) ||
            piecesNormalisees(item.pieces_defectueuses) !== piecesNormalisees(actuel.pieces_defectueuses) ||
            (commentaire ?? '').trim() !== (actuel.commentaire_retour ?? '').trim() ||
            isOk !== actuel.is_ok

        await tx.sn_decom.update({
            where: { id: actuel.id },
            data: {
                commentaire_retour: item.retour,
                pieces_recuperees: item.pieces_recuperees,
                pieces_defectueuses: item.pieces_defectueuses,
                is_ok: item.is_ok,
                statut: statutMap[item.statut],
                updated_at: date,
                last_modified_at: date,
                ...(modifie ? { verifie_par: utilisateur.id_user, verifie_le: date } : {}),
            },
        })

        if (modifie) {
            historique.push({
                form_id: retourDecomForm.id,
                decom_id: decom.id,
                retour_id: retourDecom.id,
                sn_id: actuel.id,
                commentaire_retour: commentaire,
                pieces_recuperees: item.pieces_recuperees ?? null,
                pieces_defectueuses: item.pieces_defectueuses ?? null,
                is_ok: isOk,
                statut,
                ancien_statut: actuel.statut,
                ancien_pieces_recuperees: actuel.pieces_recuperees,
                ancien_pieces_defectueuses: actuel.pieces_defectueuses,
                ancien_commentaire_retour: actuel.commentaire_retour,
                created_by: utilisateur.id_user,
                created_at: date,
            })
        }
    }
    if (historique.length) {
        await tx.retour_technique.createMany({ data: historique })
    }
    return { modifies: historique.length }
}

// GET /getHistoriqueVerificationDecom/:id : modifications de la vérification technique, plus récentes d'abord
const getHistoriqueVerificationDecom = async (req, res) => {
    try {
        const { id } = req.params
        const lignes = await prisma.retour_technique.findMany({
            where: { decom_id: parseInt(id) },
            include: {
                sn_decom: { select: { serial_number: true } },
                user_create: { select: { fullname: true } },
                forms: { select: { nom_user: true } },
            },
            orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        })
        res.status(200).json(lignes.map((l) => ({
            id: l.id,
            sn_id: l.sn_id,
            serial_number: l.sn_decom?.serial_number,
            date: l.created_at,
            utilisateur: l.user_create?.fullname || l.forms?.nom_user || null,
            ancien_statut: l.ancien_statut,
            statut: l.statut,
            ancien_pieces_recuperees: l.ancien_pieces_recuperees,
            pieces_recuperees: l.pieces_recuperees,
            ancien_pieces_defectueuses: l.ancien_pieces_defectueuses,
            pieces_defectueuses: l.pieces_defectueuses,
            ancien_commentaire_retour: l.ancien_commentaire_retour,
            commentaire_retour: l.commentaire_retour,
            is_ok: l.is_ok,
        })))
    } catch (error) {
        console.error("Erreur lors de la récupération de l'historique de vérification :", error)
        res.status(500).json({ message: "Erreur lors de la récupération de l'historique de vérification" });
    }
}

// Vérification technique : les lignes envoyées doivent appartenir au décom.
// Après une réouverture (nb_clotures > 0), seuls les TPE rouverts pour correction sont modifiables.
const verifierLignesVerification = async (decom, liste) => {
    if (!Array.isArray(liste) || liste.length == 0) return null
    const ids = liste.map((item) => parseInt(item?.id)).filter((n) => !isNaN(n))
    const lignes = ids.length ? await prisma.sn_decom.findMany({
        where: { id: { in: ids } },
        select: { id: true, decom_id: true, a_corriger: true, is_deleted: true },
    }) : []
    const parId = new Map(lignes.map((l) => [l.id, l]))
    const libelle = (item) => item?.serial_number ?? item?.id
    const horsDecom = liste.filter((item) => {
        const ligne = parId.get(parseInt(item?.id))
        return !ligne || ligne.decom_id !== decom.id || ligne.is_deleted
    })
    if (horsDecom.length) {
        return `TPE n'appartenant pas à ce décommissionnement : ${horsDecom.map(libelle).join(', ')}`
    }
    if (decom.nb_clotures > 0) {
        const nonRouverts = liste.filter((item) => !parId.get(parseInt(item.id)).a_corriger)
        if (nonRouverts.length) {
            return `Seuls les TPE rouverts pour correction peuvent être modifiés : ${nonRouverts.map(libelle).join(', ')}`
        }
    }
    return null
}

const verifyDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            userId,
            commentaire,
            checkMail,
            listeDecom,
        } = req.body

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id),
            },
        })
        if (!decom) {
            console.error('Erreur: décommissionnement introuvale !')
            return res.status(404).json({ message: "decom introuvable !" });
        }
        // La vérification technique n'est possible qu'après validation de la transmission par la maintenance
        if (decom.statut != 'verification') {
            console.error('Statut de décommissionnement non conforme !')
            return res.status(400).json({ message: "Statut de décommissionnement non conforme !" });
        }
        const decomForm = await prisma.forms.findUnique({
            where: {
                id: decom.form_id
            }
        })
        if (decomForm.is_deleted) {
            console.error('Décommissionnement annulé !')
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId),
            },
        })
        if (!utilisateur) {
            console.error('Utilisateur non enregistré !')
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }

        const listeVerified = typeof listeDecom === "string"
            ? JSON.parse(listeDecom)
            : listeDecom;

        const erreurLignes = await verifierLignesVerification(decom, listeVerified)
        if (erreurLignes) {
            console.error(erreurLignes)
            return res.status(400).json({ message: erreurLignes });
        }

        const dateAction = new Date()

        const statutMap = {
            parametrage: 'parametrage',
            rebus: 'rebus',
            rebut: 'rebus',
            checking: 'checking',
            a_reparer: 'a_reparer',
        };

        // const dataUpdate = []

        // for (terminal of listeVerified) {
        //     dataUpdate.push({
        //         id: terminal.id,
        //         commentaire_retour: terminal.retour,
        //         pieces_recuperees: terminal.pieces_recuperees,
        //         pieces_defectueuses: terminal.pieces_defectueuses,
        //         is_ok: terminal.is_ok,
        //         statut: statutMap[terminal.statut],
        //         updated_at: dateAction,
        //         last_modified_at: dateAction,
        //     })
        // }

        const verification = await prisma.$transaction(async (tx) => {
            const retourDecomForm = await tx.forms.create({
                data: {
                    type: 'retour_decom',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                }
            })
            const retourDecom = await tx.retour_decom.create({
                data: {
                    form_id: retourDecomForm.id,
                    decom_id: decom.id,
                }
            })

            // Mise à jour des TPE + historique (retour_technique) des TPE réellement modifiés
            const historique = await enregistrerVerificationTpes(tx, {
                decom, retourDecomForm, retourDecom, liste: listeVerified, statutMap, utilisateur,
                dateLigne: () => dateAction,
            })

            return {
                retourDecomForm, retourDecom, tpe_modifies: historique.modifies
            }
        }, {
            timeout: 20000,
        })

        /***********      GESTION DES TPE     ************/

        // const statutMap = {
        //     parametrage: 4,
        //     rebus: 5,
        // };

        // // Récupérer les SN de la liste
        // const serials = listeVerified.map(item => item.serial_number);

        // // Récupérer les TPE déjà enregistrés dans le PARC
        // const existingTpes = await prisma.parc_tpe.findMany({
        //     where: {
        //         serial_number: { in: serials }
        //     },
        //     select: {
        //         id: true,
        //         serial_number: true
        //     }
        // });
        // // Faire une liste SN, ID pour les TPE déjà enregistrés
        // const existingMap = new Map(
        //     existingTpes.map(e => [e.serial_number, e.id])
        // );

        // const toCreate = [];
        // const toUpdate = [];

        // // Ajouter aux différentes liste à créer si les SN n'existent pas et à update s'ils existent
        // listeVerified.forEach(item => {
        //     if (existingMap.has(item.serial_number)) {
        //         toUpdate.push(item);
        //     } else {
        //         toCreate.push(item);
        //     }
        // });

        // // Créer les nouveaux TPE dans le PARC avec le statut qu'il faut
        // if (toCreate.length > 0) {
        //     await prisma.parc_tpe.createMany({
        //         data: toCreate.map(item => ({
        //             serial_number: item.serial_number,
        //             created_by: utilisateur.id_user,
        //             created_at: dateAction,
        //             last_modified_at: dateAction,
        //             statut_id: statutMap[item.statut],
        //         }))
        //     });
        // }

        // // Mettre à jour les anciens TPE dans le PARC avec le nouveau statut
        // await Promise.all(
        //     toUpdate.map(item =>
        //         prisma.parc_tpe.update({
        //             where: { serial_number: item.serial_number },
        //             data: {
        //                 updated_by: utilisateur.id_user,
        //                 updated_at: dateAction,
        //                 last_modified_at: dateAction,
        //                 statut_id: statutMap[item.statut],
        //             }
        //         })
        //     )
        // );

        // // Récupérer tous les TPE du parc maintenant qu'ils sont créés ou updated
        // const allTpes = await prisma.parc_tpe.findMany({
        //     where: {
        //         serial_number: { in: serials }
        //     },
        //     select: {
        //         id: true,
        //         serial_number: true
        //     }
        // });

        // // Créer les nouveaux historiques pour chaque TPE mis à jour ou nouvellement créé
        // await prisma.history_tpe.createMany({
        //     data: allTpes.map(tpe => {
        //         const item = listeVerified.find(
        //             i => i.serial_number === tpe.serial_number
        //         );

        //         return {
        //             id_tpe: tpe.id,
        //             created_by: utilisateur.id_user,
        //             created_at: dateAction,
        //             statut_id: statutMap[item.statut],
        //             form_id: decomForm.id,
        //         };
        //     })
        // });

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        if (checkMail) {
            try {
                const rolesSupervision = await prisma.user_roles.findMany({
                    where: { role_id: 26 },
                    include: { users: true }
                })
                const rolesDecom = await prisma.user_roles.findMany({
                    where: { role_id: 23 },
                    include: { users: true }
                })
                // Vérificateurs (rôle 25) non notifiés : la requête était faite mais jamais utilisée.

                const superviseurs = rolesSupervision.map(us => us.users.email)
                const demandeurs = rolesDecom.map(us => us.users.email)

                const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
                const url = GENERAL_URL
                const link = `${url}/decom-details/${decom.id}`;

                const subject = `SYSLIS - NOUVELLE VERIFICATION DE DECOMMISSIONNEMENT`;
                const html = `
                    <p>Bonjour,</p>
                    <p>Des vérifications ont été faites sur le décommissionnement ${decom.id}.</p>
                    <ul>
                    <li><strong>Nombre de TPE :</strong> ${listeVerified.length}</li>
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
        }

        console.log(`${listeVerified.length} de la liste de décom vérifié(s) avec succès par ${utilisateur.id_user} !`)
        res.status(201).json({
            message: `${listeVerified.length} de la liste de décom vérifié(s) avec succès par ${utilisateur.id_user} !`,
            data: verification,
        });

    } catch (error) {
        console.error("Erreur lors de la vérification :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const regVerifyDecom = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            userId,
            commentaire,
            checkMail,
            listeDecom,
        } = req.body

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id),
            },
        })
        if (!decom) {
            console.error('Erreur: décommissionnement introuvale !')
            return res.status(404).json({ message: "decom introuvable !" });
        }
        // La vérification technique n'est possible qu'après validation de la transmission par la maintenance
        if (decom.statut != 'verification') {
            console.error('Statut de décommissionnement non conforme !')
            return res.status(400).json({ message: "Statut de décommissionnement non conforme !" });
        }
        const decomForm = await prisma.forms.findUnique({
            where: {
                id: decom.form_id
            }
        })
        if (decomForm.is_deleted) {
            console.error('Décommissionnement annulé !')
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId),
            },
        })
        if (!utilisateur) {
            console.error('Utilisateur non enregistré !')
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }

        const listeVerified = typeof listeDecom === "string"
            ? JSON.parse(listeDecom)
            : listeDecom;

        const erreurLignes = await verifierLignesVerification(decom, listeVerified)
        if (erreurLignes) {
            console.error(erreurLignes)
            return res.status(400).json({ message: erreurLignes });
        }

        const dateAction = new Date()

        const statutMap = {
            parametrage: 'parametrage',
            rebus: 'rebus',
            rebut: 'rebus',
            checking: 'checking',
            a_reparer: 'a_reparer',
        };

        const verification = await prisma.$transaction(async (tx) => {
            const retourDecomForm = await tx.forms.create({
                data: {
                    type: 'retour_decom',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                }
            })
            const retourDecom = await tx.retour_decom.create({
                data: {
                    form_id: retourDecomForm.id,
                    decom_id: decom.id,
                }
            })

            // Mise à jour des TPE + historique (retour_technique) des TPE réellement modifiés
            // Régularisation : date de vérification propre à chaque ligne (item.date)
            const historique = await enregistrerVerificationTpes(tx, {
                decom, retourDecomForm, retourDecom, liste: listeVerified, statutMap, utilisateur,
                dateLigne: (item) => item.date ? new Date(item.date) : dateAction,
            })

            return {
                retourDecomForm, retourDecom, tpe_modifies: historique.modifies
            }
        }, {
            timeout: 20000,
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        if (checkMail) {
            try {
                const rolesSupervision = await prisma.user_roles.findMany({
                    where: { role_id: 26 },
                    include: { users: true }
                })
                const rolesDecom = await prisma.user_roles.findMany({
                    where: { role_id: 23 },
                    include: { users: true }
                })
                // Vérificateurs (rôle 25) non notifiés : la requête était faite mais jamais utilisée.

                const superviseurs = rolesSupervision.map(us => us.users.email)
                const demandeurs = rolesDecom.map(us => us.users.email)

                const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
                const url = GENERAL_URL
                const link = `${url}/decom-details/${decom.id}`;

                const subject = `SYSLIS - REGULARISATION DE VERIFICATION DE DECOMMISSIONNEMENT`;
                const html = `
                    <p>Bonjour,</p>
                    <p>Des vérifications ont été faites sur le décommissionnement ${decom.id}.</p>
                    <ul>
                    <li><strong>Nombre de TPE :</strong> ${listeVerified.length}</li>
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
        }

        console.log(`${listeVerified.length} de la liste de décom vérifié(s) avec succès !`)
        res.status(201).json({
            message: `${listeVerified.length} de la liste de décom vérifié(s) avec succès !`,
            data: verification,
        });

    } catch (error) {
        console.error("Erreur lors de la vérification :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

// Clôture d'un décommissionnement.
// Gère plusieurs statuts + la régularisation : si un SN a déjà un statut courant
// et que la date de régularisation est antérieure, on crée UNIQUEMENT un historique
// de statut ; sinon le process complet se déroule (incl. le process rebut, identique
// à cloturerDemandeRebut, quand le statut vaut 'rebut'/'rebus').
//
// CONFIRM markers = à vérifier contre votre schéma Prisma.
// Rôles utilisés par la confirmation / l'annulation du diagnostic
const ROLE_VERIFICATION_DECOM = 25
const ROLE_SUPERVISION_DECOM = 26
const ROLE_CLOTURE_DECOM = 29

// Vérifie qu'un utilisateur possède un rôle donné
const hasRole = async (userId, roleId) => {
    const role = await prisma.user_roles.findFirst({
        where: { user_id: userId, role_id: roleId },
    })
    return Boolean(role)
}

// Envoie un mail (en CCI) aux utilisateurs des rôles donnés, sans faire échouer la requête en cas d'erreur
const notifierRoles = async (roleIds, subject, html) => {
    try {
        const roles = await prisma.user_roles.findMany({
            where: { role_id: { in: roleIds } },
            include: { users: true },
        })
        const destinataires = [...new Set(roles.map((r) => r.users?.email).filter(Boolean))]
        if (destinataires.length == 0) return
        await sendMail({
            to: configEmail,
            bcc: destinataires,
            subject,
            html,
        })
    } catch (mailError) {
        console.error("Erreur lors de l'envoi des mails :", mailError)
    }
}

const confirmDiagnosticDecom = async (req, res) => {
    try {
        const { id } = req.params
        const { userId, commentaire } = req.body

        const decom = await prisma.form_decom.findUnique({
            where: { id: parseInt(id) },
        })
        if (!decom) {
            console.error('Décommissionnement introuvable !')
            return res.status(404).json({ message: "Décommissionnement introuvable !" });
        }
        if (decom.statut == 'complet') {
            console.error('Diagnostic déjà confirmé !')
            return res.status(400).json({ message: "Le diagnostic de ce décommissionnement est déjà confirmé !" });
        }
        if (decom.statut != 'verification') {
            console.error('Statut de décommissionnement non conforme !')
            return res.status(400).json({ message: "Statut de décommissionnement non conforme !" });
        }
        const decomForm = await prisma.forms.findUnique({
            where: { id: decom.form_id }
        })
        if (decomForm.is_deleted) {
            console.error('Décommissionnement annulé !')
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: { id_user: parseInt(userId) },
        })
        if (!utilisateur) {
            console.error('Utilisateur non enregistré !')
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }
        if (!(await hasRole(utilisateur.id_user, ROLE_VERIFICATION_DECOM))) {
            console.error(`Utilisateur ${utilisateur.username} non autorisé à confirmer le diagnostic !`)
            return res.status(403).json({ message: "Vous n'êtes pas autorisé à confirmer ce diagnostic !" });
        }

        // Tous les TPE doivent avoir été diagnostiqués (aucun en 'checking')
        const listeSn = await prisma.sn_decom.findMany({
            where: { decom_id: decom.id, is_deleted: false },
            select: { statut: true },
        })
        if (listeSn.length == 0) {
            console.error('Aucun TPE à diagnostiquer !')
            return res.status(400).json({ message: "Aucun TPE n'est rattaché à ce décommissionnement !" });
        }
        const restants = listeSn.filter((sn) => sn.statut == 'checking').length
        if (restants > 0) {
            console.error(`${restants} TPE(s) encore en checking !`)
            return res.status(400).json({ message: `${restants} TPE(s) n'ont pas encore été vérifiés !` });
        }

        const dateAction = new Date()

        const operation = await prisma.$transaction(async (tx) => {
            const diagnosticForm = await tx.forms.create({
                data: {
                    type: 'retour_decom',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                }
            })
            const diagnostic = await tx.retour_decom.create({
                data: {
                    form_id: diagnosticForm.id,
                    decom_id: decom.id,
                    type: 'confirmation_diagnostic',
                }
            })
            await tx.form_decom.update({
                where: { id: decom.id },
                data: { statut: 'complet' },
            })
            return { diagnosticForm, diagnostic }
        })

        // Comptage par statut pour le mail
        const compte = (statut) => listeSn.filter((sn) => sn.statut == statut).length
        const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
        const link = `${GENERAL_URL}/decom-details/${decom.id}`;
        const subject = `SYSLIS - DIAGNOSTIC DECOM CONFIRME`;
        const html = `
            <p>Bonjour,</p>
            <p>Le diagnostic du décommissionnement ${decom.id} a été confirmé par ${echapperHtml(utilisateur.fullname)}. Le décommissionnement est prêt à être clôturé.</p>
            <ul>
            <li><strong>Nombre de TPE :</strong> ${listeSn.length}</li>
            <li><strong>A réparer :</strong> ${compte('a_reparer')}</li>
            <li><strong>Paramétrage :</strong> ${compte('parametrage')}</li>
            <li><strong>Rebut :</strong> ${compte('rebus') + compte('rebut')}</li>
            </ul>
            <br>
            <p>Commentaire : ${commentaire_mail}<p>
            <br>
            <p>Retrouvez le décommissionnement à ce lien : 
            <span>
            <a href="${link}" target="_blank" style="background-color: #73dced; color: white; padding: 7px 12px; text-decoration: none; border-radius: 5px;">
                Cliquez ici !
            </a>
            </span>
            </p>
            <br><br>
            <p>Green - Pay vous remercie.</p>
        `;
        await notifierRoles([ROLE_CLOTURE_DECOM, ROLE_SUPERVISION_DECOM], subject, html)

        console.log(`Diagnostic du décommissionnement ${decom.id} confirmé par ${utilisateur.username}`)
        res.status(201).json({
            message: "Diagnostic confirmé avec succès !",
            data: operation,
        });
    } catch (error) {
        console.error("Erreur lors de la confirmation du diagnostic :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const cancelDiagnosticDecom = async (req, res) => {
    try {
        const { id } = req.params
        const { userId, commentaire } = req.body

        const decom = await prisma.form_decom.findUnique({
            where: { id: parseInt(id) },
        })
        if (!decom) {
            console.error('Décommissionnement introuvable !')
            return res.status(404).json({ message: "Décommissionnement introuvable !" });
        }
        if (decom.statut == 'clos') {
            console.error('Décommissionnement déjà clôturé !')
            return res.status(400).json({ message: "Décommissionnement déjà clôturé : le diagnostic ne peut plus être annulé !" });
        }
        if (decom.statut != 'complet') {
            console.error('Statut de décommissionnement non conforme !')
            return res.status(400).json({ message: "Aucun diagnostic confirmé à annuler !" });
        }
        const decomForm = await prisma.forms.findUnique({
            where: { id: decom.form_id }
        })
        if (decomForm.is_deleted) {
            console.error('Décommissionnement annulé !')
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: { id_user: parseInt(userId) },
        })
        if (!utilisateur) {
            console.error('Utilisateur non enregistré !')
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }
        if (!(await hasRole(utilisateur.id_user, ROLE_VERIFICATION_DECOM))) {
            console.error(`Utilisateur ${utilisateur.username} non autorisé à annuler le diagnostic !`)
            return res.status(403).json({ message: "Vous n'êtes pas autorisé à annuler ce diagnostic !" });
        }

        const dateAction = new Date()

        const operation = await prisma.$transaction(async (tx) => {
            const annulationForm = await tx.forms.create({
                data: {
                    type: 'retour_decom',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                }
            })
            const annulation = await tx.retour_decom.create({
                data: {
                    form_id: annulationForm.id,
                    decom_id: decom.id,
                    type: 'annulation_diagnostic',
                }
            })
            // Retour en vérification : la vérification technique est de nouveau possible
            await tx.form_decom.update({
                where: { id: decom.id },
                data: { statut: 'verification' },
            })
            return { annulationForm, annulation }
        })

        const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
        const link = `${GENERAL_URL}/decom-details/${decom.id}`;
        const subject = `SYSLIS - DIAGNOSTIC DECOM ANNULE`;
        const html = `
            <p>Bonjour,</p>
            <p>Le diagnostic du décommissionnement ${decom.id} a été annulé par ${echapperHtml(utilisateur.fullname)}. Une nouvelle vérification technique va être effectuée : la clôture n'est plus possible pour le moment.</p>
            <br>
            <p>Motif : ${commentaire_mail}<p>
            <br>
            <p>Retrouvez le décommissionnement à ce lien : 
            <span>
            <a href="${link}" target="_blank" style="background-color: #73dced; color: white; padding: 7px 12px; text-decoration: none; border-radius: 5px;">
                Cliquez ici !
            </a>
            </span>
            </p>
            <br><br>
            <p>Green - Pay vous remercie.</p>
        `;
        await notifierRoles([ROLE_CLOTURE_DECOM, ROLE_SUPERVISION_DECOM], subject, html)

        console.log(`Diagnostic du décommissionnement ${decom.id} annulé par ${utilisateur.username}`)
        res.status(201).json({
            message: "Diagnostic annulé : le décommissionnement est de nouveau en vérification.",
            data: operation,
        });
    } catch (error) {
        console.error("Erreur lors de l'annulation du diagnostic :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

// Re-clôture d'un décom rouvert : seuls les TPE rouverts pour correction (sn_decom.a_corriger) sont retraités,
// puis le statut du décom est recalculé d'après l'avancement de ses livraisons param et de ses réparations.
const reclotureDecom = async (req, res, { decom, decomForm, utilisateur, commentaire }) => {
    try {
        const dateAction = new Date();

        const operation = await prisma.$transaction(async (tx) => {
            const courant = await tx.form_decom.findUnique({ where: { id: decom.id }, select: { statut: true } });
            if (courant?.statut !== "complet") {
                throw new ErreurMetier("Statut de décommissionnement non conforme !");
            }

            const clotureForm = await tx.forms.create({
                data: {
                    type: "retour_decom",
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                },
            });

            const correction = await reclotureTpesCorriges(tx, { decom, decomForm, utilisateur, dateAction });

            const cloture = await tx.retour_decom.create({
                data: {
                    form_id: clotureForm.id,
                    decom_id: decom.id,
                    type: "cloture",
                    liste_sn: JSON.stringify(await instantaneTpesDecom(tx, decom.id)),
                },
            });
            const majDecom = await tx.form_decom.update({
                where: { id: decom.id },
                data: { nb_clotures: { increment: 1 } },
            });
            const statut = await recalculerStatutDecom(tx, decom.id);

            return { clotureForm, cloture, correction, statut, numero: majDecom.nb_clotures };
        }, {
            maxWait: 10000,
            timeout: 30000,
        });

        const { correction, numero } = operation;
        const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
        const link = `${GENERAL_URL}/decom-details/${decom.id}`;
        const html = `
            <p>Bonjour,</p>
            <p>Le décommissionnement ${decom.id} a été clôturé de nouveau (clôture n°${numero}) par ${echapperHtml(utilisateur.fullname)}.</p>
            <ul>
            <li><strong>TPE corrigés :</strong> ${correction.corriges}</li>
            <li><strong>Paramétrage :</strong> ${correction.parametrage}</li>
            <li><strong>A réparer :</strong> ${correction.a_reparer}</li>
            <li><strong>Rebut :</strong> ${correction.rebut}</li>
            </ul>
            <br>
            <p>Commentaire : ${commentaire_mail}<p>
            <br>
            <p>Retrouvez le décommissionnement à ce lien :
            <span>
            <a href="${link}" target="_blank" style="background-color: #73dced; color: white; padding: 7px 12px; text-decoration: none; border-radius: 5px;">
                Cliquez ici !
            </a>
            </span>
            </p>
            <br><br>
            <p>Green - Pay vous remercie.</p>
        `;
        await notifierRoles([ROLE_SUPERVISION_DECOM, 23, ROLE_VERIFICATION_DECOM], `SYSLIS - NOUVELLE CLOTURE DE DECOMMISSIONNEMENT`, html);

        console.log(`Décommissionnement ${decom.id} clôturé de nouveau (n°${numero}) par ${utilisateur.username}`);
        return res.status(200).json({
            message: `Décommissionnement clôturé avec succès (clôture n°${numero}).`,
            retourDecomForm: operation.clotureForm,
            retourDecom: operation.cloture,
            statut: operation.statut,
            ...correction,
        });
    } catch (error) {
        if (error instanceof ErreurMetier) {
            console.error(error.message);
            return res.status(400).json({ message: error.message });
        }
        console.error("Erreur lors de la nouvelle clôture du décommissionnement :", error);
        return res.status(500).json({ message: "Erreur interne lors de la clôture du décommissionnement." });
    }
};

const clotureDecom = async (req, res) => {
    try {
        const { id } = req.params;
        const { userId, commentaire, listeDecom, isReg } = req.body;

        const REBUT_STATUT_ID = 5;
        const A_REPARER_STATUT_ID = 11;
        const statutMap = {
            parametrage: 13,
            rebus: 5,
            rebut: 5,
            a_reparer: 11,
        };

        const reg = isReg === true || isReg === "true"; // normalise le booléen

        // ---- Validation ----
        const decom = await prisma.form_decom.findUnique({
            where: { id: parseInt(id, 10) },
        });
        if (!decom) {
            console.error("Décommissionnement introuvable !")
            return res.status(404).json({ message: "Décommissionnement introuvable !" });
        }
        if (decom.statut === "clos") {
            console.error("Décommissionnement déjà clôturé !")
            return res.status(400).json({ message: "Décommissionnement déjà clôturé !" });
        }
        // La clôture n'est possible qu'après confirmation du diagnostic : statut 'complet' attendu
        if (decom.statut !== "complet") {
            console.error("Statut de décommissionnement non conforme !")
            return res.status(400).json({ message: "Statut de décommissionnement non conforme !" });
        }

        const decomForm = await prisma.forms.findUnique({
            where: { id: decom.form_id },
        });
        if (!decomForm) {
            console.error("Formulaire de décommissionnement introuvable !")
            return res.status(404).json({ message: "Formulaire de décommissionnement introuvable !" });
        }
        if (decomForm.is_deleted) {
            console.error("Décommissionnement annulé !")
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: { id_user: parseInt(userId, 10) },
        });
        if (!utilisateur) {
            console.error("Utilisateur non enregistré !")
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }
        // Seuls les utilisateurs ayant le rôle cloture_decom (id 29) peuvent clôturer un décom
        if (!(await hasRole(utilisateur.id_user, ROLE_CLOTURE_DECOM))) {
            console.error(`Utilisateur ${utilisateur.username} non autorisé à clôturer le décommissionnement !`)
            return res.status(403).json({ message: "Vous n'êtes pas autorisé à clôturer ce décommissionnement !" });
        }

        // Décom déjà clôturé puis rouvert : seuls les TPE rouverts pour correction sont retraités
        if (decom.nb_clotures > 0) {
            return reclotureDecom(req, res, { decom, decomForm, utilisateur, commentaire });
        }

        const listeVerified =
            typeof listeDecom === "string" ? JSON.parse(listeDecom) : listeDecom;
        if (!Array.isArray(listeVerified) || listeVerified.length === 0) {
            console.error("Liste de décommissionnement vide ou invalide.")
            return res.status(400).json({ message: "Liste de décommissionnement vide ou invalide." });
        }

        const dateAction = new Date();

        // ATTENTION : ajoute 5 secondes (et non 1). Conservé tel quel — à renommer si non voulu.
        const addOneSecond = (date) => new Date(new Date(date).getTime() + 5000);

        // CONFIRM : source de la date de régularisation d'une ligne.
        // C'est elle qui sert à décider si une régularisation est antérieure au statut courant.
        const getRegDate = (item) =>
            item.last_modified_at ? new Date(item.last_modified_at) : dateAction;

        // Dédoublonnage par SN (dernière occurrence gagne)
        const uniqueMap = new Map();
        listeVerified.forEach((item) => uniqueMap.set(item.serial_number, item));
        const uniqueItems = [...uniqueMap.values()];

        // ---- Validations métier AVANT la transaction ----
        const statutInconnu = uniqueItems.find((item) => statutMap[item.statut] === undefined);
        if (statutInconnu) {
            console.error(`Statut inconnu pour le terminal ${statutInconnu.serial_number} : ${statutInconnu.statut}`)
            return res.status(400).json({
                message: `Statut inconnu pour le terminal ${statutInconnu.serial_number} : ${statutInconnu.statut}`,
            });
        }

        // Pour les lignes 'rebut' : une pièce ne peut pas être à la fois fonctionnelle et défectueuse
        for (const item of uniqueItems) {
            if (statutMap[item.statut] !== REBUT_STATUT_ID) continue;
            const piecesRecup = typeof item.pieces_recuperees === "string" ? JSON.parse(item.pieces_recuperees) : item.pieces_recuperees;
            const piecesDef = typeof item.pieces_defectueuses === "string" ? JSON.parse(item.pieces_defectueuses) : item.pieces_defectueuses;
            const fonc = Array.isArray(piecesRecup) ? piecesRecup : [];
            const def = Array.isArray(piecesDef) ? piecesDef : [];
            const duplicates = fonc.filter((pieceId) => def.includes(pieceId));
            if (duplicates.length) {
                console.error(`Le terminal ${item.serial_number} présente des pièces à la fois fonctionnelles et défectueuses.`)
                return res.status(400).json({
                    message: `Le terminal ${item.serial_number} présente des pièces à la fois fonctionnelles et défectueuses.`,
                });
            }
        }

        // ---- Transaction (tout en séquentiel) ----
        const cloturation = await prisma.$transaction(async (tx) => {
            const retourDecomForm = await tx.forms.create({
                data: {
                    type: "retour_decom",
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire,
                },
            });

            const retourDecom = await tx.retour_decom.create({
                data: {
                    form_id: retourDecomForm.id,
                    decom_id: decom.id,
                    type: "cloture",
                },
            });

            await tx.form_decom.update({
                where: { id: decom.id },
                data: { statut: "clos", nb_clotures: { increment: 1 } },
            });

            /***********      GESTION DES TPE     ************/

            const serials = uniqueItems.map((item) => item.serial_number);

            // TPE déjà présents dans le parc, avec leur date de statut courant
            const existingTpes = await tx.parc_tpe.findMany({
                where: { serial_number: { in: serials } },
                select: { id: true, serial_number: true, last_modified_at: true },
            });
            const existingMap = new Map(existingTpes.map((e) => [e.serial_number, e]));

            // Partition : à créer / à mettre à jour (process complet) / historique seul (régul. antérieure)
            const proceedCreate = [];
            const proceedUpdate = [];
            const historyOnly = []; // régularisation antérieure au statut courant

            for (const item of uniqueItems) {
                const existing = existingMap.get(item.serial_number);
                if (!existing) {
                    proceedCreate.push(item); // pas encore au parc -> on crée, rien à comparer
                    continue;
                }
                const isBackdated =
                    reg &&
                    existing.last_modified_at &&
                    getRegDate(item) < new Date(existing.last_modified_at);

                if (isBackdated) historyOnly.push(item);
                else proceedUpdate.push(item);
            }

            // 1. Créer les nouveaux TPE
            if (proceedCreate.length) {
                await tx.parc_tpe.createMany({
                    data: proceedCreate.map((item) => ({
                        serial_number: item.serial_number,
                        model_id: Number(item.model_id) || null,
                        created_by: utilisateur.id_user,
                        created_at: item.created_at ? addOneSecond(item.created_at) : addOneSecond(dateAction),
                        last_modified_at: item.last_modified_at
                            ? addOneSecond(item.last_modified_at)
                            : addOneSecond(dateAction),
                        statut_id: statutMap[item.statut],
                    })),
                });
            }

            // 2. Mettre à jour le statut courant des TPE existants non concernés par une régul. antérieure
            //    (update requiert serial_number @unique dans le schéma — CONFIRM)
            for (const item of proceedUpdate) {
                await tx.parc_tpe.update({
                    where: { serial_number: item.serial_number },
                    data: {
                        updated_by: utilisateur.id_user,
                        updated_at: dateAction,
                        last_modified_at: dateAction,
                        statut_id: statutMap[item.statut],
                    },
                });
            }

            // 3. Récupérer les ids de TOUS les SN (créés, mis à jour, ou historique seul)
            const allTpes = await tx.parc_tpe.findMany({
                where: { serial_number: { in: serials } },
                select: { id: true, serial_number: true },
            });
            const idBySerial = new Map(allTpes.map((t) => [t.serial_number, t.id]));

            // 4. Historique de statut pour TOUS (y compris les régularisations antérieures)
            await tx.history_tpe.createMany({
                data: uniqueItems.map((item) => ({
                    id_tpe: idBySerial.get(item.serial_number),
                    created_by: utilisateur.id_user,
                    created_at: item.created_at
                        ? addOneSecond(item.created_at)
                        : addOneSecond(getRegDate(item)),
                    statut_id: statutMap[item.statut],
                    form_id: decomForm.id,
                })),
            });

            // 5. Process REBUT — uniquement pour les lignes qui "proceed" (jamais les régul. antérieures)
            const rebutItems = [...proceedCreate, ...proceedUpdate].filter(
                (item) => statutMap[item.statut] === REBUT_STATUT_ID
            );

            // Process A_REPARER — idem, uniquement pour les lignes qui "proceed"
            const aReparerItems = [...proceedCreate, ...proceedUpdate].filter(
                (item) => statutMap[item.statut] === A_REPARER_STATUT_ID
            );

            // Suivi rebut (session + pièces) et "à réparer" (fiche + pièces), rattachés au décom
            await creerSuiviRebutEtReparation(tx, {
                rebutItems,
                aReparerItems,
                idBySerial,
                decomId: decom.id,
                utilisateur,
                dateAction,
            });

            // Liste des TPE telle que clôturée (historique des clôtures)
            await tx.retour_decom.update({
                where: { id: retourDecom.id },
                data: { liste_sn: JSON.stringify(await instantaneTpesDecom(tx, decom.id)) },
            });

            return {
                retourDecomForm,
                retourDecom,
                tpe_traites: proceedCreate.length + proceedUpdate.length,
                tpe_historique_seul: historyOnly.length,
                tpe_rebut: rebutItems.length,
                tpe_a_reparer: aReparerItems.length,
            };
        }, {
            timeout: 20000,
        });

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 26 },
                include: { users: true }
            })
            const rolesDecom = await prisma.user_roles.findMany({
                where: { role_id: 23 },
                include: { users: true }
            })
            // Vérificateurs (rôle 25) non notifiés : la requête était faite mais jamais utilisée.

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const demandeurs = rolesDecom.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/decom-details/${decom.id}`;

            const subject = `SYSLIS - CLOTURE DE DECOMMISSIONNEMENT`;
            const html = `
                <p>Bonjour,</p>
                <p>Le décommissionnement ${decom.id} a été clôturé.</p>
                <ul>
                <li><strong>Nombre de TPE :</strong> ${decom.quantite}</li>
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

        console.log(`Décommissionnement clôturé avec succès par ${utilisateur.username}`)
        return res.status(200).json({
            message: "Décommissionnement clôturé avec succès.",
            ...cloturation,
        });
    } catch (error) {
        console.error("Erreur lors de la clôture du décommissionnement :", error);
        return res
            .status(500)
            .json({ message: "Erreur interne lors de la clôture du décommissionnement." });
    }
};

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

// Fonction d'extraction d'une liste de décommissionnement par fichier excel
const extractDecom = async (req, res) => {
    try {
        const {
            userId,
        } = req.body

        // Le fichier excel est récupéré ici
        const file = req.file

        if (!file) {
            console.log("Aucun fichier reçu")
            return res.status(400).json({ message: "Excel file is required" });
        }

        // JAVASCRIPT utilise ExcelJS pour lire comme il faut les fichiers excel
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.readFile(req.file.path);
        const worksheet = workbook.worksheets[0];

        if (!worksheet) {
            console.log("Aucune feuille trouvée dans le fichier Excel")
            return res.status(400).json({ message: "Invalid Excel file" });
        }

        // Normalisation : majuscules, sans accents, espaces simples ("Modèle" -> "MODELE")
        const normaliser = (valeur) => String(valeur ?? "")
            .normalize("NFD").replace(/[̀-ͯ]/g, "")
            .replace(/\s+/g, " ").trim().toUpperCase()

        // Récupération des en-têtes
        const headers = {};
        worksheet.getRow(1).eachCell((cell, col) => {
            headers[normaliser(getCellValue(cell))] = col;
        });

        // Noms acceptés pour chaque colonne : template actuel + anciens fichiers
        const colonnes = {
            pdv: ["POINT MARCHAND", "PDV"],
            caisse: ["CAISSE"],
            sn: ["S/N", "SN"],
            modele: ["MODELE"],
            chargeur: ["CHARGEUR"],
            carteSim: ["CARTE SIM"],
            carton: ["CARTON"],
            etat: ["ETAT"],
            ri: ["RI"],
            banque: ["BANQUE"],
            tidGim: ["TID GIM"],
            tidEcobank: ["TID ECOBANK"],
            commercial: ["COMMERCIAL"],
            commentaire: ["COMMENTAIRE"],
        }
        const colonnesOptionnelles = ["chargeur", "carteSim", "carton"]
        const indexColonnes = {}
        for (const [cle, noms] of Object.entries(colonnes)) {
            const nom = noms.find((n) => headers[n])
            if (nom) {
                indexColonnes[cle] = headers[nom]
                continue
            }
            if (!colonnesOptionnelles.includes(cle)) {
                console.log(`Colonne requise manquante : ${noms[0]}`)
                return res.status(400).json({
                    message: `Colonne requise manquante : ${noms[0]}`
                });
            }
        }
        const lire = (row, cle) => indexColonnes[cle]
            ? String(getCellValue(row.getCell(indexColonnes[cle])) || "").trim()
            : ""
        const estOui = (valeur) => ["OUI", "O", "X", "OK", "1", "TRUE", "VRAI", "YES"].includes(normaliser(valeur))

        const lignes = [];
        const uniqueKeys = new Set();
        let erreur = null;
        worksheet.eachRow((row, rowNumber) => {
            if (rowNumber === 1 || erreur) return;

            const pdv = lire(row, "pdv");
            const caisse = lire(row, "caisse");
            const sn = lire(row, "sn");

            // Ignore les lignes vides ou inutiles
            if (!pdv || !sn || !caisse) {
                return;
            }
            if (sn.length != 10 || !isOnlyDigits(sn)) {
                erreur = `S/N invalide à la ligne ${rowNumber} pour le TPE ${sn}`;
                return;
            }
            if (uniqueKeys.has(sn)) {
                erreur = `Doublon de SN trouvé à la ligne ${rowNumber} pour le marchand ${pdv} avec le SN ${sn}`;
                return;
            }
            uniqueKeys.add(sn);

            const ri = lire(row, "ri").toLowerCase();
            lignes.push({
                rowNumber,
                pdv,
                caisse,
                sn,
                modele: lire(row, "modele"),
                etat: lire(row, "etat"),
                ri: ri === "ok" ? "ok" : ri === "nok" ? "nok" : "",
                commercial: lire(row, "commercial"),
                commentaire: lire(row, "commentaire"),
                banque: lire(row, "banque"),
                tid_gim: lire(row, "tidGim"),
                tid_ecobank: lire(row, "tidEcobank"),
                has_chargeur: estOui(lire(row, "chargeur")),
                has_carte_sim: estOui(lire(row, "carteSim")),
                has_carton: estOui(lire(row, "carton")),
            });
        })

        if (erreur) {
            return res.status(400).json({ message: erreur });
        }

        // Modèles connus en base (comparaison sans espaces ni accents : "A920 Pro" == "A920PRO")
        const cleModele = (valeur) => normaliser(valeur).replace(/\s/g, "")
        const modeles = await prisma.model_piece.findMany({ select: { id_model: true, nom_model: true } })
        const modeleParNom = new Map(
            modeles.filter((m) => m.nom_model).map((m) => [cleModele(m.nom_model), m])
        )
        const nomsModeles = modeles.map((m) => m.nom_model).filter(Boolean).join(", ")

        // TPE déjà au parc : leur modèle enregistré fait foi
        const tpesParc = lignes.length ? await prisma.parc_tpe.findMany({
            where: { serial_number: { in: lignes.map((l) => l.sn) } },
            select: {
                serial_number: true,
                statut_id: true,
                model_id: true,
                model_piece: { select: { nom_model: true } },
            },
        }) : []
        const parcParSn = new Map(tpesParc.map((t) => [t.serial_number, t]))

        const marchands = [];
        for (const { rowNumber, ...ligne } of lignes) {
            const tpe = parcParSn.get(ligne.sn)
            let modeleId = null
            let nomModele = ligne.modele
            if (tpe?.model_id) {
                modeleId = tpe.model_id
                nomModele = tpe.model_piece?.nom_model ?? ligne.modele
            } else {
                const modele = modeleParNom.get(cleModele(ligne.modele))
                if (!modele) {
                    return res.status(400).json({
                        message: `Modèle ${ligne.modele ? `"${ligne.modele}" invalide` : "manquant"} à la ligne ${rowNumber} pour le TPE ${ligne.sn}. Modèles possibles : ${nomsModeles}.`,
                    });
                }
                modeleId = modele.id_model
                nomModele = modele.nom_model
            }
            marchands.push({
                ...ligne,
                modele: nomModele,
                modele_id: modeleId,
                ancien_statut_id: tpe ? tpe.statut_id : null,
            })
        }

        console.log(`Extraction complète par utilisateur ${userId} !`)
        return res.status(201).json({
            message: "Extraction complète",
            data: marchands,
        });
    } catch (error) {
        console.error("Erreur lors de l'extraction du fichier Excel :", error);
        return res.status(500).json({ message: "Erreur interne" });
    }
}

// Fonction pour télécharger le template de décommissionnement au format Excel.
const downloadTemplateDecom = async (req, res) => {
    try {
        const {
            userId
        } = req.body

        const utilisateur = userId ? await prisma.users.findUnique({
            where: {
                id_user: parseInt(userId),
            },
            select: {
                id_user: true,
                username: true,
            },
        }) : null

        const workbook = new ExcelJS.Workbook();

        const decomSheet = workbook.addWorksheet('Décommissionnement');
        const decomHeaders = [
            "Point Marchand",
            "Caisse",
            "S/N",
            "Modèle",
            "Chargeur",
            "Carte SIM",
            "Carton",
            "Etat",
            "RI",
            "Banque",
            "TID GIM",
            "TID ECOBANK",
            "Commercial",
            "Commentaire",
        ];
        const decomHeaderRow = decomSheet.addRow(decomHeaders);
        decomHeaderRow.eachCell((cell) => {
            cell.font = { bold: true };
            cell.border = {
                top: { style: "thin" },
                left: { style: "thin" },
                bottom: { style: "thin" },
                right: { style: "thin" },
            };
            cell.alignment = { vertical: "middle", horizontal: "center" };
        });

        // Feuille de référence des modèles + listes déroulantes (Modèle, Chargeur, Carte SIM, Carton)
        const modeles = await prisma.model_piece.findMany({
            where: { nom_model: { not: null } },
            select: { nom_model: true },
            orderBy: { nom_model: 'asc' },
        })
        const modelesSheet = workbook.addWorksheet('Modeles');
        modelesSheet.addRow(["Modèle"]).font = { bold: true };
        modeles.forEach((m) => modelesSheet.addRow([m.nom_model]));
        const NB_LIGNES_TEMPLATE = 500
        for (let ligne = 2; ligne <= NB_LIGNES_TEMPLATE + 1; ligne++) {
            if (modeles.length) {
                decomSheet.getCell(`D${ligne}`).dataValidation = {
                    type: 'list',
                    allowBlank: true,
                    formulae: [`Modeles!$A$2:$A$${modeles.length + 1}`],
                };
            }
            for (const col of ['E', 'F', 'G']) {
                decomSheet.getCell(`${col}${ligne}`).dataValidation = {
                    type: 'list',
                    allowBlank: true,
                    formulae: ['"Oui,Non"'],
                };
            }
        }

        const buffer = await workbook.xlsx.writeBuffer();
        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );

        res.setHeader(
            "Content-Disposition",
            `attachment; filename=decom_template.xlsx`
        );
        res.send(buffer);

        console.log(`Template de décommissionnement téléchargé avec succès par ${utilisateur?.username} ID ${utilisateur?.id_user} !`);

    } catch (error) {
        console.error('Erreur de téléchargement du template de décommissionnement:', error);
        return res.status(500).json({ message: 'Erreur serveur' });
    }
}

// Fonction pour télécharger un export excel d'une demande de décommissionnement et des vérifications techniques
const exportOneDecomToExcel = async (req, res) => {
    try {
        const { id } = req.params;

        const decom = await prisma.form_decom.findUnique({
            where: {
                id: parseInt(id)
            },
            include: {
                forms: true,
                sn_decom: true,
            }
        })

        if (!decom) {
            console.error('Décommissionnement introuvable !')
            return res.status(404).json({ message: "Décommissionnement introuvable !" });
        }

        if (decom.forms.is_deleted) {
            console.error('Décommissionnement annulé !')
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }

        const listeDecom = typeof decom.liste_decom === "string"
            ? JSON.parse(decom.liste_decom)
            : decom.liste_decom;

        const pieces = await prisma.items.findMany({
            where: {
                type: 'PIECE',
                is_deleted: false,
            }
        })
        const piecesMap = new Map(pieces.map(p => [p.id_piece, p.nom_piece]));

        const workbook = new ExcelJS.Workbook();

        // Nom des modèles pour les lignes qui n'ont que l'id (nomModele absent)
        const modelesExport = await prisma.model_piece.findMany({ select: { id_model: true, nom_model: true } })
        const nomsModeles = new Map(modelesExport.map((m) => [m.id_model, m.nom_model]))

        const decomSheet = workbook.addWorksheet('Décommissionnement');
        const decomHeaders = [
            "Index",
            "Point Marchand",
            "Caisse",
            "S/N",
            "Modèle",
            "Banque",
            "TID GIM",
            "TID ECOBANK",
            "Chargeur",
            "Carte SIM",
            "Carton",
            "Etat",
            "RI",
            "Commercial",
            "Commentaire",
            "Statut Decom",
        ];
        const decomHeaderRow = decomSheet.addRow(decomHeaders);
        decomHeaderRow.eachCell((cell) => {
            cell.font = { bold: true };
            cell.border = {
                top: { style: "thin" },
                left: { style: "thin" },
                bottom: { style: "thin" },
                right: { style: "thin" },
            };
            cell.alignment = { vertical: "middle", horizontal: "center" };
        });

        const piecesHeaders = pieces.map((item) => {
            return item.nom_piece.toUpperCase()
        })

        const verificationSheet = workbook.addWorksheet('Vérifications');
        const verificationHeaders = [
            "Index",
            "Point Marchand",
            "S/N",
            "Commentaire de retour",
            "Statut",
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

        listeDecom.forEach((item, index) => {
            const hasChargeur = item.hasChargeur ? "Oui" : "Non";
            const hasCarteSim = item.hasCarteSim ? "Oui" : "Non";
            const hasCarton = item.hasCarton ? "Oui" : "Non";
            decomSheet.addRow([
                index + 1,
                item.pointMarchand,
                item.caisse,
                item.terminalSN,
                item.nomModele || nomsModeles.get(Number(item.modele)) || 'N/A',
                item.banque,
                item.idGim,
                item.idEcobank,
                hasChargeur,
                hasCarteSim,
                hasCarton,
                item.etat,
                item.RI,
                item.nomCommercial,
                item.commentaire,
                decom.statut,
            ])
        });


        decom.sn_decom?.forEach((item, index) => {

            const listePiecesRecup = typeof item.pieces_recuperees === "string"
                ? JSON.parse(item.pieces_recuperees)
                : item.pieces_recuperees || [];

            const listePiecesDef = typeof item.pieces_defectueuses === "string"
                ? JSON.parse(item.pieces_defectueuses)
                : item.pieces_defectueuses || [];

            const piecesStatus = pieces.map(piece => {

                if (item.statut === "checking") {
                    return "";
                }

                if (listePiecesRecup.includes(piece.id_piece)) {
                    return "OK";
                }

                if (listePiecesDef.includes(piece.id_piece)) {
                    return "NOK";
                }

                return "";
            });

            const statut = item.statut == 'rebus' || item.statut == 'rebut' ? 'rebut' : item.statut

            verificationSheet.addRow([
                index + 1,
                item.point_marchand,
                item.serial_number,
                item.commentaire_retour,
                statut,
                ...piecesStatus,
            ]);
        });

        const buffer = await workbook.xlsx.writeBuffer();
        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );

        res.setHeader(
            "Content-Disposition",
            `attachment; filename=decom_${id}.xlsx`
        );
        res.send(buffer);

        console.log('Export du décommissionnement téléchargé avec succès !');

    } catch (error) {
        console.error('Erreur exportOneDecomToExcel:', error);
        return res.status(500).json({ message: 'Erreur serveur' });
    }
}

// Fonction pour avoir la liste de tous les TPE avec le statut 'a_reparer' et 'repare' provenant d'une vérification de décommissionnement
const getAllTpeRepare = async (req, res) => {
    try {
        // Comme la liste des TPE au rebut : les TPE actuellement en réparation, avec leur session ouverte
        // (session non clôturée et TPE encore dans le circuit : à réparer, en réparation ou réparé)
        const tpe = await prisma.tpe_a_reparer.findMany({
            where: {
                is_deleted: false,
                is_clos: false,
                parc_tpe: { statut_id: { in: STATUTS_PARC_REPARATION } },
            },
            select: {
                id: true,
                etat: true,
                nom_marchand: true,
                decom_id: true,
                reparation_id: true,
                mise_en_reparation_id: true,
                created_by: true,
                created_at: true,
                last_modified_at: true,
                parc_tpe: {
                    select: {
                        serial_number: true,
                        model_id: true,
                        model_piece: true,
                        statut_id: true,
                        statut_tpe: { select: { statut: true } },
                    }
                },
                pieces_a_reparer: {
                    select: {
                        piece_id: true,
                        etat: true,
                        items: {
                            select: {
                                nom_piece: true,
                            }
                        },
                    },
                },
            },
            orderBy: {
                last_modified_at: 'desc',
            },
        });

        res.status(200).json(tpe);
    } catch (error) {
        console.error("Erreur lors de la récupération des TPE à réparer :", error)
        res.status(500).json({ message: "Erreur lors de la récupération des TPE à réparer" });
    }
}

// const reparerTpe = async (req, res) => {
//     try {
//         const {
//             sn: terminalSn,
//         } = req.params
//         const {
//             userId,
//         } = req.body

//         const utilisateur = await prisma.users.findUnique({
//             where: {
//                 id_user: parseInt(userId),
//             },
//         })
//         if (!utilisateur) {
//             console.error('Utilisateur non enregistré !')
//             return res.status(404).json({ message: "Utilisateur non enregistré !" });
//         }
//         const dateAction = new Date()

//         const modification = await prisma.$transaction(async (tx) => {
//             const tpe = await tx.parc_tpe.upsert({
//                 where: {
//                     serial_number: terminalSn,
//                 },
//                 update: {
//                     updated_at: dateAction,
//                     updated_by: utilisateur.id_user,
//                     last_modified_at: dateAction,
//                     statut_id: 10,
//                 },
//                 create: {
//                     serial_number: terminalSn,
//                     created_at: dateAction,
//                     created_by: utilisateur.id_user,
//                     last_modified_at: dateAction,
//                     statut_id: 10,
//                 }
//             })

//             await tx.history_tpe.create({
//                 data: {
//                     id_tpe: tpe.id,
//                     created_at: dateAction,
//                     created_by: utilisateur.id_user,
//                     statut_id: 10,
//                 }
//             })

//             const reparationForm = await tx.forms.create({
//                 data: {
//                     created_at: dateAction,
//                     last_modified_at: dateAction,
//                     created_by: utilisateur.id_user,
//                     nom_user: utilisateur.fullname,
//                     type: 'reparation_tpe',
//                     commentaire,
//                 }
//             })

//             const reparation = await tx.reparation_tpe.create({
//                 data: {
//                     form_id: reparationForm.id,
//                     quantite: 1,
//                 }
//             })

//             return {
//                 tpe,
//             }
//         })

//         console.log('Opération effectuée avec succès !')
//         res.status(201).json({
//             message: 'Opération effectuée avec succès !',
//             data: modification,
//         });
//     } catch (error) {
//         console.error("Erreur lors de l'opération :", error);
//         res.status(500).json({ message: "Erreur interne" });
//     }
// }

function getCellValue(cell) {
    if (!cell || cell.value == null) return "";
    if (typeof cell.value === "object" && cell.value.richText) {
        return cell.value.richText.map(t => t.text).join("");
    }
    return String(cell.value).trim();
}
const normalize = (value) => {
    if (value === null || value === undefined) return null;
    return String(value).trim();
};


const extractSnReparation = async (req, res) => {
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

        const requireHeader = "SERIAL NUMBER"

        if (!headers[requireHeader]) {
            console.log(`Colonne requise manquante : ${requireHeader}`)
            return res.status(400).json({
                message: `Missing required column: ${requireHeader}`
            });
        }

        const serials = [];
        const snSet = new Set()
        let duplicateError = null;
        let formatError = null;
        let statutError = null;
        const isOnlyDigits = (str) => /^\d+$/.test(str);

        worksheet.eachRow((row, rowNumber) => {
            if (rowNumber === 1) return;

            const sn = normalize(row.getCell(headers[requireHeader]).value);
            if (!sn) return;

            if (snSet.has(sn)) {
                duplicateError = {
                    rowNumber,
                    sn,
                };
                return;
            }
            if (sn.length != 10 || !isOnlyDigits(sn)) {
                formatError = {
                    rowNumber,
                    sn,
                };
                return;
            }

            snSet.add(sn)
            // console.log("Données extraites ligne", rowNumber, marchand);
        })

        if (formatError) {
            return res.status(400).json({
                message: `SN invalide à la ligne ${formatError.rowNumber} pour le SN ${formatError.sn}`,
            });
        }
        if (duplicateError) {
            return res.status(400).json({
                message: `Doublon trouvé à la ligne ${duplicateError.rowNumber} pour le SN ${duplicateError.sn}`,
            });
        }

        let statut = 'non enregistré'
        const listeSn = [...snSet]
        for (let sn of listeSn) {
            const serial_number = await prisma.parc_tpe.findUnique({
                where: {
                    serial_number: sn
                },
                include: {
                    statut_tpe: true
                }
            })
            if (serial_number.statut_tpe.statut != 'a_reparer') {
                console.error(`Statut invalide pour le S/N ${serial_number.serial_number} avec le statut ${serial_number.statut_tpe.statut}`)
                return res.status(400).json({
                    message: `Statut invalide pour le S/N ${serial_number.serial_number} avec le statut ${serial_number.statut_tpe.statut}`,
                });
            }
            if (serial_number) {
                statut = serial_number.statut_tpe.statut
            }

            const tpeAreparer = await prisma.tpe_a_reparer.findFirst({
                where: {
                    tpe_id: serial_number.id,
                    is_deleted: false,
                    is_clos: false,
                    etat: 'defectueux',
                },
                orderBy: {
                    id: 'desc',
                },
            });
            const pieces_a_reparer = await prisma.pieces_a_reparer.findMany({
                where: {
                    sn_id: tpeAreparer.id,
                },
                select: {
                    items: true,
                    piece_id: true,
                },
            })
            const listePiece = new Array(...pieces_a_reparer)
            const element = {
                sn,
                statut,
                listePiece,
                marchand: tpeAreparer.nom_marchand,
            }
            serials.push(element)
        }
        // const serialList = [...serials]
        // console.log(serials)
        console.log(`Extraction complète par utilisateur ${userId} !`)
        return res.status(201).json({
            message: "Extraction complète",
            data: serials,
        });
    } catch (error) {
        console.error("Erreur lors de l'extraction du fichier Excel :", error);
        return res.status(500).json({ message: "Erreur interne" });
    }
}

// reparerListeTpe a été déplacé dans reparationTpeController.js (réparation par lots avec validation)

const getAllLivraisonReparation = async (req, res) => {
    try {
        const livraisons = await prisma.livraison_tpe_repare.findMany({
            include: {
                forms: true,
                reception_tpe_repare: {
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

        res.status(200).json(livraisons);
    } catch (error) {
        console.error("Erreur lors de la récupération des livraisons de TPE réparés :", error)
        res.status(500).json({ message: "Erreur lors de la récupération des livraisons de TPE réparés" });
    }
}

const getOneLivraisonReparation = async (req, res) => {
    try {
        const {
            id
        } = req.params

        const livraison = await prisma.livraison_tpe_repare.findUnique({
            where: {
                id: parseInt(id)
            }, include: {
                forms: {
                    include: {
                        users_forms_created_byTousers: true,
                        users_forms_updated_byTousers: true,
                    },
                },
                reception_tpe_repare: {
                    include: {
                        forms: true,
                    },
                },
            },
        })
        console.log(`Livraison des réparations ${id}`)
        res.status(200).json(livraison);
    } catch (error) {
        console.error("Erreur lors de la récupération de la livraison : ", error)
        res.status(500).json({ message: "Erreur lors de la récupération de la livraison : " });
    }
}

const receptionLivraisonReparation = async (req, res) => {
    try {
        const {
            id
        } = req.params
        const {
            commentaire,
            listeReparation,
            listeValidee,
            quantite,
            userId,
            dateReception,
            isReg,
        } = req.body

        const livraison = await prisma.livraison_tpe_repare.findUnique({
            where: {
                id: parseInt(id)
            },
        })

        const livraisonForm = await prisma.forms.findUnique({
            where: {
                id: parseInt(livraison.form_id)
            },
        })

        if (!livraison) {
            console.error('Livraison des TPE réparés introuvable !')
            return res.status(404).json({ message: "Livraison des TPE réparés introuvable !" });
        }
        if (livraison.statut == 'valide') {
            console.error('Livraison des TPE réparés déjà réceptionnée !')
            return res.status(400).json({ message: "Livraison des TPE réparés déjà réceptionnée !" });
        }
        if (livraison.statut != 'en_cours') {
            console.error('Statut de la livraison des TPE réparés invalide !')
            return res.status(400).json({ message: "Statut de la livraison des TPE réparés invalide !" });
        }
        if (livraisonForm.is_deleted) {
            console.error('Livraison des TPE réparés déjà supprimée !')
            return res.status(400).json({ message: "Livraison des TPE réparés déjà supprimée !" });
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
        // Seuls les utilisateurs reception_reparation (id 36) réceptionnent les livraisons de TPE réparés
        if (!(await hasRole(utilisateur.id_user, 36))) {
            console.error(`Utilisateur ${utilisateur.username} non autorisé à réceptionner une livraison de TPE réparés !`)
            return res.status(403).json({ message: "Vous n'êtes pas autorisé à réceptionner cette livraison !" });
        }

        const details = typeof listeReparation === "string" ? JSON.parse(listeReparation) : listeReparation;
        const detailsValidee = typeof listeValidee === "string" ? JSON.parse(listeValidee) : listeValidee;

        const reg = isReg == "false" ? false : true
        let dateAction = new Date()
        const dateVer = new Date(dateReception)
        if (!isNaN(dateVer.valueOf())) {
            dateAction = new Date(dateReception)
        }

        const operation = await prisma.$transaction(async (tx) => {
            const receptionForm = await tx.forms.create({
                data: {
                    type: 'reception_tpe_repare',
                    created_by: utilisateur.id_user,
                    nom_user: utilisateur.fullname,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    commentaire,
                }
            })

            const reception = await tx.reception_tpe_repare.create({
                data: {
                    form_id: receptionForm.id,
                    livraison_id: livraison.id,
                    type: 'reception',
                    quantite: Number(quantite),
                    liste_sn: JSON.stringify(detailsValidee),
                }
            })

            const livraisonReparation = await tx.livraison_tpe_repare.update({
                where: {
                    id: livraison.id
                },
                data: {
                    statut: 'livre',
                    liste_sn: JSON.stringify(details),
                }
            })

            // Si la livraison provient d'un lot de réparation issu d'un décom,
            // le décom passe en receptionne_decom_repare quand TOUS ses TPE ont été reçus
            const decomStatut = await avancerDecomApresReceptionReparation(tx, livraison.reparation_id)

            if (files_content.length > 0) {
                await tx.fichiers.createMany({
                    data: files_content.map(fichier => ({
                        path: fichier.path,
                        filename: fichier.name,
                        originalName: fichier.name,
                        mimeType: fichier.type,
                        size: fichier.size,
                        uploaded_by: utilisateur.id_user,
                        form_id: livraisonForm.id,
                        type_formulaire: 'livraison',
                        role: 'receveur',
                        created_at: dateAction,
                    }))
                })
            }

            return {
                receptionForm,
                reception,
                livraisonReparation,
            }
        })

        /****************    GESTION DES MAILS     *****************/
        // Le mail est envoyé après la transaction : un échec d'envoi ne doit pas annuler l'opération.
        try {
            const rolesSupervision = await prisma.user_roles.findMany({
                where: { role_id: 37 },
                include: { users: true }
            })
            const rolesLivraison = await prisma.user_roles.findMany({
                where: { role_id: 35 },
                include: { users: true }
            })
            // NOTE: removed the role_id 25 (verificateurs) query — it was fetched but
            // never used. Re-add it here and include it in the mail loop if needed.

            const superviseurs = rolesSupervision.map(us => us.users.email)
            const livreurs = rolesLivraison.map(us => us.users.email)

            const commentaire_mail = echapperHtml(commentaire ? commentaire : '(sans commentaire)');
            const url = GENERAL_URL
            const link = `${url}/livraison-tpe-repare/${livraison.id}`;

            const subject = `SYSLIS - RECEPTION TPE REPARE`;
            // FIX #1: was ${quantite} (undefined in this scope → ReferenceError).
            const html = `
                <p>Bonjour,</p>
                <p>La livraison ${id} des TPEs réparés a été réceptionné par ${echapperHtml(utilisateur.fullname)}.</p>
                <ul>
                <li><strong>Nombre de TPE :</strong> ${detailsValidee.length}</li>
                </ul>
                <br>
                <p>Commentaire : ${commentaire_mail}<p>
                <br>
                <p>Retrouvez la livraison à ce lien : 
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
            const destinataires = [...new Set([...superviseurs, ...livreurs].filter(Boolean))];
            await sendMail({
                to: configEmail,
                bcc: destinataires,
                subject,
                html,
            });
        } catch (mailError) {
            console.error("Erreur lors de l'envoi des mails :", mailError);
        }

        console.log(`Livraison de TPE réparés ${id} réceptionnée avec succès par ${utilisateur.username}`)
        res.status(201).json({
            message: `Livraison de TPE réparés ${id} réceptionnée avec succès par ${utilisateur.username}`,
            data: operation,
        });
    } catch (error) {
        console.error("Erreur lors de la validation de la demande de mise au rebut :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

const cloturerLivraisonReparation = async (req, res) => {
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

        const PARAM_STATUT_ID = 4; // statut "parametrage"

        const livraisonId = parseInt(id, 10);
        if (Number.isNaN(livraisonId)) {
            console.error("Identifiant de livraison invalide.")
            return res.status(400).json({ message: "Identifiant de livraison invalide." });
        }

        // 1. Charger et valider la demande AVANT d'accéder à ses champs
        const livraison = await prisma.livraison_tpe_repare.findUnique({
            where: { id: livraisonId },
        });
        if (!livraison) {
            console.error("Livraison de TPE réparés introuvable !")
            return res.status(404).json({ message: "Livraison de TPE réparés introuvable !" });
        }
        if (livraison.statut !== "livre") {
            console.error("Statut de la livraison de TPE réparés invalide !")
            return res.status(400).json({ message: "Statut de la livraison de TPE réparés invalide !" });
        }

        const livraisonForm = await prisma.forms.findUnique({
            where: { id: parseInt(livraison.form_id, 10) },
        });
        if (!livraisonForm) {
            console.error("Formulaire de livraison de TPE réparés introuvable !")
            return res.status(404).json({ message: "Formulaire de livraison de TPE réparés introuvable !" });
        }
        if (livraisonForm.is_deleted) {
            console.error("Livraison de TPE réparés déjà supprimée !")
            return res.status(400).json({ message: "Livraison de TPE réparés déjà supprimée !" });
        }

        const utilisateur = await prisma.users.findUnique({
            where: { id_user: parseInt(userId, 10) },
        });
        if (!utilisateur) {
            console.error("Utilisateur introuvable !")
            return res.status(404).json({ message: "Utilisateur introuvable !" });
        }
        // Seuls les utilisateurs reception_reparation (id 36) clôturent les livraisons de TPE réparés
        if (!(await hasRole(utilisateur.id_user, 36))) {
            console.error(`Utilisateur ${utilisateur.username} non autorisé à clôturer une livraison de TPE réparés !`)
            return res.status(403).json({ message: "Vous n'êtes pas autorisé à clôturer cette livraison !" });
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

        const serials = detailsValidee.map((t) => t.sn);

        // 3. Toutes les écritures dans UNE transaction, en séquentiel
        const operation = await prisma.$transaction(async (tx) => {

            const clotureForm = await tx.forms.create({
                data: {
                    commentaire,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    created_by: utilisateur.id_user,
                    nom_user: utilisateur.fullname,
                    type: 'reception_tpe_repare',
                }
            })
            const cloture = await tx.reception_tpe_repare.create({
                data: {
                    livraison_id: livraisonId,
                    form_id: clotureForm.id,
                    type: 'cloture',
                    quantite,
                    liste_sn: JSON.stringify(listeValidee),
                }
            })

            // Créer uniquement les parc_tpe manquants
            await tx.parc_tpe.createMany({
                data: serials.map((serial) => ({
                    serial_number: serial,
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    statut_id: PARAM_STATUT_ID,
                })),
                skipDuplicates: true,
            });

            // Mettre TOUS les TPE (existants + nouveaux) au statut paramétrage
            await tx.parc_tpe.updateMany({
                where: { serial_number: { in: serials } },
                data: {
                    updated_by: utilisateur.id_user,
                    updated_at: dateAction,
                    last_modified_at: dateAction,
                    statut_id: PARAM_STATUT_ID,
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
                    statut_id: PARAM_STATUT_ID,
                    form_id: clotureForm.id, // était "decomForm.id" (non défini)
                })),
            });

            // Les TPE réparés sortent du circuit de réparation : leur session est clôturée
            await cloturerSessionsReparation(tx, allTpes.map((tpe) => tpe.id), { userId: utilisateur.id_user, dateAction });

            // CONFIRM: clôturer la demande elle-même (valeur de statut à adapter)
            await tx.livraison_tpe_repare.update({
                where: { id: livraisonId },
                data: {
                    statut: 'clos', // CONFIRM: la valeur attendue par votre schéma
                },
            });

            return { tpe_traites: allTpes.length };
        });

        console.log(`Livraison des TPE réparés ${livraisonId} clôturée avec succès par ${utilisateur.username}.`)
        return res.status(200).json({
            message: `Livraison des TPE réparés ${livraisonId} clôturée avec succès par ${utilisateur.username}.`,
            ...operation,
        });
    } catch (error) {
        console.error("Erreur lors de la clôture de la livraison des TPE réparés :", error);
        return res
            .status(500)
            .json({ message: "Erreur interne lors de la clôture de la livraison des TPE réparés." });
    }
};

const miseEnReparationTpe = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            commentaire,
            listeReparation,
            quantite,
            userId,
            dateOperation,
            // isReg,
        } = req.body;

        const files = req.files?.files || [];
        const files_content = files.length ? files.map(file => ({
            name: file.originalname,
            path: file.path,
            type: file.mimetype,
            size: file.size
        }))
            : [];

        const A_REPARER_STATUT_ID = 11; // statut "à réparer"

        const utilisateur = await prisma.users.findUnique({
            where: { id_user: parseInt(userId, 10) },
        });
        if (!utilisateur) {
            console.error("Utilisateur introuvable !")
            return res.status(404).json({ message: "Utilisateur introuvable !" });
        }

        // Date d'action
        let dateAction = new Date();
        const dateVer = new Date(dateOperation);
        if (!Number.isNaN(dateVer.valueOf())) {
            dateAction = dateVer;
        }

        // 2. Parser et valider la liste AVANT la transaction
        const detailsListe =
            typeof listeReparation === "string" ? JSON.parse(listeReparation) : listeReparation;
        if (!Array.isArray(detailsListe) || detailsListe.length === 0) {
            return res.status(400).json({ message: "Liste de terminaux vide ou invalide." });
        }

        // On garde les pièces groupées PAR terminal pour pouvoir relier
        // chaque pièce à la bonne session / au bon snapshot plus tard.
        const terminaux = detailsListe.map((terminal) => {
            const piecesDef = Array.isArray(terminal.pieces_defectueuses)
                ? terminal.pieces_defectueuses
                : [];

            const pieces = piecesDef.map((pieceId) => ({ piece_id: pieceId, etat: "defectueux" }));

            return {
                serial: terminal.terminalSN,
                pieces,
                pointMarchand: terminal.pointMarchand,
                modele: toModelId(terminal.modele),
                commentaire: terminal.etatTpe,
            };
        });

        const serials = terminaux.map((t) => t.serial);

        // Modèle : obligatoire pour les TPE qui n'ont pas encore de modèle au parc, et doit exister.
        // Un modèle déjà enregistré au parc fait foi (jamais écrasé).
        const tpesParcReparation = await getTpesParc(prisma, serials)
        const terminauxModele = terminaux.map((t) => ({ serial: String(t.serial), modelId: t.modele }))
        const sansModele = terminauxModele.find((t) => !t.modelId && !tpesParcReparation.get(t.serial)?.modelId)
        if (sansModele) {
            console.error(`Modèle manquant pour le TPE ${sansModele.serial} !`)
            return res.status(400).json({ message: `Modèle manquant pour le TPE ${sansModele.serial} !` });
        }
        const erreurModeleReparation = await verifierModelesExistants(prisma, terminauxModele)
        if (erreurModeleReparation) {
            console.error(erreurModeleReparation)
            return res.status(400).json({ message: erreurModeleReparation });
        }

        // Session de réparation : un TPE déjà dans un lot (en réparation, 14) ou réparé en attente de
        // livraison (10) ne peut pas ouvrir une nouvelle session (le lot en cours serait faussé)
        const statutsAvant = await prisma.parc_tpe.findMany({
            where: { serial_number: { in: serials.map((sn) => String(sn)) } },
            select: { id: true, serial_number: true, statut_id: true },
        });
        const dejaEnLot = statutsAvant.filter((t) => [14, 10].includes(t.statut_id));
        // TPE au rebut : la mise en réparation est leur seule sortie du rebut (session de rebut clôturée plus bas)
        const tpesAuRebut = new Set(statutsAvant.filter((t) => t.statut_id === STATUT_PARC_REBUT).map((t) => t.id));
        if (dejaEnLot.length > 0) {
            const liste = dejaEnLot.map((t) => t.serial_number).join(', ');
            console.error(`TPE déjà en cours de réparation : ${liste}`)
            return res.status(400).json({ message: `TPE déjà dans un lot de réparation ou réparés en attente de livraison : ${liste}` });
        }

        // 3. Toutes les écritures dans UNE transaction, en séquentiel
        const operation = await prisma.$transaction(async (tx) => {

            const miseEnReparationForm = await tx.forms.create({
                data: {
                    commentaire,
                    type: "mise_en_reparation",
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                },
            });

            const miseEnReparation = await tx.mise_en_reparation.create({
                data: {
                    form_id: miseEnReparationForm.id,
                    quantite: detailsListe.length,
                    liste_sn: JSON.stringify(detailsListe),
                },
            });

            if (files_content.length > 0) {
                await tx.fichiers.createMany({
                    data: files_content.map(fichier => ({
                        path: fichier.path,
                        filename: fichier.name,
                        originalName: fichier.name,
                        mimeType: fichier.type,
                        size: fichier.size,
                        uploaded_by: utilisateur.id_user,
                        form_id: miseEnReparationForm.id,
                        type_formulaire: 'mise_en_reparation_tpe',
                        role: 'demandeur',
                        created_at: dateAction,
                    }))
                })
            }

            /***********        GESTION DES TPE        ***********/

            // Créer les parc_tpe manquants avec leur modèle, compléter le modèle des TPE existants sans modèle
            await creerTpesEtCompleterModeles(tx, terminauxModele, {
                created_by: utilisateur.id_user,
                created_at: dateAction,
                last_modified_at: dateAction,
                statut_id: A_REPARER_STATUT_ID,
            });

            // Mettre TOUS les TPE (existants + nouveaux) au statut a_reparer
            await tx.parc_tpe.updateMany({
                where: { serial_number: { in: serials } },
                data: {
                    updated_by: utilisateur.id_user,
                    updated_at: dateAction,
                    last_modified_at: dateAction,
                    statut_id: A_REPARER_STATUT_ID,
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
                    statut_id: A_REPARER_STATUT_ID,
                    form_id: miseEnReparationForm.id,
                })),
            });

            for (const t of terminaux) {
                const tpe = tpeBySerial.get(t.serial);
                if (!tpe) continue;

                // Une seule session de réparation ouverte par TPE : la précédente éventuelle est clôturée
                await cloturerSessionsReparation(tx, [tpe.id], { userId: utilisateur.id_user, dateAction });

                // TPE qui sort du rebut : sa session de rebut est clôturée, et les pièces déjà récupérées
                // sur ce TPE (utilisées / mises en stock) manquent : elles sont ajoutées aux pièces à réparer
                let piecesSession = t.pieces;
                if (tpesAuRebut.has(tpe.id)) {
                    const { piecesRecuperees } = await cloturerSessionRebut(tx, tpe.id, { userId: utilisateur.id_user, dateAction });
                    piecesSession = [...piecesSession, ...piecesRecuperees.map((pieceId) => ({ piece_id: pieceId, etat: "defectueux" }))];
                }
                // Une pièce une seule fois par session (clé sn_id + piece_id)
                piecesSession = [...new Map(piecesSession.map((p) => [Number(p.piece_id), { ...p, piece_id: Number(p.piece_id) }])).values()];

                const tpeAreparer = await tx.tpe_a_reparer.create({
                    data: {
                        tpe_id: tpe.id,
                        nom_marchand: t.pointMarchand,
                        mise_en_reparation_id: miseEnReparation.id,
                        etat: "defectueux",
                        commentaire: t.commentaire,
                        created_at: dateAction,
                        last_modified_at: dateAction,
                        created_by: utilisateur.id_user,
                    },
                });

                if (piecesSession.length) {
                    await tx.pieces_a_reparer.createMany({
                        data: piecesSession.map((p) => ({
                            sn_id: tpeAreparer.id,
                            piece_id: p.piece_id,
                            etat: p.etat,
                            created_by: utilisateur.id_user,
                            created_at: dateAction,
                        })),
                    });
                }
            }

            return { tpe_traites: allTpes.length };
        });

        console.log(`Mise en réparation de ${detailsListe.length} TPE(s) effectuée avec succès par ${utilisateur.username}.`)
        return res.status(200).json({
            message: `Mise en réparation de ${detailsListe.length} TPE(s) effectuée avec succès par ${utilisateur.username}.`,
            ...operation,
        });
    } catch (error) {
        console.error("Erreur lors de la mise en réparation :", error);
        return res
            .status(500)
            .json({ message: "Erreur interne lors de la mise en réparation." });
    }
};

// Fonction pour extraire les données excel pour la mise en réparation
const extractMiseEnReparation = async (req, res) => {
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

                if (etat === "NOK" || etat === "nok") {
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

// Fonction pour télécharger le template servant à l'import des mise au rebut ou réparation par excel
const downloadTemplateLiaisonTpePieces = async (req, res) => {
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

        const verificationSheet = workbook.addWorksheet('Liste Sn');
        const verificationHeaders = [
            "S/N",
            "Modele",
            "Statut",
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

// Fonction pour extraire les données excel pour la liaison pièces TPE
const extractLiaisonTpePiecesData = async (req, res) => {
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

            const terminalSN = String(getCellValue(row.getCell(headers["S/N"])) || "").trim();
            const modele = String(getCellValue(row.getCell(headers["MODELE"])) || "").trim();
            const statut = String(getCellValue(row.getCell(headers["STATUT"])) || "").trim();
            const listePieceRec = [];
            const listePieceDef = [];
            for (const { colIndex, pieceId } of pieceColumns) {
                const etat = String(
                    getCellValue(row.getCell(colIndex)) || ""
                ).trim().toUpperCase();

                if ((!etat || etat === "1" || etat === "OK") && statut === "rebut") {
                    listePieceRec.push(pieceId);
                } else if (etat === "NOK" || etat === "0") {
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
            // if (terminalSN && !) {
            //     invalidModelRowError = {
            //         rowNumber,
            //         terminal: { terminalSN }
            //     };
            //     return;
            // }

            const terminal = {
                terminalSN,
                modele,
                statut,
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

        for (terminal of terminals) {
            const serial_number = await prisma.parc_tpe.findUnique({
                where: {
                    serial_number: terminal.terminalSN
                },
                include: {
                    statut_tpe: true
                }
            })
            if (serial_number.statut_tpe.statut != terminal.statut) {
                console.error(`Statut ${terminal.statut} invalide pour le S/N ${serial_number.serial_number} au statut ${serial_number.statut_tpe.statut}`)
                return res.status(400).json({
                    message: `Statut ${terminal.statut} invalide pour le S/N ${serial_number.serial_number} au statut ${serial_number.statut_tpe.statut}`,
                });
            }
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

const liaisonTpePieces = async (req, res) => {
    try {
        // NOTE: on suppose ici que `id` (param de route) est l'id du decom concerné.
        // C'est la seule source possible dans la fonction d'origine (decom.id n'était jamais défini).
        const { userId, listeSn } = req.body;

        const REBUT_STATUT_ID = 5;
        const A_REPARER_STATUT_ID = 11;

        const utilisateur = await prisma.users.findUnique({
            where: { id_user: parseInt(userId, 10) },
        });
        if (!utilisateur) {
            console.error("Utilisateur non enregistré !");
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }

        const listeVerified =
            typeof listeSn === "string" ? JSON.parse(listeSn) : listeSn;
        if (!Array.isArray(listeVerified) || listeVerified.length === 0) {
            console.error("Liste de sn vide ou invalide.");
            return res.status(400).json({ message: "Liste de sn vide ou invalide." });
        }

        const dateAction = new Date();

        // Parse + garantie tableau (factorisé, utilisé partout)
        const parseArray = (val) => {
            const parsed = typeof val === "string" ? JSON.parse(val) : val;
            return Array.isArray(parsed) ? parsed : [];
        };

        // Dédoublonnage par SN (dernière occurrence gagne)
        const uniqueMap = new Map();
        listeVerified.forEach((item) => uniqueMap.set(item.terminalSN, item));
        const uniqueItems = [...uniqueMap.values()];

        // Contrôle métier : une pièce ne peut être à la fois fonctionnelle ET défectueuse (rebut)
        for (const item of uniqueItems) {
            if (item.statut !== REBUT_STATUT_ID) continue;
            const fonc = parseArray(item.pieces_recuperees);
            const def = parseArray(item.pieces_defectueuses);
            const duplicates = fonc.filter((pieceId) => def.includes(pieceId));
            if (duplicates.length) {
                console.error(
                    `Le terminal ${item.terminalSN} présente des pièces à la fois fonctionnelles et défectueuses.`
                );
                return res.status(400).json({
                    message: `Le terminal ${item.terminalSN} présente des pièces à la fois fonctionnelles et défectueuses.`,
                });
            }
        }

        const serials = uniqueItems.map((item) => item.terminalSN);

        // Les SN existent déjà dans parc_tpe : on ne récupère que leurs ids.
        // (Lecture hors transaction : les ids ne changent pas, ça garde la transaction courte.)
        const tpes = await prisma.parc_tpe.findMany({
            where: { serial_number: { in: serials } },
            select: { id: true, serial_number: true },
        });
        const idBySerial = new Map(tpes.map((t) => [t.serial_number, t.id]));

        // Sécurité : on refuse si un SN annoncé est introuvable au parc,
        // plutôt que de le sauter silencieusement.
        const missing = serials.filter((sn) => !idBySerial.has(sn));
        if (missing.length) {
            console.error(`Serial number(s) introuvable(s) dans le parc : ${missing.join(", ")}`);
            return res.status(404).json({
                message: `Serial number(s) introuvable(s) dans le parc : ${missing.join(", ")}`,
            });
        }

        const rebutItems = uniqueItems.filter((i) => i.statut === REBUT_STATUT_ID);
        const aReparerItems = uniqueItems.filter((i) => i.statut === A_REPARER_STATUT_ID);

        // ---- Transaction (tout en séquentiel, pas de Promise.all) ----
        const operation = await prisma.$transaction(async (tx) => {

            /***********      REBUT     ************/
            for (const item of rebutItems) {
                const tpeId = idBySerial.get(item.terminalSN); // garanti présent (voir check missing)

                const fonc = parseArray(item.pieces_recuperees);
                const def = parseArray(item.pieces_defectueuses);
                const pieces = [
                    ...fonc.map((pieceId) => ({ piece_id: pieceId, etat: "fonctionnel" })),
                    ...def.map((pieceId) => ({ piece_id: pieceId, etat: "defectueux" })),
                ];

                // create() (et non createMany) car on a besoin des ids générés
                const session = await tx.sn_rebut.create({
                    data: {
                        sn_id: tpeId,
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

                if (pieces.length) {
                    await tx.pieces_rebut.createMany({
                        data: pieces.map((p) => ({
                            piece_id: p.piece_id,
                            etat: p.etat,
                            sn_id: tpeId,
                            created_by: utilisateur.id_user,
                            created_at: dateAction,
                        })),
                    });

                    await tx.history_piece_rebut.createMany({
                        data: pieces.map((p) => ({
                            piece_id: p.piece_id,
                            etat: p.etat,
                            snap_id: snapshot.id,
                        })),
                    });
                }
            }

            /***********      A_REPARER     ************/
            for (const item of aReparerItems) {
                const tpeId = idBySerial.get(item.terminalSN); // garanti présent

                const def = parseArray(item.pieces_defectueuses);
                const pieces = def.map((pieceId) => ({ piece_id: pieceId, etat: "defectueux" }));

                // Une seule session de réparation ouverte par TPE : la précédente éventuelle est clôturée
                await cloturerSessionsReparation(tx, [tpeId], { userId: utilisateur.id_user, dateAction });

                const tpeAreparer = await tx.tpe_a_reparer.create({
                    data: {
                        tpe_id: tpeId,
                        etat: "defectueux",
                        created_at: dateAction,
                        created_by: utilisateur.id_user,
                    },
                });

                if (pieces.length) {
                    await tx.pieces_a_reparer.createMany({
                        data: pieces.map((p) => ({
                            sn_id: tpeAreparer.id,
                            piece_id: p.piece_id,
                            etat: p.etat,
                            created_by: utilisateur.id_user,
                            created_at: dateAction,
                        })),
                    });
                }
            }

            return {
                tpe_rebut: rebutItems.length,
                tpe_a_reparer: aReparerItems.length,
            };
        }, {
            timeout: 20000,
        });

        console.log(`Liaison pièces TPE effectuée avec succès par ${utilisateur.username}`);
        return res.status(200).json({
            message: "Liaison pièces TPE effectuée avec succès.",
            ...operation,
        });
    } catch (error) {
        console.error("Erreur lors de la liaison des pièces TPE :", error);
        return res
            .status(500)
            .json({ message: "Erreur interne lors de la liaison des pièces TPE." });
    }
};

// Fonction pour exporter tous les SN en décommissionnement vers un fichier Excel
const exportAllDecomToExcel = async (req, res) => {
    try {

        const { listId } = req.body

        const decoms = await prisma.form_decom.findMany({
            include: {
                forms: true,
                sn_decom: true,
                reception_decom: {
                    include: {
                        forms: true,
                    },
                },
                retour_decom: {
                    include: {
                        forms: true,
                    },
                },
            },
            where: {
                id: {
                    in: listId,
                },
                forms: {
                    is_deleted: false,
                },
            },
            orderBy: {
                id: 'desc',
            },
        })

        if (!decoms || decoms.length === 0) {
            console.error('Aucun décommissionnement trouvé !')
            return res.status(404).json({ message: "Aucun décommissionnement trouvé !" });
        }

        const workbook = new ExcelJS.Workbook();

        // Nom des modèles pour les lignes qui n'ont que l'id (nomModele absent)
        const modelesExport = await prisma.model_piece.findMany({ select: { id_model: true, nom_model: true } })
        const nomsModeles = new Map(modelesExport.map((m) => [m.id_model, m.nom_model]))

        const decomSheet = workbook.addWorksheet('Décommissionnements');
        const decomHeaders = [
            "Index",
            "Decom ID",
            "Point Marchand",
            "Caisse",
            "S/N",
            "Modele",
            "Banque",
            "TID GIM",
            "TID ECOBANK",
            "Chargeur",
            "Carte SIM",
            "Carton",
            "Etat",
            "RI",
            "Commercial",
            "Commentaire",
            "Statut decom",
            "Date décommissionnement",
            "Dernière Verification",
            "Date Cloture",
        ];
        const decomHeaderRow = decomSheet.addRow(decomHeaders);
        decomHeaderRow.eachCell((cell) => {
            cell.font = { bold: true };
            cell.border = {
                top: { style: "thin" },
                left: { style: "thin" },
                bottom: { style: "thin" },
                right: { style: "thin" },
            };
            cell.alignment = { vertical: "middle", horizontal: "center" };
        });

        decoms.forEach((decom) => {
            const listeDecom = typeof decom.liste_decom === "string"
                ? JSON.parse(decom.liste_decom)
                : decom.liste_decom;

            const index = decom.retour_decom.length - 1
            const retour = decom.retour_decom[index]
            const derniereVerif = retour && decom.statut != 'en_cours' ? retour.forms.last_modified_at : 'N/A'
            const dateCloture = retour && decom.statut == 'clos' ? retour.forms.last_modified_at : 'N/A'

            listeDecom.forEach((decomItem, index) => {
                const hasChargeur = decomItem.hasChargeur ? "Oui" : "Non";
                const hasCarteSim = decomItem.hasCarteSim ? "Oui" : "Non";
                const hasCarton = decomItem.hasCarton ? "Oui" : "Non";
                decomSheet.addRow([
                    index + 1,
                    decom.id,
                    decomItem.pointMarchand,
                    decomItem.caisse,
                    decomItem.terminalSN,
                    decomItem.nomModele || nomsModeles.get(Number(decomItem.modele)) || 'N/A',
                    decomItem.banque,
                    decomItem.idGim,
                    decomItem.idEcobank,
                    hasChargeur,
                    hasCarteSim,
                    hasCarton,
                    decomItem.etat,
                    decomItem.RI,
                    decomItem.nomCommercial,
                    decomItem.commentaire,
                    decom.statut,
                    decom.forms.last_modified_at,
                    derniereVerif,
                    dateCloture,
                ])
            })
        });

        const pieces = await prisma.items.findMany({
            where: {
                type: 'PIECE',
                is_deleted: false,
            }
        })

        const piecesHeaders = pieces.map((item) => {
            return item.nom_piece.toUpperCase()
        })

        const verificationSheet = workbook.addWorksheet('Vérifications');
        const verificationHeaders = [
            "Index",
            "Decom ID",
            "Statut Decom",
            "Statut Terminal",
            "Point Marchand",
            "S/N",
            "Commentaire de retour",
            "Date décommissionnement",
            "Dernière Verification",
            "Date Cloture",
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

        decoms.forEach((decom) => {
            decom.sn_decom?.forEach((item, index) => {

                const listePiecesRecup = typeof item.pieces_recuperees === "string"
                    ? JSON.parse(item.pieces_recuperees)
                    : item.pieces_recuperees || [];

                const listePiecesDef = typeof item.pieces_defectueuses === "string"
                    ? JSON.parse(item.pieces_defectueuses)
                    : item.pieces_defectueuses || [];

                const piecesStatus = pieces.map(piece => {

                    if (item.statut === "checking") {
                        return "";
                    }

                    if (listePiecesRecup.includes(piece.id_piece)) {
                        return "OK";
                    }

                    if (listePiecesDef.includes(piece.id_piece)) {
                        return "NOK";
                    }

                    return "";
                });

                const statut = item.statut == 'rebus' || item.statut == 'rebut' ? 'rebut' : item.statut

                const indexDecom = decom.retour_decom.length - 1
                const retour = decom.retour_decom[indexDecom]
                const derniereVerif = retour && decom.statut != 'en_cours' ? retour.forms.last_modified_at : 'N/A'
                const dateCloture = retour && decom.statut == 'clos' ? retour.forms.last_modified_at : 'N/A'

                verificationSheet.addRow([
                    index + 1,
                    decom.id,
                    decom.statut,
                    statut,
                    item.point_marchand,
                    item.serial_number,
                    item.commentaire_retour,
                    decom.forms.last_modified_at,
                    derniereVerif,
                    dateCloture,
                    ...piecesStatus,
                ]);
            });
        })

        const buffer = await workbook.xlsx.writeBuffer();
        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );

        res.setHeader(
            "Content-Disposition",
            `attachment; filename=sn_decom.xlsx`
        );
        res.send(buffer);

        console.log('Export des S/N en décommissionnement téléchargé avec succès !');

    } catch (error) {
        console.error('Erreur exportAllDecomToExcel:', error);
        return res.status(500).json({ message: 'Erreur serveur' });
    }
}

// Fonction pour obtenir les pièces défectueuses d'un TPE à réparer
const getPieceDefectueuseTpe = async (req, res) => {
    try {
        const {
            serial
        } = req.params

        const serial_number = await prisma.parc_tpe.findUnique({
            where: {
                serial_number: serial
            },
            include: {
                statut_tpe: true
            }
        })
        if (serial_number.statut_tpe.statut != 'a_reparer') {
            console.error(`Statut invalide pour le S/N ${serial_number.serial_number} avec le statut ${serial_number.statut_tpe.statut}`)
            return res.status(400).json({
                message: `Statut invalide pour le S/N ${serial_number.serial_number} avec le statut ${serial_number.statut_tpe.statut}`,
            });
        }
        if (serial_number) {
            statut = serial_number.statut_tpe.statut
        }

        const tpeAreparer = await prisma.tpe_a_reparer.findFirst({
            where: {
                tpe_id: serial_number.id,
                is_deleted: false,
                is_clos: false,
                etat: 'defectueux',
            },
            orderBy: {
                id: 'desc',
            },
        });
        const pieces_a_reparer = await prisma.pieces_a_reparer.findMany({
            where: {
                sn_id: tpeAreparer.id,
            },
            select: {
                items: true,
                piece_id: true,
            },
        })
        const listePiece = new Array(...pieces_a_reparer)
        const element = {
            statut,
            listePiece,
            marchand: tpeAreparer.nom_marchand,
        }

        res.status(200).json({
            message: `Récupération des pièces défectueuses du terminal ${serial}.`,
            data: element,
        });
    } catch (error) {
        console.error("Erreur lors de la récupération des pièces défectueuses : ", error)
        res.status(500).json({ message: "Erreur lors de la récupération des pièces défectueuses : " });
    }
}

// Fonction pour obternir les pièces défectueuses d'une liste de TPE à réparer
const getPieceDefectueuseListeTpe = async (req, res) => {
    try {
        const {
            listeSn,
        } = req.params
        // const {
        //     userId,
        // } = req.body

        const listeSerials = listeSn.split(',')
        console.log("LISTE SN: ", typeof (listeSn))
        if (!Array.isArray(listeSerials) || listeSerials.length === 0) {
            return res.status(400).json({ message: "Liste de terminaux vide ou invalide." });
        }

        // const utilisateur = await prisma.users.findUnique({
        //     where: { id_user: parseInt(userId, 10) },
        // });
        // if (!utilisateur) {
        //     console.error("Utilisateur introuvable !")
        //     return res.status(404).json({ message: "Utilisateur introuvable !" });
        // }

        const serials = []

        let statut = 'non enregistré'
        for (let sn of listeSerials) {
            const serial_number = await prisma.parc_tpe.findUnique({
                where: {
                    serial_number: sn
                },
                include: {
                    statut_tpe: true
                }
            })
            if (serial_number.statut_tpe.statut != 'a_reparer') {
                console.error(`Statut invalide pour le S/N ${serial_number.serial_number} avec le statut ${serial_number.statut_tpe.statut}`)
                return res.status(400).json({
                    message: `Statut invalide pour le S/N ${serial_number.serial_number} avec le statut ${serial_number.statut_tpe.statut}`,
                });
            }
            if (serial_number) {
                statut = serial_number.statut_tpe.statut
            }

            const tpeAreparer = await prisma.tpe_a_reparer.findFirst({
                where: {
                    tpe_id: serial_number.id,
                    is_deleted: false,
                    is_clos: false,
                    etat: 'defectueux',
                },
                orderBy: {
                    id: 'desc',
                },
            });
            const pieces_a_reparer = await prisma.pieces_a_reparer.findMany({
                where: {
                    sn_id: tpeAreparer.id,
                },
                select: {
                    items: true,
                    piece_id: true,
                },
            })
            const listePiece = new Array(...pieces_a_reparer)
            const element = {
                sn,
                statut,
                listePiece,
                marchand: tpeAreparer.nom_marchand,
            }
            serials.push(element)
        }

        console.log(`Récupération des pièces complète !`)
        return res.status(201).json({
            data: serials,
        });
    } catch (error) {
        console.error("Erreur lors de la récuparation des pièces :", error);
        return res.status(500).json({ message: "Erreur interne" });
    }
}

module.exports = {
    faireDecom,
    getAllDecoms,
    getOneDecom,
    getHistoriqueVerificationDecom,
    modifyDecom,
    cancelDecom,
    validationListeDecom,
    returnDecom,
    getSnDecom,
    verifyDecom,
    clotureDecom,
    regVerifyDecom,
    extractDecom,
    downloadTemplateDecom,
    exportOneDecomToExcel,
    getAllTpeRepare,
    // reparerTpe,
    extractSnReparation,
    getAllLivraisonReparation,
    getOneLivraisonReparation,
    receptionLivraisonReparation,
    cloturerLivraisonReparation,
    miseEnReparationTpe,
    extractMiseEnReparation,
    downloadTemplateLiaisonTpePieces,
    extractLiaisonTpePiecesData,
    liaisonTpePieces,
    exportAllDecomToExcel,
    getPieceDefectueuseTpe,
    getPieceDefectueuseListeTpe,
    receptionDecom,
    transmisDecomMaintenance,
    validationTransmissionDecom,
    confirmDiagnosticDecom,
    cancelDiagnosticDecom,
}