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
    faireDecom, getAllDecoms, getOneDecom, modifyDecom, cancelDecom, validationListeDecom, returnDecom,
    getSnDecom, verifyDecom, clotureDecom, regVerifyDecom, extractDecom, downloadTemplateDecom,
    exportOneDecomToExcel, getAllTpeRepare, extractSnReparation,
    getAllLivraisonReparation, getOneLivraisonReparation, receptionLivraisonReparation, 
    cloturerLivraisonReparation, miseEnReparationTpe, extractMiseEnReparation, downloadTemplateLiaisonTpePieces,
    extractLiaisonTpePiecesData, liaisonTpePieces, exportAllDecomToExcel, getPieceDefectueuseTpe,
    getPieceDefectueuseListeTpe, receptionDecom, transmisDecomMaintenance, validationTransmissionDecom,
    confirmDiagnosticDecom, cancelDiagnosticDecom, getHistoriqueVerificationDecom,
} = require("../controllers/Decom/decomController")
const {
    getTpeParamMaintenance, livrerParamDecom, getAllLivraisonParamDecom, getOneLivraisonParamDecom,
    receptionLivraisonParamDecom, cloturerLivraisonParamDecom,
} = require("../controllers/Decom/livraisonParamDecomController")
const {
    reparerListeTpe, getAllReparationTpe, getOneReparationTpe, validerReparationTpe, livrerReparationTpe,
} = require("../controllers/Decom/reparationTpeController")
const {
    getCorrectionDecom, reouvrirDecom,
} = require("../controllers/Decom/correctionDecomController")
const {
    exportTpeRepare, exportReparationsTpe, exportLivraisonsReparation, exportLivraisonsParamDecom,
} = require("../controllers/Exports/exportsListesController")

router.post('/faireDecom', role(R.DECOM), uploadAll.fields([
    { name: 'files' },
]), faireDecom); 
router.get('/getAllDecoms', getAllDecoms);
router.get('/getOneDecom/:id', accesModule('decom'), getOneDecom);
router.put('/modifyDecom/:id', role(R.DECOM), uploadAll.fields([
    { name: 'files' },
]), modifyDecom);
router.put('/cancelDecom/:id', role(R.DECOM), cancelDecom);
router.put('/validationListeDecom/:id',role(R.VALIDATION_DECOM), uploadAll.fields([
    { name: 'files' },
]), validationListeDecom);
router.put('/returnDecom/:id', role(R.RECEPTION_DECOM, R.VALIDATION_DECOM), returnDecom);
router.get('/getSnDecom/:id', accesModule('decom'), getSnDecom);
// Historique de la vérification technique (qui a modifié quel TPE, quand, avant -> après)
router.get('/getHistoriqueVerificationDecom/:id', accesModule('decom'), getHistoriqueVerificationDecom);
router.put('/verifyDecom/:id', role(R.VERIFICATION_DECOM), verifyDecom);
router.put('/clotureDecom/:id', role(R.CLOTURE_DECOM), clotureDecom);
// Réouverture d'un décom clôturé (rôle 29 ; le super admin 39 passe toujours)
router.get('/getCorrectionDecom/:id', accesModule('decom'), getCorrectionDecom);
router.put('/reouvrirDecom/:id', role(R.CLOTURE_DECOM), reouvrirDecom);
router.put('/regVerifyDecom/:id', role(R.VERIFICATION_DECOM), regVerifyDecom);
router.post('/extractDecom', role(R.DECOM), uploadExcel.single('file'), extractDecom);
router.post('/downloadTemplateDecom', role(R.DECOM), downloadTemplateDecom);
router.get('/exportOneDecomToExcel/:id', accesModule('decom'), exportOneDecomToExcel);
router.get('/getAllTpeRepare', getAllTpeRepare);
// router.put('/reparerTpe/:sn', reparerTpe);
router.post('/extractSnReparation', role(R.VERIFICATION_DECOM, R.REPARATION), uploadExcel.single('file'), extractSnReparation);
router.post('/reparerListeTpe', role(R.VERIFICATION_DECOM, R.REPARATION), reparerListeTpe);
router.get('/getAllLivraisonReparation', getAllLivraisonReparation);
router.get('/getOneLivraisonReparation/:id', accesModule('decom'), getOneLivraisonReparation);
router.put('/receptionLivraisonReparation/:id', role(R.RECEPTION_REPARATION), uploadAll.fields([
    { name: 'files' },
]), receptionLivraisonReparation);
router.put('/cloturerLivraisonReparation/:id', role(R.RECEPTION_REPARATION), cloturerLivraisonReparation);
router.post('/miseEnReparationTpe', role(R.REPARATION), uploadAll.fields([
    { name: 'files' },
]), miseEnReparationTpe);
router.post('/extractMiseEnReparation', role(R.REPARATION), uploadExcel.single('file'), extractMiseEnReparation);
router.post('/downloadTemplateLiaisonTpePieces', role(R.MODIFICATION), downloadTemplateLiaisonTpePieces);
router.post('/extractLiaisonTpePiecesData', role(R.MODIFICATION), uploadExcel.single('file'), extractLiaisonTpePiecesData);
router.post('/liaisonTpePieces', role(R.MODIFICATION), liaisonTpePieces);
router.post('/exportAllDecomToExcel', accesModule('decom'), exportAllDecomToExcel);
router.get('/getPieceDefectueuseTpe/:serial', getPieceDefectueuseTpe);
router.get('/getPieceDefectueuseListeTpe/:listeSn', getPieceDefectueuseListeTpe);
router.put('/receptionDecom/:id', role(R.RECEPTION_DECOM), receptionDecom);
router.put('/transmisDecomMaintenance/:id', role(R.VALIDATION_DECOM), transmisDecomMaintenance);
router.put('/validationTransmissionDecom/:id', role(R.VERIFICATION_DECOM), uploadAll.fields([
    { name: 'files' },
]), validationTransmissionDecom);
router.put('/confirmDiagnosticDecom/:id', role(R.VERIFICATION_DECOM), confirmDiagnosticDecom);
router.put('/cancelDiagnosticDecom/:id', role(R.VERIFICATION_DECOM), cancelDiagnosticDecom);
// Livraisons des TPE en param maintenance
router.get('/getTpeParamMaintenance', getTpeParamMaintenance);
router.post('/livrerParamDecom', role(R.VERIFICATION_DECOM), livrerParamDecom);
router.get('/getAllLivraisonParamDecom', getAllLivraisonParamDecom);
router.get('/getOneLivraisonParamDecom/:id', accesModule('decom'), getOneLivraisonParamDecom);
router.put('/receptionLivraisonParamDecom/:id', role(R.RECEPTION_REPARATION), receptionLivraisonParamDecom);
router.put('/cloturerLivraisonParamDecom/:id', role(R.RECEPTION_REPARATION), cloturerLivraisonParamDecom);
// Réparation des TPE par lots (création -> validation -> livraison)
router.get('/getAllReparationTpe', getAllReparationTpe);
router.get('/getOneReparationTpe/:id', accesModule('decom'), getOneReparationTpe);
router.put('/validerReparationTpe/:id', role(R.SUPERVISION_REPARATION), validerReparationTpe);
router.put('/livrerReparationTpe/:id', role(R.VERIFICATION_DECOM, R.REPARATION), livrerReparationTpe);
// Exports Excel des listes (liste filtrée envoyée par l'écran) : tout utilisateur connecté, comme les listes
router.post('/exportTpeRepare', exportTpeRepare);
router.post('/exportReparationsTpe', exportReparationsTpe);
router.post('/exportLivraisonsReparation', exportLivraisonsReparation);
router.post('/exportLivraisonsParamDecom', exportLivraisonsParamDecom);
module.exports = router
