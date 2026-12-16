-- Sessions de réparation : une fiche tpe_a_reparer = une session (comme sn_rebut pour le rebut).
-- Ouverte à l'entrée en réparation, clôturée quand le TPE sort du circuit de réparation.

-- AlterTable : état de la session
ALTER TABLE `tpe_a_reparer` ADD COLUMN `is_clos` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `clos_le` DATETIME(0) NULL,
    ADD COLUMN `clos_par` INTEGER NULL;

-- AlterTable : mouvement de pièce rattaché à la session (avant : au lot seulement)
ALTER TABLE `mouvement_piece_a_reparer` ADD COLUMN `tpe_a_reparer_id` INTEGER NULL;

-- CreateIndex
CREATE INDEX `clos_par` ON `tpe_a_reparer`(`clos_par`);
CREATE INDEX `tpe_a_reparer_session_idx` ON `tpe_a_reparer`(`tpe_id`, `is_clos`);
CREATE INDEX `tpe_a_reparer_id` ON `mouvement_piece_a_reparer`(`tpe_a_reparer_id`);

-- AddForeignKey
ALTER TABLE `tpe_a_reparer` ADD CONSTRAINT `tpe_a_reparer_ibfk_7` FOREIGN KEY (`clos_par`) REFERENCES `users`(`id_user`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `mouvement_piece_a_reparer` ADD CONSTRAINT `mouvement_piece_a_reparer_ibfk_4` FOREIGN KEY (`tpe_a_reparer_id`) REFERENCES `tpe_a_reparer`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Données 1 : sessions des TPE qui ont quitté le circuit de réparation
-- (statut parc hors à réparer 11 / en réparation 14 / réparé 10) -> clôturées
UPDATE `tpe_a_reparer` f
JOIN `parc_tpe` p ON p.`id` = f.`tpe_id`
SET f.`is_clos` = true, f.`clos_le` = p.`last_modified_at`
WHERE f.`is_deleted` = false AND p.`statut_id` NOT IN (10, 11, 14);

-- Données 2 : une seule session ouverte par TPE (la plus récente), les plus anciennes sont clôturées
UPDATE `tpe_a_reparer` f
JOIN (
    SELECT `tpe_id`, MAX(`id`) AS `derniere`
    FROM `tpe_a_reparer`
    WHERE `is_deleted` = false AND `is_clos` = false
    GROUP BY `tpe_id`
) d ON d.`tpe_id` = f.`tpe_id`
SET f.`is_clos` = true, f.`clos_le` = f.`last_modified_at`
WHERE f.`is_deleted` = false AND f.`is_clos` = false AND f.`id` < d.`derniere`;

-- Données 3 : mouvements existants rattachés à leur session quand le lot + la pièce désignent une seule session
UPDATE `mouvement_piece_a_reparer` m
JOIN (
    SELECT f.`reparation_id`, p.`piece_id`, MIN(f.`id`) AS `session_id`, COUNT(*) AS `nb`
    FROM `tpe_a_reparer` f
    JOIN `pieces_a_reparer` p ON p.`sn_id` = f.`id`
    WHERE f.`reparation_id` IS NOT NULL
    GROUP BY f.`reparation_id`, p.`piece_id`
) x ON x.`reparation_id` = m.`reparation_id` AND x.`piece_id` = m.`piece_id` AND x.`nb` = 1
SET m.`tpe_a_reparer_id` = x.`session_id`
WHERE m.`tpe_a_reparer_id` IS NULL;
