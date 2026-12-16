-- Sessions de rebut clôturables : un TPE au rebut peut en sortir par une mise en réparation.
-- La session (sn_rebut) est alors clôturée.

-- AlterTable
ALTER TABLE `sn_rebut` ADD COLUMN `is_clos` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `clos_le` DATETIME(0) NULL,
    ADD COLUMN `clos_par` INTEGER NULL;

-- CreateIndex
CREATE INDEX `clos_par` ON `sn_rebut`(`clos_par`);
CREATE INDEX `sn_rebut_session_idx` ON `sn_rebut`(`sn_id`, `is_clos`);

-- AddForeignKey
ALTER TABLE `sn_rebut` ADD CONSTRAINT `sn_rebut_ibfk_7` FOREIGN KEY (`clos_par`) REFERENCES `users`(`id_user`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Données 1 : sessions des TPE qui ne sont plus au rebut (statut parc différent de 5) -> clôturées
UPDATE `sn_rebut` s
JOIN `parc_tpe` p ON p.`id` = s.`sn_id`
SET s.`is_clos` = true, s.`clos_le` = p.`last_modified_at`
WHERE s.`is_deleted` = false AND p.`statut_id` <> 5;

-- Données 2 : une seule session ouverte par TPE (la plus récente), les plus anciennes sont clôturées
UPDATE `sn_rebut` s
JOIN (
    SELECT `sn_id`, MAX(`id`) AS `derniere`
    FROM `sn_rebut`
    WHERE `is_deleted` = false AND `is_clos` = false
    GROUP BY `sn_id`
) d ON d.`sn_id` = s.`sn_id`
SET s.`is_clos` = true, s.`clos_le` = s.`last_modified_at`
WHERE s.`is_deleted` = false AND s.`is_clos` = false AND s.`id` < d.`derniere`;
