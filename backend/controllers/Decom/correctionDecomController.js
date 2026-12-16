const TEST_ENV = require("../../utils/consts")
const { echapperHtml } = require("../../utils/securiteHtml");

const prisma = require('../../prisma/client');
const sendMail = require("../../utils/emailSender");
const { etatReparationDecom, getSnAReparerDecom } = require("./reparationTpeController");
const { cloturerSessionsReparation } = require("../../utils/sessionReparation");

const configEmail = process.env.NODEMAILER_USER

// baseUrl est l'addresse du site de livraison
const baseUrl = process.env.FRONTEND_BASE_URL || "https://livraisons.greenpayci.com";
// localUrl est l'addresse en local pour les tests
const localUrl = "http://localhost:5173"
// GENERAL_URL est utilisée dans les mails pour rediriger l'utilisateur vers la bonne page
let GENERAL_URL = baseUrl
if (TEST_ENV) {
    GENERAL_URL = localUrl
}

/*************************************************************************
 *  REOUVERTURE D'UN DECOM CLOTURE (plusieurs clôtures possibles)
 *
 *  - Réouverture : rôle 29 (cloture_decom) ou 39 (super admin), depuis 'clos' ou tout statut suivant.
 *    Motif obligatoire. On choisit les TPE à corriger : ils passent en sn_decom.a_corriger = true
 *    et le décom repasse en 'verification'.
 *  - TPE verrouillé (non corrigeable) : il a quitté le circuit du décom (statut parc différent de
 *    celui attendu, livraison clôturée, rebut clôturé, pièces mouvementées, autre décom…).
 *  - Etapes non clôturées contenant un TPE à corriger (livraison param, lot de réparation,
 *    livraison de TPE réparés, demande de rebut) : le TPE en est RETIRE. Une étape qui ne contient plus aucun TPE
 *    est annulée ; une livraison réceptionnée dont il ne reste aucun TPE reçu repasse en_cours.
 *  - Vérification : seuls les TPE à corriger sont modifiables (verifyDecom / regVerifyDecom).
 *  - Re-clôture (clotureDecom quand nb_clotures > 0) : seuls les TPE à corriger sont retraités
 *    (fiches à réparer / session rebut de ce décom annulées, puis nouveau statut parc + suivi).
 *    Le statut du décom est ensuite recalculé (recalculerStatutDecom).
 *************************************************************************/

const ROLE_VERIFICATION_DECOM = 25
const ROLE_SUPERVISION_DECOM = 26
const ROLE_CLOTURE_DECOM = 29
const ROLE_REPARATION = 35
const ROLE_RECEPTION_REPARATION = 36
const ROLE_SUPERVISION_REPARATION = 37
const ROLE_SUPER_ADMIN = 39
const ROLE_DEMANDE_REBUT = 30
const ROLE_VALIDATION_REBUT = 31
const ROLE_SUPERVISION_REBUT = 33
const ROLES_REOUVERTURE = [ROLE_CLOTURE_DECOM, ROLE_SUPER_ADMIN]

const STATUT_REBUT = 5
const STATUT_REPARE = 10
const STATUT_A_REPARER = 11
const STATUT_PARAM_MAINTENANCE = 13
const STATUT_EN_REPARATION = 14

// Statuts de décom à partir desquels la réouverture est possible
const STATUTS_APRES_CLOTURE = [
    'clos', 'transmis_decom_param', 'reception_decom_param', 'decom_en_reparation',
    'decom_repare', 'transmis_decom_repare', 'receptionne_decom_repare',
]

// Diagnostic (sn_decom.statut) -> statut parc posé à la clôture
const STATUT_PARC_DIAGNOSTIC = {
    parametrage: STATUT_PARAM_MAINTENANCE,
    rebus: STATUT_REBUT,
    rebut: STATUT_REBUT,
    a_reparer: STATUT_A_REPARER,
}

// Statuts parc possibles tant que le TPE est encore dans le circuit du décom
const STATUTS_PARC_DANS_LE_CIRCUIT = {
    parametrage: [STATUT_PARAM_MAINTENANCE],
    rebus: [STATUT_REBUT],
    rebut: [STATUT_REBUT],
    a_reparer: [STATUT_A_REPARER, STATUT_EN_REPARATION, STATUT_REPARE],
}

const STATUTS_LIVRAISON_PARAM_OUVERTE = ['en_cours', 'livre']
const STATUTS_LOT_OUVERT = ['en_reparation', 'valide']
const STATUTS_LIVRAISON_REPARATION_OUVERTE = ['en_cours', 'livre', 'retourne']
const STATUTS_DEMANDE_REBUT_OUVERTE = ['en_cours', 'valide', 'retourne']

/* --------------------------------- Helpers -------------------------------- */

// Erreur métier levée dans une transaction : renvoyée en 400 avec son message
class ErreurMetier extends Error { }

const hasAnyRole = async (userId, roleIds) => {
    const role = await prisma.user_roles.findFirst({
        where: { user_id: userId, role_id: { in: roleIds } },
    })
    return Boolean(role)
}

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

const parseListe = (valeur) => {
    if (!valeur) return []
    if (Array.isArray(valeur)) return valeur
    try {
        const liste = JSON.parse(valeur)
        return Array.isArray(liste) ? liste : []
    } catch (e) {
        return []
    }
}

const parseIds = (valeur) => {
    const liste = typeof valeur === "string" ? parseListe(valeur) : valeur
    return Array.isArray(liste) ? liste : []
}

const snDe = (item) => String(item?.sn ?? item?.serial_number ?? item?.terminalSN ?? '').trim()
// Les demandes de rebut stockent le S/N sous terminalSN
const snRebutDe = (item) => String(item?.terminalSN ?? item?.sn ?? item?.serial_number ?? '').trim()

// Accepte une liste de S/N (chaînes) ou d'objets { sn | serial_number }
const snDemande = (item) => (typeof item === 'string' || typeof item === 'number') ? String(item).trim() : snDe(item)

const contientTout = (set, serials) => serials.length > 0 && serials.every((sn) => set.has(sn))

const libelleEtape = (etape) => {
    if (etape.type == 'livraison_param') return `livraison param n°${etape.id} (${etape.statut})`
    if (etape.type == 'lot_reparation') return `lot de réparation n°${etape.id} (${etape.statut})`
    if (etape.type == 'demande_rebut') return `demande de rebut n°${etape.id} (${etape.statut})`
    return `livraison de TPE réparés n°${etape.id} (${etape.statut})`
}

const lienDecom = (id) => `${GENERAL_URL}/decom-details/${id}`

/* ------------------------- Analyse des TPE d'un décom ------------------------ */

// Pour chaque TPE du décom : verrouillé ou non (avec motifs) et étapes non clôturées qui le contiennent
const analyserTpesDecom = async (decomId, client = prisma) => {
    const lignes = await client.sn_decom.findMany({
        where: { decom_id: decomId, is_deleted: false },
        select: { id: true, serial_number: true, point_marchand: true, statut: true, a_corriger: true },
        orderBy: { id: 'asc' },
    })
    const serials = [...new Set(lignes.map((l) => String(l.serial_number).trim()))]
    if (serials.length == 0) return []

    const tpes = await client.parc_tpe.findMany({
        where: { serial_number: { in: serials } },
        select: { id: true, serial_number: true, statut_id: true, statut_tpe: { select: { statut: true } } },
    })
    const tpeParSn = new Map(tpes.map((t) => [String(t.serial_number).trim(), t]))
    const tpeIds = tpes.map((t) => t.id)

    // TPE repris dans un décom plus récent (non annulé)
    const autresDecoms = await client.sn_decom.findMany({
        where: {
            serial_number: { in: serials },
            is_deleted: false,
            decom_id: { gt: decomId },
            form_decom: { forms: { is_deleted: false } },
        },
        select: { serial_number: true, decom_id: true },
    })
    const autreDecomParSn = new Map()
    autresDecoms.forEach((l) => autreDecomParSn.set(String(l.serial_number).trim(), l.decom_id))

    // Etapes non clôturées
    const livraisonsParam = await client.livraison_param_decom.findMany({
        where: { statut: { in: STATUTS_LIVRAISON_PARAM_OUVERTE } },
        select: { id: true, statut: true, liste_sn: true },
    })
    const lots = await client.reparation_tpe.findMany({
        where: { statut: { in: STATUTS_LOT_OUVERT } },
        select: { id: true, statut: true, liste_sn: true },
    })
    const livraisonsReparation = await client.livraison_tpe_repare.findMany({
        where: { statut: { in: STATUTS_LIVRAISON_REPARATION_OUVERTE } },
        select: { id: true, statut: true, liste_sn: true, reparation_id: true },
    })
    const avecSn = (liste) => liste.map((e) => ({ ...e, sns: new Set(parseListe(e.liste_sn).map(snDe)) }))
    const livraisonsParamSn = avecSn(livraisonsParam)
    const lotsSn = avecSn(lots)
    const livraisonsReparationSn = avecSn(livraisonsReparation)

    // Fiches "à réparer" passées par la mise en réparation (hors lot)
    const fichesMise = tpeIds.length ? await client.tpe_a_reparer.findMany({
        where: { tpe_id: { in: tpeIds }, is_deleted: false, is_clos: false, mise_en_reparation_id: { not: null } },
        select: { tpe_id: true },
    }) : []
    const enMiseEnReparation = new Set(fichesMise.map((f) => f.tpe_id))

    // Sessions rebut : demande de rebut ou pièces déjà mouvementées
    const sessions = tpeIds.length ? await client.sn_rebut.findMany({
        where: { sn_id: { in: tpeIds }, is_deleted: false, is_clos: false },
        select: { id: true, sn_id: true, rebut_id: true, decom_id: true },
    }) : []
    const mouvements = sessions.length ? await client.mouvement_piece_rebut.findMany({
        where: { rebut_id: { in: sessions.map((s) => s.id) } },
        select: { rebut_id: true },
    }) : []
    const sessionsMouvementees = new Set(mouvements.map((m) => m.rebut_id))

    // Demandes de rebut non clôturées (et non annulées) : étapes dont le TPE sera retiré
    const demandesRebut = await client.demande_rebut.findMany({
        where: { statut: { in: STATUTS_DEMANDE_REBUT_OUVERTE }, forms: { is_deleted: false } },
        select: { id: true, statut: true, liste_rebut: true },
    })
    const demandesRebutSn = demandesRebut.map((d) => ({ ...d, sns: new Set(parseListe(d.liste_rebut).map(snRebutDe)) }))
    const dansDemandeRebut = new Set(sessions.filter((s) => s.rebut_id).map((s) => s.sn_id))
    const piecesMouvementees = new Set(sessions.filter((s) => sessionsMouvementees.has(s.id)).map((s) => s.sn_id))

    return lignes.map((l) => {
        const sn = String(l.serial_number).trim()
        const tpe = tpeParSn.get(sn)
        const motifs = []
        const etapes = []

        if (!tpe) {
            motifs.push("TPE absent du parc")
        } else {
            const attendus = STATUTS_PARC_DANS_LE_CIRCUIT[l.statut] || []
            if (!attendus.includes(tpe.statut_id)) {
                motifs.push(`statut parc actuel « ${tpe.statut_tpe?.statut ?? tpe.statut_id} » : le TPE a quitté le circuit du décom`)
            }
            if (enMiseEnReparation.has(tpe.id)) {
                motifs.push("TPE passé par la mise en réparation")
            }
            if (l.statut == 'rebus' || l.statut == 'rebut') {
                if (dansDemandeRebut.has(tpe.id)) motifs.push("TPE dans une demande de rebut clôturée")
                if (piecesMouvementees.has(tpe.id)) motifs.push("pièces du TPE déjà mouvementées (rebut)")
            }
        }
        if (autreDecomParSn.has(sn)) {
            motifs.push(`TPE repris dans le décom n°${autreDecomParSn.get(sn)}`)
        }

        livraisonsParamSn.filter((e) => e.sns.has(sn))
            .forEach((e) => etapes.push({ type: 'livraison_param', id: e.id, statut: e.statut }))
        lotsSn.filter((e) => e.sns.has(sn))
            .forEach((e) => etapes.push({ type: 'lot_reparation', id: e.id, statut: e.statut }))
        livraisonsReparationSn.filter((e) => e.sns.has(sn))
            .forEach((e) => {
                etapes.push({ type: 'livraison_reparation', id: e.id, statut: e.statut })
                if (e.reparation_id) etapes.push({ type: 'lot_reparation', id: e.reparation_id, statut: 'livre' })
            })
        demandesRebutSn.filter((e) => e.sns.has(sn))
            .forEach((e) => etapes.push({ type: 'demande_rebut', id: e.id, statut: e.statut }))

        return {
            id: l.id,
            serial_number: sn,
            point_marchand: l.point_marchand,
            statut: l.statut,
            a_corriger: l.a_corriger,
            statut_parc_id: tpe?.statut_id ?? null,
            statut_parc: tpe?.statut_tpe?.statut ?? null,
            verrouille: motifs.length > 0,
            motifs,
            etapes,
        }
    })
}

/* --------------------- Retrait des TPE des étapes ouvertes -------------------- */

// Retire les S/N d'une liste JSON ; renvoie null si rien n'a changé
const retirer = (listeJson, serials) => {
    const liste = parseListe(listeJson)
    const reste = liste.filter((item) => !serials.has(snDe(item)))
    return reste.length == liste.length ? null : reste
}

// Retire les TPE à corriger de toutes les étapes non clôturées (livraisons param, lots, livraisons de réparés)
const detacherTpes = async (tx, serials, utilisateur, dateAction) => {
    const resultat = { livraisonsParam: [], lots: [], livraisonsReparation: [], demandesRebut: [] }
    if (serials.size == 0) return resultat

    // 1. Livraisons param ouvertes (le statut parc reste 13 tant que la livraison n'est pas clôturée)
    const livraisonsParam = await tx.livraison_param_decom.findMany({
        where: { statut: { in: STATUTS_LIVRAISON_PARAM_OUVERTE } },
        include: { reception_param_decom: { orderBy: { id: 'asc' } } },
    })
    for (const livraison of livraisonsParam) {
        const reste = retirer(livraison.liste_sn, serials)
        if (!reste) continue
        const receptionsReste = new Map()
        for (const reception of livraison.reception_param_decom) {
            const resteReception = retirer(reception.liste_sn, serials)
            receptionsReste.set(reception.id, resteReception ?? parseListe(reception.liste_sn))
            if (resteReception) {
                await tx.reception_param_decom.update({
                    where: { id: reception.id },
                    data: { liste_sn: JSON.stringify(resteReception), quantite: resteReception.length },
                })
            }
        }
        let statut = livraison.statut
        if (reste.length == 0) {
            statut = 'annule'
        } else if (livraison.statut == 'livre') {
            // Plus aucun TPE reçu : la livraison doit être réceptionnée de nouveau
            const derniere = livraison.reception_param_decom.filter((r) => r.type == 'reception').at(-1)
            if (derniere && receptionsReste.get(derniere.id).length == 0) statut = 'en_cours'
        }
        await tx.livraison_param_decom.update({
            where: { id: livraison.id },
            data: { liste_sn: JSON.stringify(reste), quantite: reste.length, statut },
        })
        resultat.livraisonsParam.push({ id: livraison.id, ancien_statut: livraison.statut, statut, restants: reste.length })
    }

    // 2. Livraisons de TPE réparés ouvertes
    const livraisonsReparation = await tx.livraison_tpe_repare.findMany({
        where: { statut: { in: STATUTS_LIVRAISON_REPARATION_OUVERTE } },
        include: { reception_tpe_repare: { orderBy: { id: 'asc' } } },
    })
    const lotsDesLivraisons = new Set()
    for (const livraison of livraisonsReparation) {
        const reste = retirer(livraison.liste_sn, serials)
        if (!reste) continue
        if (livraison.reparation_id) lotsDesLivraisons.add(livraison.reparation_id)
        const receptionsReste = new Map()
        for (const reception of livraison.reception_tpe_repare) {
            const resteReception = retirer(reception.liste_sn, serials)
            receptionsReste.set(reception.id, resteReception ?? parseListe(reception.liste_sn))
            if (resteReception) {
                await tx.reception_tpe_repare.update({
                    where: { id: reception.id },
                    data: { liste_sn: JSON.stringify(resteReception), quantite: resteReception.length },
                })
            }
        }
        let statut = livraison.statut
        if (reste.length == 0) {
            statut = 'annule'
        } else if (livraison.statut == 'livre') {
            const derniere = livraison.reception_tpe_repare.filter((r) => r.type == 'reception').at(-1)
            if (derniere && receptionsReste.get(derniere.id).length == 0) statut = 'en_cours'
        }
        await tx.livraison_tpe_repare.update({
            where: { id: livraison.id },
            data: { liste_sn: JSON.stringify(reste), quantite: reste.length, statut },
        })
        resultat.livraisonsReparation.push({ id: livraison.id, ancien_statut: livraison.statut, statut, restants: reste.length })
    }

    // 3. Lots de réparation ouverts (et lots des livraisons modifiées ci-dessus)
    const lots = await tx.reparation_tpe.findMany({
        where: {
            OR: [
                { statut: { in: STATUTS_LOT_OUVERT } },
                ...(lotsDesLivraisons.size ? [{ id: { in: [...lotsDesLivraisons] } }] : []),
            ],
        },
        include: { validation_reparation_tpe: { orderBy: { id: 'asc' } } },
    })
    const tpes = await tx.parc_tpe.findMany({
        where: { serial_number: { in: [...serials] } },
        select: { id: true },
    })
    const tpeIds = tpes.map((t) => t.id)
    for (const lot of lots) {
        if (lot.statut == 'annule') continue
        const reste = retirer(lot.liste_sn, serials)
        if (!reste) continue
        let validesRestants = null
        for (const validation of lot.validation_reparation_tpe) {
            const resteValidation = retirer(validation.liste_sn, serials)
            const liste = resteValidation ?? parseListe(validation.liste_sn)
            validesRestants = liste.length // la dernière validation fait foi
            if (resteValidation) {
                await tx.validation_reparation_tpe.update({
                    where: { id: validation.id },
                    data: { liste_sn: JSON.stringify(resteValidation), quantite: resteValidation.length },
                })
            }
        }
        let statut = lot.statut
        if (reste.length == 0) {
            statut = 'annule'
        } else if ((lot.statut == 'valide' || lot.statut == 'livre') && validesRestants === 0) {
            // Plus aucun TPE validé à livrer (les refusés ont déjà été détachés du lot)
            statut = 'annule'
        }
        await tx.reparation_tpe.update({
            where: { id: lot.id },
            data: { liste_sn: JSON.stringify(reste), quantite: reste.length, statut },
        })
        if (tpeIds.length) {
            await tx.tpe_a_reparer.updateMany({
                where: { reparation_id: lot.id, tpe_id: { in: tpeIds } },
                data: {
                    reparation_id: null,
                    updated_by: utilisateur.id_user,
                    updated_at: dateAction,
                    last_modified_at: dateAction,
                },
            })
        }
        resultat.lots.push({ id: lot.id, ancien_statut: lot.statut, statut, restants: reste.length })
    }

    // 4. Demandes de rebut non clôturées (le parc ne change qu'à la clôture de la demande)
    //    Demande vide -> annulée comme les autres formulaires (forms.is_deleted)
    const demandesRebut = await tx.demande_rebut.findMany({
        where: { statut: { in: STATUTS_DEMANDE_REBUT_OUVERTE }, forms: { is_deleted: false } },
        include: { validation_rebut: { orderBy: { id: 'asc' } } },
    })
    const retirerRebut = (listeJson) => {
        const liste = parseListe(listeJson)
        const reste = liste.filter((item) => !serials.has(snRebutDe(item)))
        return reste.length == liste.length ? null : reste
    }
    for (const demande of demandesRebut) {
        const reste = retirerRebut(demande.liste_rebut)
        if (!reste) continue
        for (const validation of demande.validation_rebut) {
            const resteValidation = retirerRebut(validation.liste_rebut)
            if (resteValidation) {
                await tx.validation_rebut.update({
                    where: { id: validation.id },
                    data: { liste_rebut: JSON.stringify(resteValidation), quantite: resteValidation.length },
                })
            }
        }
        await tx.demande_rebut.update({
            where: { id: demande.id },
            data: { liste_rebut: JSON.stringify(reste), quantite: reste.length },
        })
        const annulee = reste.length == 0
        if (annulee) {
            await tx.forms.update({
                where: { id: demande.form_id },
                data: {
                    is_deleted: true,
                    updated_by: utilisateur.id_user,
                    updated_at: dateAction,
                    last_modified_at: dateAction,
                },
            })
        }
        resultat.demandesRebut.push({ id: demande.id, statut: annulee ? 'annule' : demande.statut, restants: reste.length })
    }

    return resultat
}

/* ----------------------- Recalcul du statut d'un décom ----------------------- */

// Statut d'un décom clôturé, déduit de l'avancement de ses TPE param puis de ses TPE à réparer
const recalculerStatutDecom = async (tx, decomId) => {
    let statut = 'clos'

    const lignesParam = await tx.sn_decom.findMany({
        where: { decom_id: decomId, is_deleted: false, statut: 'parametrage' },
        select: { serial_number: true },
    })
    const snParam = [...new Set(lignesParam.map((l) => String(l.serial_number).trim()))]
    if (snParam.length) {
        const livraisons = await tx.livraison_param_decom.findMany({
            where: { decom_id: decomId, statut: { not: 'annule' } },
            include: { reception_param_decom: true },
        })
        const livres = new Set()
        const recus = new Set()
        livraisons.forEach((l) => {
            parseListe(l.liste_sn).forEach((item) => livres.add(snDe(item)))
            l.reception_param_decom
                .filter((r) => r.type == 'reception')
                .forEach((r) => parseListe(r.liste_sn).forEach((item) => recus.add(snDe(item))))
        })
        if (contientTout(livres, snParam)) {
            statut = 'transmis_decom_param'
            if (contientTout(recus, snParam)) statut = 'reception_decom_param'
        }
    }

    // La réparation suit la livraison des TPE param (ou démarre de 'clos' s'il n'y en a pas)
    if (snParam.length == 0 || statut == 'reception_decom_param') {
        const snAReparer = await getSnAReparerDecom(decomId, tx)
        if (snAReparer.length) {
            const etat = await etatReparationDecom(decomId, tx)
            if (contientTout(new Set([...etat.enCours, ...etat.valides]), snAReparer)) {
                statut = 'decom_en_reparation'
                if (contientTout(etat.valides, snAReparer)) {
                    statut = 'decom_repare'
                    if (contientTout(etat.livres, snAReparer)) {
                        statut = 'transmis_decom_repare'
                        if (contientTout(etat.recus, snAReparer)) statut = 'receptionne_decom_repare'
                    }
                }
            }
        }
    }

    await tx.form_decom.update({
        where: { id: decomId },
        data: { statut },
    })
    return statut
}

/* ------------------------------ Clôture : suivi ------------------------------ */

const listePieces = (valeur) => {
    const liste = typeof valeur === "string" ? parseIds(valeur) : valeur
    return Array.isArray(liste) ? liste : []
}

// Une pièce ne peut pas être à la fois fonctionnelle et défectueuse (lignes rebut)
const verifierPiecesRebut = (items) => {
    for (const item of items) {
        if (STATUT_PARC_DIAGNOSTIC[item.statut] !== STATUT_REBUT) continue
        const fonc = listePieces(item.pieces_recuperees)
        const def = listePieces(item.pieces_defectueuses)
        if (fonc.some((pieceId) => def.includes(pieceId))) {
            return `Le terminal ${item.serial_number} présente des pièces à la fois fonctionnelles et défectueuses.`
        }
    }
    return null
}

// Crée le suivi rebut (session + pièces) et le suivi "à réparer" (fiche + pièces) des TPE clôturés
const creerSuiviRebutEtReparation = async (tx, { rebutItems, aReparerItems, idBySerial, decomId, utilisateur, dateAction }) => {
    for (const item of rebutItems) {
        const tpeId = idBySerial.get(item.serial_number);
        if (!tpeId) continue;

        const fonc = listePieces(item.pieces_recuperees);
        const def = listePieces(item.pieces_defectueuses);
        const pieces = [
            ...fonc.map((pieceId) => ({ piece_id: pieceId, etat: "fonctionnel" })),
            ...def.map((pieceId) => ({ piece_id: pieceId, etat: "defectueux" })),
        ];

        // create() (pas createMany) car on a besoin des ids générés
        const session = await tx.sn_rebut.create({
            data: {
                sn_id: tpeId,
                decom_id: decomId,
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

    for (const item of aReparerItems) {
        const tpeId = idBySerial.get(item.serial_number);
        if (!tpeId) continue;

        const def = listePieces(item.pieces_defectueuses);

        // Une seule session de réparation ouverte par TPE : la précédente éventuelle est clôturée
        await cloturerSessionsReparation(tx, [tpeId], { userId: utilisateur.id_user, dateAction });

        const tpeAreparer = await tx.tpe_a_reparer.create({
            data: {
                tpe_id: tpeId,
                nom_marchand: item.point_marchand,
                decom_id: decomId,
                etat: "defectueux",
                created_at: dateAction,
                created_by: utilisateur.id_user,
            },
        });

        if (def.length) {
            await tx.pieces_a_reparer.createMany({
                data: def.map((pieceId) => ({
                    sn_id: tpeAreparer.id,
                    piece_id: pieceId,
                    etat: "defectueux",
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                })),
            });
        }
    }
}

// Liste des TPE du décom au moment d'une clôture (historique des clôtures)
const instantaneTpesDecom = async (tx, decomId) => {
    const lignes = await tx.sn_decom.findMany({
        where: { decom_id: decomId, is_deleted: false },
        select: { serial_number: true, statut: true, pieces_recuperees: true, pieces_defectueuses: true, commentaire_retour: true },
        orderBy: { id: 'asc' },
    })
    return lignes.map((l) => ({
        sn: String(l.serial_number).trim(),
        statut: l.statut,
        pieces_recuperees: l.pieces_recuperees,
        pieces_defectueuses: l.pieces_defectueuses,
        retour: l.commentaire_retour,
    }))
}

// Re-clôture : retraite uniquement les TPE rouverts (sn_decom.a_corriger)
const reclotureTpesCorriges = async (tx, { decom, decomForm, utilisateur, dateAction }) => {
    const lignes = await tx.sn_decom.findMany({
        where: { decom_id: decom.id, is_deleted: false, a_corriger: true },
    })
    // Dédoublonnage par S/N (dernière ligne gagne)
    const parSn = new Map()
    lignes.forEach((l) => parSn.set(String(l.serial_number).trim(), { ...l, serial_number: String(l.serial_number).trim() }))
    const items = [...parSn.values()]
    if (items.length == 0) return { corriges: 0, parametrage: 0, rebut: 0, a_reparer: 0 }

    const inconnu = items.find((item) => STATUT_PARC_DIAGNOSTIC[item.statut] === undefined)
    if (inconnu) {
        throw new ErreurMetier(`Statut non conforme pour le terminal ${inconnu.serial_number} : ${inconnu.statut}`)
    }
    const erreurPieces = verifierPiecesRebut(items)
    if (erreurPieces) throw new ErreurMetier(erreurPieces)

    const serials = items.map((item) => item.serial_number)
    const tpes = await tx.parc_tpe.findMany({
        where: { serial_number: { in: serials } },
        select: { id: true, serial_number: true },
    })
    const idBySerial = new Map(tpes.map((t) => [String(t.serial_number).trim(), t.id]))
    const absents = serials.filter((sn) => !idBySerial.has(sn))
    if (absents.length) {
        throw new ErreurMetier(`TPE absents du parc : ${absents.join(', ')}`)
    }
    const tpeIds = [...idBySerial.values()]

    // 1. Annulation du suivi posé par la clôture précédente
    await tx.tpe_a_reparer.updateMany({
        where: { tpe_id: { in: tpeIds }, decom_id: decom.id, is_deleted: false },
        data: {
            is_deleted: true,
            reparation_id: null,
            updated_by: utilisateur.id_user,
            updated_at: dateAction,
            last_modified_at: dateAction,
        },
    })
    // Sessions rebut de ce décom (decom_id renseigné depuis la réouverture, vide pour les anciennes clôtures)
    const sessions = await tx.sn_rebut.findMany({
        where: {
            sn_id: { in: tpeIds },
            is_deleted: false,
            is_clos: false,
            rebut_id: null,
            OR: [{ decom_id: decom.id }, { decom_id: null }],
        },
        select: { id: true, sn_id: true },
    })
    if (sessions.length) {
        await tx.sn_rebut.updateMany({
            where: { id: { in: sessions.map((s) => s.id) } },
            data: {
                is_deleted: true,
                updated_by: utilisateur.id_user,
                updated_at: dateAction,
                last_modified_at: dateAction,
            },
        })
        await tx.pieces_rebut.deleteMany({
            where: { sn_id: { in: [...new Set(sessions.map((s) => s.sn_id))] } },
        })
    }

    // 2. Nouveau statut parc + historique
    const parStatut = new Map()
    items.forEach((item) => {
        const statutId = STATUT_PARC_DIAGNOSTIC[item.statut]
        if (!parStatut.has(statutId)) parStatut.set(statutId, [])
        parStatut.get(statutId).push(idBySerial.get(item.serial_number))
    })
    for (const [statutId, ids] of parStatut) {
        await tx.parc_tpe.updateMany({
            where: { id: { in: ids } },
            data: {
                statut_id: statutId,
                updated_by: utilisateur.id_user,
                updated_at: dateAction,
                last_modified_at: dateAction,
            },
        })
    }
    await tx.history_tpe.createMany({
        data: items.map((item) => ({
            id_tpe: idBySerial.get(item.serial_number),
            created_by: utilisateur.id_user,
            created_at: dateAction,
            statut_id: STATUT_PARC_DIAGNOSTIC[item.statut],
            form_id: decomForm.id,
        })),
    })

    // 3. Nouveau suivi rebut / à réparer
    const rebutItems = items.filter((item) => STATUT_PARC_DIAGNOSTIC[item.statut] === STATUT_REBUT)
    const aReparerItems = items.filter((item) => STATUT_PARC_DIAGNOSTIC[item.statut] === STATUT_A_REPARER)
    await creerSuiviRebutEtReparation(tx, {
        rebutItems, aReparerItems, idBySerial, decomId: decom.id, utilisateur, dateAction,
    })

    // 4. Fin de la correction
    await tx.sn_decom.updateMany({
        where: { decom_id: decom.id, a_corriger: true },
        data: { a_corriger: false },
    })

    return {
        corriges: items.length,
        parametrage: items.filter((item) => item.statut == 'parametrage').length,
        rebut: rebutItems.length,
        a_reparer: aReparerItems.length,
    }
}

/* --------------------------------- Routes --------------------------------- */

// GET /getCorrectionDecom/:id : TPE corrigeables / verrouillés et étapes concernées
const getCorrectionDecom = async (req, res) => {
    try {
        const { id } = req.params
        const decom = await prisma.form_decom.findUnique({
            where: { id: parseInt(id) },
            select: { id: true, statut: true, nb_clotures: true, forms: { select: { is_deleted: true } } },
        })
        if (!decom || decom.forms?.is_deleted) {
            return res.status(404).json({ message: "Décommissionnement introuvable !" });
        }
        const tpes = await analyserTpesDecom(decom.id)
        res.status(200).json({
            decom_id: decom.id,
            statut: decom.statut,
            nb_clotures: decom.nb_clotures,
            peut_rouvrir: STATUTS_APRES_CLOTURE.includes(decom.statut),
            tpes,
        })
    } catch (error) {
        console.error("Erreur lors de l'analyse des TPE du décom :", error)
        res.status(500).json({ message: "Erreur interne" });
    }
}

// PUT /reouvrirDecom/:id  { userId, commentaire, listeSn }
const reouvrirDecom = async (req, res) => {
    try {
        const { id } = req.params
        const { userId, commentaire, listeSn } = req.body

        const motif = typeof commentaire === 'string' ? commentaire.trim() : ''
        if (!motif) {
            return res.status(400).json({ message: "Le motif de la réouverture est obligatoire." });
        }

        const decom = await prisma.form_decom.findUnique({
            where: { id: parseInt(id) },
            include: { forms: true },
        })
        if (!decom) {
            return res.status(404).json({ message: "Décommissionnement introuvable !" });
        }
        if (decom.forms?.is_deleted) {
            return res.status(400).json({ message: "Décommissionnement annulé !" });
        }
        if (!STATUTS_APRES_CLOTURE.includes(decom.statut)) {
            return res.status(400).json({ message: "Seul un décommissionnement clôturé peut être rouvert." });
        }

        const utilisateur = await prisma.users.findUnique({
            where: { id_user: parseInt(userId) },
        })
        if (!utilisateur) {
            return res.status(404).json({ message: "Utilisateur non enregistré !" });
        }
        if (!(await hasAnyRole(utilisateur.id_user, ROLES_REOUVERTURE))) {
            console.error(`Utilisateur ${utilisateur.username} non autorisé à rouvrir le décommissionnement !`)
            return res.status(403).json({ message: "Vous n'êtes pas autorisé à rouvrir ce décommissionnement !" });
        }

        const demandes = [...new Set(parseIds(listeSn).map(snDemande).filter(Boolean))]
        if (demandes.length == 0) {
            return res.status(400).json({ message: "Sélectionnez au moins un TPE à corriger." });
        }

        const analyse = await analyserTpesDecom(decom.id)
        const snDuDecom = new Set(analyse.map((a) => a.serial_number))
        const inconnus = demandes.filter((sn) => !snDuDecom.has(sn))
        if (inconnus.length) {
            return res.status(400).json({ message: `TPE n'appartenant pas à ce décommissionnement : ${inconnus.join(', ')}` });
        }
        const selection = analyse.filter((a) => demandes.includes(a.serial_number))
        const verrouilles = selection.filter((a) => a.verrouille)
        if (verrouilles.length) {
            const detail = verrouilles.map((a) => `${a.serial_number} (${a.motifs.join(' ; ')})`).join(', ')
            return res.status(400).json({ message: `TPE non corrigeables : ${detail}` });
        }

        const dateAction = new Date()

        const operation = await prisma.$transaction(async (tx) => {
            // Le statut a pu changer depuis la lecture (double réouverture, autre action)
            const courant = await tx.form_decom.findUnique({ where: { id: decom.id }, select: { statut: true } })
            if (!STATUTS_APRES_CLOTURE.includes(courant?.statut)) {
                throw new ErreurMetier("Le statut du décommissionnement a changé : rechargez la page.")
            }

            const reouvertureForm = await tx.forms.create({
                data: {
                    type: 'retour_decom',
                    created_by: utilisateur.id_user,
                    created_at: dateAction,
                    last_modified_at: dateAction,
                    nom_user: utilisateur.fullname,
                    commentaire: motif,
                },
            })
            const reouverture = await tx.retour_decom.create({
                data: {
                    form_id: reouvertureForm.id,
                    decom_id: decom.id,
                    type: 'reouverture',
                    liste_sn: JSON.stringify(selection.map((a) => ({
                        sn: a.serial_number,
                        statut: a.statut,
                        statut_parc: a.statut_parc,
                        etapes: a.etapes,
                    }))),
                },
            })

            const detachement = await detacherTpes(tx, new Set(demandes), utilisateur, dateAction)

            await tx.sn_decom.updateMany({
                where: { id: { in: selection.map((a) => a.id) } },
                data: { a_corriger: true, updated_at: dateAction, last_modified_at: dateAction },
            })
            await tx.form_decom.update({
                where: { id: decom.id },
                data: { statut: 'verification' },
            })

            return { reouvertureForm, reouverture, detachement }
        }, {
            maxWait: 10000,
            timeout: 30000,
        })

        // Mail : vérification (correction à faire), supervision, clôture ; réparation / réception si des étapes ont changé
        const { detachement } = operation
        const lignesEtapes = [
            ...detachement.livraisonsParam.map((e) => `Livraison param n°${e.id} : ${e.statut == 'annule' ? 'annulée' : `TPE retirés (${e.restants} restants, statut ${e.statut})`}`),
            ...detachement.lots.map((e) => `Lot de réparation n°${e.id} : ${e.statut == 'annule' ? 'annulé' : `TPE retirés (${e.restants} restants, statut ${e.statut})`}`),
            ...detachement.livraisonsReparation.map((e) => `Livraison de TPE réparés n°${e.id} : ${e.statut == 'annule' ? 'annulée' : `TPE retirés (${e.restants} restants, statut ${e.statut})`}`),
            ...detachement.demandesRebut.map((e) => `Demande de rebut n°${e.id} : ${e.statut == 'annule' ? 'annulée' : `TPE retirés (${e.restants} restants, statut ${e.statut})`}`),
        ]
        const roles = [ROLE_VERIFICATION_DECOM, ROLE_SUPERVISION_DECOM, ROLE_CLOTURE_DECOM]
        if (detachement.livraisonsParam.length || detachement.lots.length || detachement.livraisonsReparation.length) {
            roles.push(ROLE_REPARATION, ROLE_RECEPTION_REPARATION, ROLE_SUPERVISION_REPARATION)
        }
        if (detachement.demandesRebut.length) {
            roles.push(ROLE_DEMANDE_REBUT, ROLE_VALIDATION_REBUT, ROLE_SUPERVISION_REBUT)
        }
        const html = `
            <p>Bonjour,</p>
            <p>Le décommissionnement ${decom.id} a été rouvert par ${echapperHtml(utilisateur.fullname)} pour corriger la vérification de ${selection.length} TPE.
            Il est de nouveau en vérification technique ; il devra être confirmé puis clôturé à nouveau.</p>
            <ul>
            ${selection.map((a) => `<li>${echapperHtml(a.serial_number)} (diagnostic actuel : ${echapperHtml(a.statut)})</li>`).join('')}
            </ul>
            ${lignesEtapes.length ? `<p><strong>Etapes modifiées :</strong></p><ul>${lignesEtapes.map((l) => `<li>${echapperHtml(l)}</li>`).join('')}</ul>` : ''}
            <br>
            <p>Motif : ${echapperHtml(motif)}<p>
            <br>
            <p>Retrouvez le décommissionnement à ce lien :
            <span>
            <a href="${lienDecom(decom.id)}" target="_blank" style="background-color: #73dced; color: white; padding: 7px 12px; text-decoration: none; border-radius: 5px;">
                Cliquez ici !
            </a>
            </span>
            </p>
            <br><br>
            <p>Green - Pay vous remercie.</p>
        `
        await notifierRoles(roles, `SYSLIS - REOUVERTURE DE DECOMMISSIONNEMENT`, html)

        console.log(`Décommissionnement ${decom.id} rouvert par ${utilisateur.username} (${selection.length} TPE à corriger)`)
        res.status(201).json({
            message: "Décommissionnement rouvert : il est de nouveau en vérification.",
            data: operation,
        });
    } catch (error) {
        if (error instanceof ErreurMetier) {
            return res.status(400).json({ message: error.message });
        }
        console.error("Erreur lors de la réouverture du décommissionnement :", error);
        res.status(500).json({ message: "Erreur interne" });
    }
}

module.exports = {
    getCorrectionDecom,
    reouvrirDecom,
    // utilisés par decomController (clôture / vérification)
    ErreurMetier,
    STATUTS_APRES_CLOTURE,
    analyserTpesDecom,
    detacherTpes,
    recalculerStatutDecom,
    creerSuiviRebutEtReparation,
    instantaneTpesDecom,
    reclotureTpesCorriges,
    verifierPiecesRebut,
    libelleEtape,
}
