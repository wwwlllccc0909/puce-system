-- ============================================================
-- 迁移脚本 001：考试资格状态
-- 目标库：Neon Postgres（exam 系统）
-- 幂等性：全部使用 IF NOT EXISTS / 添加列前判断，可重复执行
-- 说明：服务端启动时 ensureSchema() 会自动应用同等变更，
--       本脚本用于手工执行或留档（psql / Neon SQL Editor 均可运行）。
-- ============================================================

-- 1. 考试资格开关：TRUE=允许考试，FALSE=资格已取消
ALTER TABLE exam_users
  ADD COLUMN IF NOT EXISTS exam_allowed BOOLEAN NOT NULL DEFAULT TRUE;

-- 2. 资格取消时间（审计用，恢复资格时不删除，仅更新资格开关）
ALTER TABLE exam_users
  ADD COLUMN IF NOT EXISTS exam_revoked_at TIMESTAMPTZ;

-- 3. 资格取消备注（管理员填写原因）
ALTER TABLE exam_users
  ADD COLUMN IF NOT EXISTS exam_revoke_note TEXT;

-- 4. 管理端按用户名快速定位（可选，幂等创建）
CREATE INDEX IF NOT EXISTS exam_users_lower_idx ON exam_users (username_lower);

-- 验证：
-- SELECT username, exam_allowed, exam_revoked_at FROM exam_users ORDER BY created_at DESC LIMIT 20;
