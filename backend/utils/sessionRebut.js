// utils/sessionRebut.js
// Sessions de rebut (sn_rebut). Une seule session ouverte par TPE (is_clos = false).
// Un TPE au rebut ne sort du rebut que par une mise en réparation : sa session est alors clôturée.

const STATUT_PARC_REBUT = 5

// Clôture la session de rebut d'un TPE (id parc_tpe) :
// - instantané final des pièces dans l'historique de la session (history_snapshot_piece_rebut),
// - pièces courantes supprimées (pieces_rebut) : elles ne sont plus disponibles pour un stock et le TPE
//   pourra revenir au rebut plus tard sans conflit,
// - session(s) ouverte(s) marquée(s) clôturée(s).
// Renvoie les pièces déjà récupérées sur le TPE (utilisées / mises en stock) : elles manquent physiquement.
const cloturerSessionRebut = async (tx, tpeId, { userId, dateAction = new Date() }) => {
    const sessions = await tx.sn_rebut.findMany({
        where: { sn_id: tpeId, is_deleted: false, is_clos: false },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    })
    const pieces = await tx.pieces_rebut.findMany({ where: { sn_id: tpeId } })

    // Session qui reçoit l'instantané final : la session ouverte, sinon la dernière session du TPE
    const session = sessions[0] || await tx.sn_rebut.findFirst({
        where: { sn_id: tpeId, is_deleted: false },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    })
    if (session && pieces.length) {
        const snapshot = await tx.history_snapshot_piece_rebut.create({
            data: { rebut_id: session.id, created_by: userId, created_at: dateAction },
        })
        await tx.history_piece_rebut.createMany({
            data: pieces.map((p) => ({ snap_id: snapshot.id, piece_id: p.piece_id, etat: p.etat })),
        })
    }
    if (pieces.length) {
        await tx.pieces_rebut.deleteMany({ where: { sn_id: tpeId } })
    }
    if (sessions.length) {
        await tx.sn_rebut.updateMany({
            where: { id: { in: sessions.map((s) => s.id) } },
            data: {
                is_clos: true,
                clos_le: dateAction,
                clos_par: userId,
                updated_by: userId,
                updated_at: dateAction,
                last_modified_at: dateAction,
            },
        })
    }

    return {
        sessions: sessions.length,
        piecesRecuperees: pieces.filter((p) => p.etat === 'utilise' || p.etat === 'en_stock').map((p) => p.piece_id),
    }
}

module.exports = { STATUT_PARC_REBUT, cloturerSessionRebut }
