// utils/decomCorrection.js
// TPE d'un décom rouvert pour correction (sn_decom.a_corriger = true).
// Tant que la correction n'est pas re-clôturée, ces TPE sont bloqués pour les autres processus
// (livraison param, lot de réparation, demande de rebut).
const prisma = require('../prisma/client');

const getSnEnCorrection = async (serials = null, client = prisma) => {
    const lignes = await client.sn_decom.findMany({
        where: {
            a_corriger: true,
            is_deleted: false,
            ...(serials ? { serial_number: { in: serials.map((sn) => String(sn)) } } : {}),
        },
        select: { serial_number: true },
    })
    return new Set(lignes.map((l) => String(l.serial_number).trim()))
}

module.exports = { getSnEnCorrection }
