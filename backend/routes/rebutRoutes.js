const express = require("express")
const router = express.Router();
// Rôle requis pour chaque action (voir middlewares/droitsActions.js)
const { R, RECEPTEURS_LIVRAISON, role } = require("../middlewares/droitsActions");
// Fiches, fichiers et exports : réservés aux rôles du module (voir middlewares/droitsModules.js)
const { accesModule, accesDemande, accesFichier, accesFichiersFormulaire } = require("../middlewares/droitsModules");
const { verifierUtilisateur } = require("../middlewares/authMiddleware");
const upload = require("../middlewares/uploads");
const uploadAll = require("../middlewares/uploadAll")
const uploadExcel = require("../middlewares/uploadExcel");

const {
    downloadTemplateRebut, extractRebut, demandeRebut, getAllDemandesRebut, getAllTpeRebuts,
    getTpeRebutDetails, changeLotPiece, recupPieceFonc, getAllPiecesRebut, getOneDemandeRebut,
    updateDemandeRebut, validateDemandeRebut, cloturerDemandeRebut,
    getStocksPourRebut, createStockFromRebut,
} = require("../controllers/Rebut/rebutController")
const {
    exportDemandesRebut, exportTpeRebuts, exportPiecesRebut,
} = require("../controllers/Exports/exportsListesController")

router.post('/downloadTemplateRebut', role(R.DEMANDE_REBUT, R.VALIDATION_REBUT, R.GESTION_REBUT, R.VERIFICATION_DECOM, R.REPARATION, R.RECEPTION_REPARATION), downloadTemplateRebut);
router.post('/extractRebut', role(R.DEMANDE_REBUT, R.VALIDATION_REBUT, R.GESTION_REBUT, R.VERIFICATION_DECOM, R.REPARATION, R.RECEPTION_REPARATION), uploadExcel.single('file'), extractRebut);
router.post('/demandeRebut', role(R.DEMANDE_REBUT, R.GESTION_REBUT), uploadAll.fields([
    { name: 'files' },
]), demandeRebut);
router.get('/getAllDemandesRebut', getAllDemandesRebut); 
router.get('/getAllTpeRebuts', getAllTpeRebuts);
router.get('/getTpeRebutDetails/:id', accesModule('rebut'), getTpeRebutDetails);
router.put('/changeLotPiece/:id', role(R.GESTION_REBUT, R.ADMIN_REBUT), changeLotPiece)
router.put('/recupPieceFonc/:id', role(R.GESTION_REBUT, R.ADMIN_REBUT), recupPieceFonc)
router.get('/getAllPiecesRebut', getAllPiecesRebut);
router.get('/getStocksPourRebut/:pieceId/:modelId/:userId', verifierUtilisateur, getStocksPourRebut);
router.post('/createStockFromRebut', role(R.DEMANDE_REBUT, R.VALIDATION_REBUT, R.GESTION_REBUT, R.SUPERVISION_REBUT, R.ADMIN_REBUT), createStockFromRebut);
router.get('/getOneDemandeRebut/:id', accesModule('rebut'), getOneDemandeRebut);
router.put('/updateDemandeRebut/:id', role(R.DEMANDE_REBUT, R.GESTION_REBUT), uploadAll.fields([
    { name: 'files' },
]), updateDemandeRebut)
router.put('/validateDemandeRebut/:id', role(R.VALIDATION_REBUT), uploadAll.fields([
    { name: 'files' },
]), validateDemandeRebut)
router.put('/cloturerDemandeRebut/:id', role(R.DEMANDE_REBUT), cloturerDemandeRebut)
// Exports Excel des listes (liste filtrée envoyée par l'écran) : tout utilisateur connecté, comme les listes
router.post('/exportDemandesRebut', exportDemandesRebut);
router.post('/exportTpeRebuts', exportTpeRebuts);
router.post('/exportPiecesRebut', exportPiecesRebut);

module.exports = router