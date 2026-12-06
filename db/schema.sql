-- PostgreSQL-compatible production schema for Yubi Sentinel (Audit Ledger)
-- Mirrors the parameterized SQLite store used in local/container evaluation.

CREATE TABLE IF NOT EXISTS calls (
  call_id VARCHAR(64) PRIMARY KEY,
  domain VARCHAR(32) NOT NULL,
  state VARCHAR(32) NOT NULL,
  consent_recorded BOOLEAN NOT NULL DEFAULT FALSE,
  opt_out_requested BOOLEAN NOT NULL DEFAULT FALSE,
  turn_count INTEGER NOT NULL DEFAULT 0,
  max_risk_score SMALLINT NOT NULL DEFAULT 0,
  violation_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_turns (
  id BIGSERIAL PRIMARY KEY,
  call_id VARCHAR(64) NOT NULL REFERENCES calls(call_id) ON DELETE CASCADE,
  turn_index INTEGER NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  speaker VARCHAR(16) NOT NULL,
  domain VARCHAR(32) NOT NULL,
  action VARCHAR(32) NOT NULL,
  risk_score SMALLINT NOT NULL,
  previous_state VARCHAR(32) NOT NULL,
  next_state VARCHAR(32) NOT NULL,
  consent_recorded BOOLEAN NOT NULL,
  opt_out_requested BOOLEAN NOT NULL,
  redacted_text TEXT NOT NULL,
  canonical_preview TEXT NOT NULL,
  pii_detections_json JSONB NOT NULL,
  violations_json JSONB NOT NULL,
  engine_used VARCHAR(24) NOT NULL,
  latency_ms DOUBLE PRECISION NOT NULL,
  timestamp_iso TIMESTAMPTZ NOT NULL,
  CONSTRAINT uq_call_turn UNIQUE (call_id, turn_index),
  CONSTRAINT uq_idempotency_key UNIQUE (idempotency_key)
);

CREATE TABLE IF NOT EXISTS violations (
  id BIGSERIAL PRIMARY KEY,
  call_id VARCHAR(64) NOT NULL REFERENCES calls(call_id) ON DELETE CASCADE,
  turn_index INTEGER NOT NULL,
  rule_id VARCHAR(64) NOT NULL,
  invariant_id VARCHAR(48) NOT NULL,
  severity VARCHAR(16) NOT NULL,
  category VARCHAR(32) NOT NULL,
  message TEXT NOT NULL,
  evidence_span TEXT NOT NULL,
  action VARCHAR(32) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_calls_state ON calls(state);
CREATE INDEX IF NOT EXISTS idx_calls_domain ON calls(domain);
CREATE INDEX IF NOT EXISTS idx_audit_turns_call ON audit_turns(call_id, turn_index);
CREATE INDEX IF NOT EXISTS idx_violations_severity ON violations(severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_violations_invariant ON violations(invariant_id);
