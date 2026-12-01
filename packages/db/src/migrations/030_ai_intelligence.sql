-- 030_ai_intelligence.sql
-- Stage B2: AI run audit, feedback, dynamic category aliases, category hierarchy.
-- Additive only. Safe to re-run (IF NOT EXISTS / ON CONFLICT).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- The admin category API already reads/writes parent_id; add it if a database
-- was created before the column existed.
ALTER TABLE expense_categories
  ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES expense_categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_expense_categories_parent
  ON expense_categories(parent_id);

CREATE TABLE IF NOT EXISTS ai_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id UUID REFERENCES expense_reports(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN (
    'capture_text', 'capture_image', 'capture_invoice',
    'assistant', 'verify'
  )),
  status TEXT NOT NULL CHECK (status IN ('success', 'partial', 'failed')),
  engine TEXT,
  model TEXT,
  latency_ms INTEGER,
  input_hash TEXT,
  error_code TEXT,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_runs_user_created
  ON ai_runs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_runs_kind_created
  ON ai_runs(kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_runs_created
  ON ai_runs(created_at DESC);

CREATE TABLE IF NOT EXISTS ai_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_index INTEGER NOT NULL CHECK (item_index >= 0),
  field TEXT NOT NULL CHECK (field IN ('category', 'amount', 'date', 'description')),
  suggested TEXT,
  accepted TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_feedback_run
  ON ai_feedback(run_id);
CREATE INDEX IF NOT EXISTS idx_ai_feedback_user_created
  ON ai_feedback(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS expense_category_aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES expense_categories(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'seed' CHECK (source IN ('seed', 'learned', 'admin')),
  weight NUMERIC(4,2) NOT NULL DEFAULT 1.0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (category_id, alias)
);

CREATE INDEX IF NOT EXISTS idx_category_aliases_alias
  ON expense_category_aliases (lower(alias));

INSERT INTO expense_category_aliases (category_id, alias, source)
SELECT c.id, v.alias, 'seed'
FROM (VALUES
  ('交通', '打车'),
  ('交通', '地铁'),
  ('交通', '公交'),
  ('交通', '高铁'),
  ('交通', '火车'),
  ('交通', '机票'),
  ('交通', '出租车'),
  ('交通', '滴滴'),
  ('住宿', '酒店'),
  ('住宿', '宾馆'),
  ('住宿', '民宿'),
  ('住宿', '住宿'),
  ('住宿', '房费'),
  ('餐饮', '吃饭'),
  ('餐饮', '聚餐'),
  ('餐饮', '午餐'),
  ('餐饮', '晚餐'),
  ('餐饮', '外卖'),
  ('餐饮', '咖啡'),
  ('招待', '客户'),
  ('招待', '招待'),
  ('招待', '宴请'),
  ('招待', '礼品'),
  ('办公用品', '文具'),
  ('办公用品', '打印'),
  ('办公用品', '耗材'),
  ('办公用品', '办公'),
  ('通讯', '话费'),
  ('通讯', '流量'),
  ('通讯', '宽带'),
  ('通讯', '电话'),
  ('培训', '课程'),
  ('培训', '培训'),
  ('培训', '考试'),
  ('培训', '证书'),
  ('其他', '杂费'),
  ('其他', '其他')
) AS v(category_name, alias)
JOIN expense_categories c ON c.name = v.category_name
ON CONFLICT (category_id, alias) DO NOTHING;
