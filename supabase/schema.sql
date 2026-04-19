-- ══════════════════════════════════════════
-- OpenGriffin — Supabase / PostgreSQL Schema
-- Run once via Supabase SQL Editor or psql:
--   psql $DATABASE_URL -f supabase/schema.sql
-- ══════════════════════════════════════════

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── Conversations ─────────────────────────

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(8), 'hex'),
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  tokens_used INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conv_user ON conversations(user_id, created_at);

-- ── Agent Memory ──────────────────────────

CREATE TABLE IF NOT EXISTS agent_memory (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(8), 'hex'),
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  source TEXT DEFAULT 'conversation',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, agent_id, key)
);

CREATE INDEX IF NOT EXISTS idx_mem_user ON agent_memory(user_id, agent_id);

-- ── Tasks ─────────────────────────────────

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY DEFAULT encode(gen_random_bytes(16), 'hex'),
  user_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  priority INTEGER DEFAULT 3,
  due_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  result TEXT,
  cron_expression TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id, status);

-- ── Audit Log ─────────────────────────────

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT,
  agent_id TEXT,
  action TEXT NOT NULL,
  details TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Waitlist ──────────────────────────────

CREATE TABLE IF NOT EXISTS waitlist (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Billing ───────────────────────────────

CREATE TABLE IF NOT EXISTS billing (
  user_id TEXT PRIMARY KEY,
  stripe_customer_id TEXT,
  plan_id TEXT DEFAULT 'trial',
  subscription_id TEXT,
  topup_words INTEGER DEFAULT 0,
  trial_started_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  delete_after TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ── Usage Tracking ────────────────────────

CREATE TABLE IF NOT EXISTS usage (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  model_key TEXT NOT NULL,
  raw_words INTEGER NOT NULL,
  billable_words INTEGER NOT NULL,
  multiplier REAL NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usage_user ON usage(user_id, created_at);
