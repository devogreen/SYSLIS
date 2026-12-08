const express = require("express")
const router = express.Router();
// Rôle requis pour chaque action (voir middlewares/droitsActions.js)
const { R, RECEPTEURS_LIVRAISON, role } = require("../middlewares/droitsActions");

const {findMerchant} =  require("../controllers/merchants/merchantsInfoController")


router.get("/findMerchant", role(R.LIVRAISON, R.MODIFICATION, R.DEMANDE_QR, R.ADMIN_QR, R.DECOM, R.DEMANDE_REBUT, R.VALIDATION_REBUT, R.GESTION_REBUT, R.REPARATION), findMerchant);

module.exports = router