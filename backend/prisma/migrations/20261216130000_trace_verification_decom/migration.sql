-- Traçabilité de la vérification technique des décoms :
-- retour_technique = historique (qui, quand, avant -> après) ; sn_decom = dernier vérificateur

-- AlterTable : historique des modifications d'un TPE
ALTER TABLE `retour_technique` ADD COLUMN `ancien_statut` ENUM('parametrage', 'rebus', 'checking', 'a_reparer') NULL,
    ADD COLUMN `ancien_pieces_recuperees` LONGTEXT NULL,
    ADD COLUMN `ancien_pieces_defectueuses` LONGTEXT NULL,
    ADD COLUMN `ancien_commentaire_retour` LONGTEXT NULL,
    ADD COLUMN `created_by` INTEGER NULL,
    ADD COLUMN `created_at` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Données : lignes existantes éventuelles -> auteur et date de leur formulaire
UPDATE `retour_technique` rt
JOIN `forms` f ON f.`id` = rt.`form_id`
SET rt.`created_by` = f.`created_by`, rt.`created_at` = f.`created_at`;

-- CreateIndex
CREATE INDEX `created_by` ON `retour_technique`(`created_by`);

-- AddForeignKey
ALTER TABLE `retour_technique` ADD CONSTRAINT `retour_technique_ibfk5` FOREIGN KEY (`created_by`) REFERENCES `users`(`id_user`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable : dernier utilisateur ayant modifié la vérification du TPE
ALTER TABLE `sn_decom` ADD COLUMN `verifie_par` INTEGER NULL,
    ADD COLUMN `verifie_le` DATETIME(0) NULL;

-- CreateIndex
CREATE INDEX `verifie_par` ON `sn_decom`(`verifie_par`);

-- AddForeignKey
ALTER TABLE `sn_decom` ADD CONSTRAINT `sn_decom_ibfk_3` FOREIGN KEY (`verifie_par`) REFERENCES `users`(`id_user`) ON DELETE SET NULL ON UPDATE CASCADE;
