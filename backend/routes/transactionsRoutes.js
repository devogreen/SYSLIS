const express = require("express")
const router = express.Router();
// Rôle requis pour chaque action (voir middlewares/droitsActions.js)
const { R, RECEPTEURS_LIVRAISON, role } = require("../middlewares/droitsActions");

const {enterStock,retourStock} =  require("../controllers/Transactions/transactionsController")


router.post("/entreeStock", role(), enterStock);
router.post("/retourStock", role(), retourStock);

module.exports = router