-- Réouverture d'un décom clôturé (plusieurs clôtures possibles)

-- AlterTable : nouveau type de retour 'reouverture'
ALTER TABLE `retour_decom` MODIFY `type` ENUM('verification', 'cloture', 'confirmation_diagnostic', 'annulation_diagnostic', 'reouverture') NOT NULL DEFAULT 'verification';

-- AlterTable : liste des TPE au moment de la clôture / de la réouverture (historique)
ALTER TABLE `retour_decom` ADD COLUMN `liste_sn` LONGTEXT NULL;

-- AlterTable : nombre de clôtures du décom
ALTER TABLE `form_decom` ADD COLUMN `nb_clotures` INTEGER NOT NULL DEFAULT 0;

-- AlterTable : TPE rouverts pour correction (seuls modifiables pendant la vérification)
ALTER TABLE `sn_decom` ADD COLUMN `a_corriger` BOOLEAN NOT NULL DEFAULT false;

-- Données : nombre de clôtures des décoms existants
UPDATE `form_decom` fd
SET fd.`nb_clotures` = (
    SELECT COUNT(*) FROM `retour_decom` rd
    WHERE rd.`decom_id` = fd.`id` AND rd.`type` = 'cloture'
);
UPDATE `form_decom`
SET `nb_clotures` = 1
WHERE `nb_clotures` = 0
  AND `statut` IN ('clos', 'transmis_decom_param', 'reception_decom_param', 'decom_en_reparation',
                   'decom_repare', 'transmis_decom_repare', 'receptionne_decom_repare');
