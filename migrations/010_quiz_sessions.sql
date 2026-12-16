-- 新版答卷独立于课程，完整题目快照只在服务端使用。
CREATE TABLE IF NOT EXISTS quiz_sessions (
  id CHAR(36) PRIMARY KEY,
  course_id CHAR(36) NOT NULL,
  owner_id CHAR(36) NOT NULL,
  request_id CHAR(36) NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 0,
  payload JSON NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY uq_session_create (owner_id, course_id, request_id),
  KEY idx_session_history (course_id,owner_id,updated_at),
  CONSTRAINT fk_session_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 教师明确确认的错题版本单独存档，记录和原判分仍可追溯。
CREATE TABLE IF NOT EXISTS quiz_withdrawals (
  question_id CHAR(36) PRIMARY KEY,
  course_id CHAR(36) NOT NULL,
  withdrawn_at BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_withdrawal_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 旧记录不回填归属，保持原有场景引用。独立练习没有场景。
SET @add_session = IF(EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='quiz_attempts' AND column_name='session_id'),
'SELECT 1',
'ALTER TABLE quiz_attempts MODIFY scene_id CHAR(36) NULL, ADD session_id CHAR(36) NULL, ADD position_in_session TINYINT UNSIGNED NULL, ADD submission_group CHAR(36) NULL, ADD used_hint BOOLEAN NOT NULL DEFAULT FALSE, ADD UNIQUE KEY uq_session_answer (session_id,question_id)');
PREPARE stmt FROM @add_session;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
