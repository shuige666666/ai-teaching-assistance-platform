-- 删课前保留生成运行统计与课程标题快照，避免清理旧课后失去历史 token 与运行汇总。
SET @add_title_snapshot = IF(
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='generation_runs' AND column_name='course_title_snapshot'),
  'SELECT 1',
  'ALTER TABLE generation_runs ADD COLUMN course_title_snapshot VARCHAR(120) NULL AFTER course_id'
);
PREPARE stmt_title FROM @add_title_snapshot;
EXECUTE stmt_title;
DEALLOCATE PREPARE stmt_title;

UPDATE generation_runs r
JOIN courses c ON c.id = r.course_id
SET r.course_title_snapshot = c.title
WHERE r.course_title_snapshot IS NULL;

SET @fk_is_cascade = (
  SELECT COUNT(*) FROM information_schema.referential_constraints
  WHERE constraint_schema = DATABASE()
    AND table_name = 'generation_runs'
    AND constraint_name = 'fk_generation_runs_course'
    AND delete_rule = 'CASCADE'
);

SET @drop_fk_sql = IF(
  @fk_is_cascade > 0,
  'ALTER TABLE generation_runs DROP FOREIGN KEY fk_generation_runs_course',
  'SELECT 1'
);
PREPARE stmt_drop_fk FROM @drop_fk_sql;
EXECUTE stmt_drop_fk;
DEALLOCATE PREPARE stmt_drop_fk;

SET @alter_fk_sql = IF(
  @fk_is_cascade > 0,
  'ALTER TABLE generation_runs MODIFY COLUMN course_id CHAR(36) NULL, ADD CONSTRAINT fk_generation_runs_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL',
  'SELECT 1'
);
PREPARE stmt_alter_fk FROM @alter_fk_sql;
EXECUTE stmt_alter_fk;
DEALLOCATE PREPARE stmt_alter_fk;
