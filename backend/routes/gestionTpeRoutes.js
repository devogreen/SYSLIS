const express = require("express")
const router = express.Router();
// Rôle requis pour chaque action (voir middlewares/droitsActions.js)
const { R, RECEPTEURS_LIVRAISON, role } = require("../middlewares/droitsActions");
const upload = require("../middlewares/uploads");
const uploadAll = require("../middlewares/uploadAll")
const uploadExcel = require("../middlewares/uploadExcel");

const {
    getParcTpe, getAllStatut, getTpeHistory, getTpeInfos, changeTpeStatut, extractSn, 
    changeListeStatut, getTpe, exportTpeToExcel, checkSerials,
} = require("../controllers/GestionTPE/gestionTpeController")

router.get('/getParcTpe', getParcTpe);
router.get('/getAllStatut', getAllStatut);
router.get('/getTpeHistory/:id', getTpeHistory);
router.get('/getTpeInfos/:sn', getTpeInfos);
router.put('/changeTpeStatut/:sn', role(R.GESTION_TPE), changeTpeStatut);
router.post('/extractSn', role(R.GESTION_TPE), uploadExcel.single("file"), extractSn);
router.post('/changeListeStatut', role(R.GESTION_TPE), changeListeStatut);
router.get('/getTpe/:id', getTpe);
router.post('/exportTpeToExcel', exportTpeToExcel);
router.post('/checkSerials', checkSerials);

module.exports = router