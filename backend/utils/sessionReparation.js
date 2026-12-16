// utils/sessionReparation.js
// Sessions de réparation : une fiche tpe_a_reparer = une session (comme sn_rebut pour le rebut).
// - Une seule session ouverte par TPE (is_clos = false).
// - Ouverte à l'entrée en réparation (clôture de décom, mise en réparation, liaison TPE / pièces).
// - Clôturée quand le TPE sort du circuit de réparation : clôture de la livraison des TPE réparés,
//   ou changement manuel de statut vers un statut hors réparation.

// Statuts parc du circuit de réparation : a_reparer (11), decom_en_reparation (14), repare (10)
const STATUTS_PARC_REPARATION = [11, 14, 10]

// Clôture les sessions ouvertes des TPE donnés (ids parc_tpe)
const cloturerSessionsReparation = async (tx, tpeIds, { userId = null, dateAction = new Date() } = {}) => {
    const ids = [...new Set((tpeIds || []).filter(Boolean))]
    if (ids.length == 0) return 0
    const resultat = await tx.tpe_a_reparer.updateMany({
        where: { tpe_id: { in: ids }, is_deleted: false, is_clos: false },
        data: {
            is_clos: true,
            clos_le: dateAction,
            clos_par: userId,
            last_modified_at: dateAction,
        },
    })
    return resultat.count
}

// Changement de statut parc : les sessions sont clôturées si le nouveau statut sort du circuit de réparation
const cloturerSessionsSiHorsReparation = async (tx, tpeIds, statutId, options) => {
    if (STATUTS_PARC_REPARATION.includes(Number(statutId))) return 0
    return cloturerSessionsReparation(tx, tpeIds, options)
}

module.exports = { STATUTS_PARC_REPARATION, cloturerSessionsReparation, cloturerSessionsSiHorsReparation }
