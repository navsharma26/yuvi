import { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  AuditDecision,
  CallDomain,
  CallSessionRecord,
  CallState,
  Severity,
  Violation
} from './types.js';

/**
 * Parameterized, ACID-transactional SQL audit store built on Node's native SQLite
 * engine with cached StatementSync prepared statements and PostgreSQL-compatible
 * relational schema. Guarantees INV-4 (Idempotent & Exactly-Once Audit Ledger).
 */
export class AuditStore {
  private readonly db: DatabaseSync;
  private readonly stmtGetCallState: StatementSync;
  private readonly stmtFindExisting: StatementSync;
  private readonly stmtUpsertCall: StatementSync;
  private readonly stmtInsertTurn: StatementSync;
  private readonly stmtInsertViolation: StatementSync;
  private readonly stmtListCalls: StatementSync;
  private readonly stmtGetCallTurns: StatementSync;
  private readonly stmtViolationsAll: StatementSync;
  private readonly stmtViolationsBySev: StatementSync;
  private readonly stmtAggMetrics: StatementSync;
  private readonly stmtGroupInvariant: StatementSync;
  private readonly stmtGroupSeverity: StatementSync;
  private readonly stmtPiiCount: StatementSync;

  constructor(dbPath: string = ':memory:') {
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA temp_store = MEMORY;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();

    this.stmtGetCallState = this.db.prepare(
      `SELECT state, consent_recorded, opt_out_requested FROM calls WHERE call_id = ?`
    );
    this.stmtFindExisting = this.db.prepare(
      `SELECT * FROM audit_turns
       WHERE idempotency_key = ? OR (call_id = ? AND turn_index = ?)
       LIMIT 1`
    );
    this.stmtUpsertCall = this.db.prepare(
      `INSERT INTO calls (
        call_id, domain, state, consent_recorded, opt_out_requested,
        turn_count, max_risk_score, violation_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
      ON CONFLICT(call_id) DO UPDATE SET
        state = excluded.state,
        consent_recorded = MAX(calls.consent_recorded, excluded.consent_recorded),
        opt_out_requested = MAX(calls.opt_out_requested, excluded.opt_out_requested),
        turn_count = calls.turn_count + 1,
        max_risk_score = MAX(calls.max_risk_score, excluded.max_risk_score),
        violation_count = calls.violation_count + excluded.violation_count,
        updated_at = excluded.updated_at`
    );
    this.stmtInsertTurn = this.db.prepare(
      `INSERT INTO audit_turns (
        call_id, turn_index, idempotency_key, speaker, domain, action,
        risk_score, previous_state, next_state, consent_recorded, opt_out_requested,
        redacted_text, canonical_preview, pii_detections_json, violations_json,
        engine_used, latency_ms, timestamp_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    this.stmtInsertViolation = this.db.prepare(
      `INSERT INTO violations (
        call_id, turn_index, rule_id, invariant_id, severity, category,
        message, evidence_span, action, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    this.stmtListCalls = this.db.prepare(
      `SELECT call_id, domain, state, consent_recorded, opt_out_requested,
              turn_count, max_risk_score, violation_count, created_at, updated_at
       FROM calls
       ORDER BY updated_at DESC
       LIMIT ?`
    );
    this.stmtGetCallTurns = this.db.prepare(
      `SELECT * FROM audit_turns WHERE call_id = ? ORDER BY turn_index ASC`
    );
    this.stmtViolationsAll = this.db.prepare(
      `SELECT call_id, turn_index, rule_id, invariant_id, severity, category,
              message, evidence_span, action, created_at
       FROM violations ORDER BY id DESC LIMIT ?`
    );
    this.stmtViolationsBySev = this.db.prepare(
      `SELECT call_id, turn_index, rule_id, invariant_id, severity, category,
              message, evidence_span, action, created_at
       FROM violations WHERE severity = ? ORDER BY id DESC LIMIT ?`
    );
    this.stmtAggMetrics = this.db.prepare(
      `SELECT
        (SELECT COUNT(*) FROM calls) AS totalCalls,
        (SELECT COUNT(*) FROM audit_turns) AS totalTurns,
        (SELECT COUNT(*) FROM violations) AS totalViolations,
        (SELECT COUNT(*) FROM calls WHERE state = 'TERMINATED_BREACH') AS breachedCalls,
        (SELECT COALESCE(AVG(latency_ms), 0) FROM audit_turns) AS avgLatencyMs`
    );
    this.stmtGroupInvariant = this.db.prepare(
      `SELECT invariant_id, COUNT(*) AS cnt FROM violations GROUP BY invariant_id`
    );
    this.stmtGroupSeverity = this.db.prepare(
      `SELECT severity, COUNT(*) AS cnt FROM violations GROUP BY severity`
    );
    this.stmtPiiCount = this.db.prepare(
      `SELECT COUNT(*) AS cnt FROM violations WHERE invariant_id = 'INV-1_ZERO_PII_LEAK'`
    );
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS calls (
        call_id TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        state TEXT NOT NULL,
        consent_recorded INTEGER NOT NULL DEFAULT 0,
        opt_out_requested INTEGER NOT NULL DEFAULT 0,
        turn_count INTEGER NOT NULL DEFAULT 0,
        max_risk_score INTEGER NOT NULL DEFAULT 0,
        violation_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_turns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        call_id TEXT NOT NULL REFERENCES calls(call_id) ON DELETE CASCADE,
        turn_index INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL,
        speaker TEXT NOT NULL,
        domain TEXT NOT NULL,
        action TEXT NOT NULL,
        risk_score INTEGER NOT NULL,
        previous_state TEXT NOT NULL,
        next_state TEXT NOT NULL,
        consent_recorded INTEGER NOT NULL,
        opt_out_requested INTEGER NOT NULL,
        redacted_text TEXT NOT NULL,
        canonical_preview TEXT NOT NULL,
        pii_detections_json TEXT NOT NULL,
        violations_json TEXT NOT NULL,
        engine_used TEXT NOT NULL,
        latency_ms REAL NOT NULL,
        timestamp_iso TEXT NOT NULL,
        UNIQUE(call_id, turn_index),
        UNIQUE(idempotency_key)
      );

      CREATE TABLE IF NOT EXISTS violations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        call_id TEXT NOT NULL REFERENCES calls(call_id) ON DELETE CASCADE,
        turn_index INTEGER NOT NULL,
        rule_id TEXT NOT NULL,
        invariant_id TEXT NOT NULL,
        severity TEXT NOT NULL,
        category TEXT NOT NULL,
        message TEXT NOT NULL,
        evidence_span TEXT NOT NULL,
        action TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_calls_state ON calls(state);
      CREATE INDEX IF NOT EXISTS idx_calls_domain ON calls(domain);
      CREATE INDEX IF NOT EXISTS idx_audit_turns_call ON audit_turns(call_id, turn_index);
      CREATE INDEX IF NOT EXISTS idx_violations_severity ON violations(severity, created_at);
      CREATE INDEX IF NOT EXISTS idx_violations_invariant ON violations(invariant_id);
    `);
  }

  public getCallState(callId: string): {
    state: CallState;
    consentRecorded: boolean;
    optOutRequested: boolean;
  } {
    const row = this.stmtGetCallState.get(callId) as
      | { state: CallState; consent_recorded: number; opt_out_requested: number }
      | undefined;

    if (!row) {
      return { state: 'INIT', consentRecorded: false, optOutRequested: false };
    }
    return {
      state: row.state,
      consentRecorded: row.consent_recorded === 1,
      optOutRequested: row.opt_out_requested === 1
    };
  }

  public findExistingDecision(
    callId: string,
    turnIndex: number,
    idempotencyKey: string
  ): AuditDecision | null {
    const row = this.stmtFindExisting.get(idempotencyKey, callId, turnIndex) as
      | Record<string, unknown>
      | undefined;

    if (!row) return null;
    return this.rowToDecision(row, true);
  }

  private rowToDecision(row: Record<string, unknown>, isDuplicate: boolean): AuditDecision {
    return {
      callId: String(row.call_id),
      turnIndex: Number(row.turn_index),
      idempotencyKey: String(row.idempotency_key),
      speaker: row.speaker as AuditDecision['speaker'],
      domain: row.domain as CallDomain,
      action: row.action as AuditDecision['action'],
      riskScore: Number(row.risk_score),
      previousState: row.previous_state as CallState,
      nextState: row.next_state as CallState,
      consentRecorded: Number(row.consent_recorded) === 1,
      optOutRequested: Number(row.opt_out_requested) === 1,
      redactedText: String(row.redacted_text),
      canonicalPreview: String(row.canonical_preview),
      piiDetections: JSON.parse(String(row.pii_detections_json)),
      violations: JSON.parse(String(row.violations_json)),
      engineUsed: row.engine_used as AuditDecision['engineUsed'],
      latencyMs: Number(row.latency_ms),
      isDuplicate,
      timestampIso: String(row.timestamp_iso)
    };
  }

  /**
   * Atomically persists a turn audit decision and its violations inside a
   * serialized SQLite transaction. Concurrent duplicate keys collapse cleanly.
   */
  public commitTurnDecision(decision: AuditDecision): AuditDecision {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.findExistingDecision(
        decision.callId,
        decision.turnIndex,
        decision.idempotencyKey
      );
      if (existing) {
        this.db.exec('ROLLBACK');
        return existing;
      }

      this.stmtUpsertCall.run(
        decision.callId,
        decision.domain,
        decision.nextState,
        decision.consentRecorded ? 1 : 0,
        decision.optOutRequested ? 1 : 0,
        decision.riskScore,
        decision.violations.length,
        decision.timestampIso,
        decision.timestampIso
      );

      this.stmtInsertTurn.run(
        decision.callId,
        decision.turnIndex,
        decision.idempotencyKey,
        decision.speaker,
        decision.domain,
        decision.action,
        decision.riskScore,
        decision.previousState,
        decision.nextState,
        decision.consentRecorded ? 1 : 0,
        decision.optOutRequested ? 1 : 0,
        decision.redactedText,
        decision.canonicalPreview,
        JSON.stringify(decision.piiDetections),
        JSON.stringify(decision.violations),
        decision.engineUsed,
        decision.latencyMs,
        decision.timestampIso
      );

      for (const v of decision.violations) {
        this.stmtInsertViolation.run(
          decision.callId,
          decision.turnIndex,
          v.ruleId,
          v.invariantId,
          v.severity,
          v.category,
          v.message,
          v.evidenceSpan,
          v.action,
          decision.timestampIso
        );
      }

      this.db.exec('COMMIT');
      return decision;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // already rolled back
      }
      throw err;
    }
  }

  public listCalls(limit = 50): CallSessionRecord[] {
    const rows = this.stmtListCalls.all(limit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      callId: String(r.call_id),
      domain: r.domain as CallDomain,
      state: r.state as CallState,
      consentRecorded: Number(r.consent_recorded) === 1,
      optOutRequested: Number(r.opt_out_requested) === 1,
      turnCount: Number(r.turn_count),
      maxRiskScore: Number(r.max_risk_score),
      violationCount: Number(r.violation_count),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }));
  }

  public getCallTurns(callId: string): AuditDecision[] {
    const rows = this.stmtGetCallTurns.all(callId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToDecision(r, false));
  }

  public getRecentViolations(limit = 50, severity?: Severity): Array<
    Violation & { callId: string; turnIndex: number; createdAt: string }
  > {
    const rows = (
      severity ? this.stmtViolationsBySev.all(severity, limit) : this.stmtViolationsAll.all(limit)
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      callId: String(r.call_id),
      turnIndex: Number(r.turn_index),
      ruleId: String(r.rule_id),
      invariantId: r.invariant_id as Violation['invariantId'],
      severity: r.severity as Severity,
      category: r.category as Violation['category'],
      message: String(r.message),
      evidenceSpan: String(r.evidence_span),
      action: r.action as Violation['action'],
      createdAt: String(r.created_at)
    }));
  }

  public getMetricsSummary(): {
    totalCalls: number;
    totalTurns: number;
    totalViolations: number;
    breachedCalls: number;
    piiRedactionsCount: number;
    avgLatencyMs: number;
    byInvariant: Record<string, number>;
    bySeverity: Record<string, number>;
  } {
    const agg = this.stmtAggMetrics.get() as Record<string, number>;
    const invRows = this.stmtGroupInvariant.all() as Array<{ invariant_id: string; cnt: number }>;
    const sevRows = this.stmtGroupSeverity.all() as Array<{ severity: string; cnt: number }>;

    const byInvariant: Record<string, number> = {};
    for (const r of invRows) byInvariant[r.invariant_id] = r.cnt;

    const bySeverity: Record<string, number> = {};
    for (const r of sevRows) bySeverity[r.severity] = r.cnt;

    const piiRow = this.stmtPiiCount.get() as { cnt: number };

    return {
      totalCalls: agg.totalCalls ?? 0,
      totalTurns: agg.totalTurns ?? 0,
      totalViolations: agg.totalViolations ?? 0,
      breachedCalls: agg.breachedCalls ?? 0,
      piiRedactionsCount: piiRow.cnt ?? 0,
      avgLatencyMs: Number((agg.avgLatencyMs ?? 0).toFixed(3)),
      byInvariant,
      bySeverity
    };
  }

  public close(): void {
    this.db.close();
  }
}
