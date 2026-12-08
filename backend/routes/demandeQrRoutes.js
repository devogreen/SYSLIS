const express = require("express")
const router = express.Router();
// Rôle requis pour chaque action (voir middlewares/droitsActions.js)
const { R, RECEPTEURS_LIVRAISON, role } = require("../middlewares/droitsActions");
// Fiches, fichiers et exports : réservés aux rôles du module (voir middlewares/droitsModules.js)
const { accesModule, accesDemande, accesFichier, accesFichiersFormulaire } = require("../middlewares/droitsModules");
const upload = require("../middlewares/uploads");
const uploadAll = require("../middlewares/uploadAll")
const uploadExcel = require("../middlewares/uploadExcel");

const {
    getAllTypePaiement, faireDemandeQr, getAllDemandesQr, getOneDemandeQr, uploadDemandeQr,
    downloadQrCodes, impressionDemandeQr, livraisonDemandeQr, receptionDemandeQr, getAllFormatsQr,
    regularisationDemandeQrV2, getAllFormFiles, modifyDemandeQr, cancelDemandeQr, regularisationLivraisonDemandeQr,
    regularisationReceptionDemandeQr, extractMarchandsQr, getAllMarchandsQr, getCumulQrCodes, downloadTemplateQr,
    exportTotalDemandesQrToExcel, exportOneDemandeQrToExcel, getAllDataDemandeQr, getDataImpressionQr,
    suspendreDemandeQr, annulationSuspensionQr,
} = require("../controllers/Demande/demandeQrController")

router.get('/getAllTypePaiement', getAllTypePaiement);
router.post('/faireDemandeQr', role(R.DEMANDE_QR), uploadAll.fields([
    { name: 'files' },
]), faireDemandeQr);
router.get('/getAllDemandesQr', getAllDemandesQr);
router.get('/getOneDemandeQr/:id', accesModule('qr'), getOneDemandeQr);
router.put('/uploadDemandeQr/:id', role(R.GENERATEUR_QR), uploadAll.fields([
    { name: 'qrCodes' },
]), uploadDemandeQr);
router.get("/downloadQrCodes/:idDemande/:idGeneration", accesModule('qr'), downloadQrCodes);
router.put('/impressionDemandeQr/:idDemande/:idGeneration', role(R.IMPRESSION_QR), impressionDemandeQr);
router.put('/livraisonDemandeQr/:idDemande', role(R.LIVRAISON_QR), uploadAll.fields([
    { name: 'signature' },
]), livraisonDemandeQr);
router.put('/receptionDemandeQr/:idDemande/:idLivraison', role(R.RECEPTION_QR), uploadAll.fields([
    { name: 'signature' },
]), receptionDemandeQr);
router.get('/getAllFormatsQr', getAllFormatsQr);
router.post('/regularisationDemandeQr', role(R.ADMIN_QR), uploadAll.fields([
    { name: 'signature' },
    { name: 'files' },
]), regularisationDemandeQrV2)
router.get('/getAllFormFiles/:id', accesModule('qr'), getAllFormFiles);
router.put('/modifyDemandeQr/:id', role(R.DEMANDE_QR), uploadAll.fields([
    { name: 'files' },
]), modifyDemandeQr);
router.put('/cancelDemandeQr/:id', role(R.DEMANDE_QR), cancelDemandeQr);
router.put('/regularisationLivraisonDemandeQr/:idDemande', role(R.LIVRAISON_QR, R.ADMIN_QR), uploadAll.fields([
    { name: 'signature' },
]), regularisationLivraisonDemandeQr);
router.put('/regularisationReceptionDemandeQr/:idDemande/:idLivraison', role(R.RECEPTION_QR, R.ADMIN_QR), uploadAll.fields([
    { name: 'signature' },
]), regularisationReceptionDemandeQr);
router.post('/extractMarchandsQr', role(R.DEMANDE_QR, R.ADMIN_QR), uploadExcel.single("file"), extractMarchandsQr);
router.get('/getAllMarchandsQr', getAllMarchandsQr);
router.get('/getCumulQrCodes', getCumulQrCodes);
router.post('/downloadTemplateQr', role(R.DEMANDE_QR, R.ADMIN_QR), downloadTemplateQr);
router.get('/exportTotalDemandesQrToExcel', accesModule('qr'), exportTotalDemandesQrToExcel);
router.get('/exportOneDemandeQrToExcel/:idDemande', accesModule('qr'), exportOneDemandeQrToExcel);
router.get('/getAllDataDemandeQr', getAllDataDemandeQr);
router.get('/getDataImpressionQr', getDataImpressionQr);
router.put('/suspendreDemandeQr/:id', role(R.GENERATEUR_QR), suspendreDemandeQr);
router.put('/annulationSuspensionQr/:id', role(R.GENERATEUR_QR), annulationSuspensionQr);
module.exports = router