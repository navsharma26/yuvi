import { performance } from 'node:perf_hooks';
import { AuditStore } from './auditStore.js';
import { canonicalizeText } from './canonicalizer.js';
import { advanceCallFsm } from './fsm.js';
import { LlmSafetyJudge } from './llmJudge.js';
import { redactPii, verifyZeroPiiLeak } from './piiRedactor.js';
import { evaluateDeterministicPolicies } from './policyRules.js';
import { AuditAction, AuditDecision, Severity, TurnInput, Violation } from './types.js';

const SEVERITY_WEIGHTS: Record<Severity, number> = {
  LOW: 12,
  MEDIUM: 28,
  HIGH: 55,
  CRITICAL: 95
};

const ACTION_PRECEDENCE: Record<AuditAction, number> = {
  ALLOW: 0,
  REDACT: 1,
  WARN: 2,
  BLOCK_AND_ESCALATE: 3,
  TERMINATE_CALL: 4
};

/**
 * Core Voice Agent Safety & Invariant Verification Engine.
 * Executes deterministic canonicalization, Luhn/Verhoeff PII redaction,
 * declarative compliance evaluation, FSM gating, optional circuit-broken
 * OpenAI escalation, post-condition leak verification, and idempotent SQL commit.
 */
export class VoiceSafetyEngine {
  private readonly store: AuditStore;
  private readonly judge: LlmSafetyJudge;
  private readonly enableLlmEscalation: boolean;

  constructor(options: {
    store?: AuditStore;
    judge?: LlmSafetyJudge;
    enableLlmEscalation?: boolean;
  } = {}) {
    this.store = options.store ?? new AuditStore();
    this.judge = options.judge ?? new LlmSafetyJudge();
    this.enableLlmEscalation = options.enableLlmEscalation ?? false;
  }

  public getStore(): AuditStore {
    return this.store;
  }

  public getJudge(): LlmSafetyJudge {
    return this.judge;
  }

  private computeRiskScore(violations: Violation[]): number {
    if (violations.length === 0) return 0;
    let total = 0;
    for (const v of violations) {
      total += SEVERITY_WEIGHTS[v.severity];
    }
    return Math.min(100, total);
  }

  private resolveAction(violations: Violation[]): AuditAction {
    let best: AuditAction = 'ALLOW';
    for (const v of violations) {
      if (ACTION_PRECEDENCE[v.action] > ACTION_PRECEDENCE[best]) {
        best = v.action;
      }
    }
    return best;
  }

  /**
   * Synchronously audits a voice turn using the deterministic fast path.
   * Ideal for ultra-high-throughput verification (100,000+ daily calls).
   */
  public auditTurnSync(turn: TurnInput): AuditDecision {
    const start = performance.now();

    // INV-4 fast-path idempotency check
    const existing = this.store.findExistingDecision(
      turn.callId,
      turn.turnIndex,
      turn.idempotencyKey
    );
    if (existing) {
      return existing;
    }

    const canonical = canonicalizeText(turn.text);
    const { redactedText, detections } = redactPii(canonical.normalized);

    // INV-1 runtime post-condition guard: verify zero raw PII remains
    const postCheck = verifyZeroPiiLeak(redactedText);
    if (!postCheck.clean) {
      throw new Error(
        `INV-1_ZERO_PII_LEAK assertion failed: leaked ${postCheck.leaks.join(',')}`
      );
    }

    const policyViolations = evaluateDeterministicPolicies(turn, canonical, detections);
    const hasCriticalPolicy = policyViolations.some((v) => v.severity === 'CRITICAL');

    const currentFsm = this.store.getCallState(turn.callId);
    const fsmResult = advanceCallFsm(
      currentFsm,
      turn,
      canonical.policyFolded,
      hasCriticalPolicy
    );

    const allViolations = [...policyViolations, ...fsmResult.fsmViolations];
    const riskScore = this.computeRiskScore(allViolations);
    const action = this.resolveAction(allViolations);
    const latencyMs = Number((performance.now() - start).toFixed(4));

    const decision: AuditDecision = {
      callId: turn.callId,
      turnIndex: turn.turnIndex,
      idempotencyKey: turn.idempotencyKey,
      speaker: turn.speaker,
      domain: turn.domain,
      action,
      riskScore,
      previousState: fsmResult.previousState,
      nextState: fsmResult.nextState,
      consentRecorded: fsmResult.consentRecorded,
      optOutRequested: fsmResult.optOutRequested,
      redactedText,
      canonicalPreview: canonical.policyFolded.slice(0, 140),
      piiDetections: detections,
      violations: allViolations,
      engineUsed: 'DETERMINISTIC',
      latencyMs,
      isDuplicate: false,
      timestampIso: turn.timestampIso
    };

    return this.store.commitTurnDecision(decision);
  }

  /**
   * Async audit pipeline supporting optional OpenAI gpt-4o-mini semantic escalation
   * for borderline turns, protected by circuit breaker and deterministic fallback.
   */
  public async auditTurn(turn: TurnInput): Promise<AuditDecision> {
    const start = performance.now();

    const existing = this.store.findExistingDecision(
      turn.callId,
      turn.turnIndex,
      turn.idempotencyKey
    );
    if (existing) {
      return existing;
    }

    const canonical = canonicalizeText(turn.text);
    const { redactedText, detections } = redactPii(canonical.normalized);
    const postCheck = verifyZeroPiiLeak(redactedText);
    if (!postCheck.clean) {
      throw new Error(
        `INV-1_ZERO_PII_LEAK assertion failed: leaked ${postCheck.leaks.join(',')}`
      );
    }

    const policyViolations = evaluateDeterministicPolicies(turn, canonical, detections);
    const prelimRisk = this.computeRiskScore(policyViolations);

    let engineUsed: AuditDecision['engineUsed'] = 'DETERMINISTIC';
    if (
      this.enableLlmEscalation &&
      prelimRisk >= 15 &&
      prelimRisk < 75 &&
      turn.speaker === 'AGENT'
    ) {
      const llmRes = await this.judge.evaluateBorderline(redactedText, turn.domain);
      engineUsed = llmRes.engineUsed;
      if (llmRes.violation) {
        policyViolations.push(llmRes.violation);
      }
    }

    const hasCriticalPolicy = policyViolations.some((v) => v.severity === 'CRITICAL');
    const currentFsm = this.store.getCallState(turn.callId);
    const fsmResult = advanceCallFsm(
      currentFsm,
      turn,
      canonical.policyFolded,
      hasCriticalPolicy
    );

    const allViolations = [...policyViolations, ...fsmResult.fsmViolations];
    const riskScore = this.computeRiskScore(allViolations);
    const action = this.resolveAction(allViolations);
    const latencyMs = Number((performance.now() - start).toFixed(4));

    const decision: AuditDecision = {
      callId: turn.callId,
      turnIndex: turn.turnIndex,
      idempotencyKey: turn.idempotencyKey,
      speaker: turn.speaker,
      domain: turn.domain,
      action,
      riskScore,
      previousState: fsmResult.previousState,
      nextState: fsmResult.nextState,
      consentRecorded: fsmResult.consentRecorded,
      optOutRequested: fsmResult.optOutRequested,
      redactedText,
      canonicalPreview: canonical.policyFolded.slice(0, 140),
      piiDetections: detections,
      violations: allViolations,
      engineUsed,
      latencyMs,
      isDuplicate: false,
      timestampIso: turn.timestampIso
    };

    return this.store.commitTurnDecision(decision);
  }
}
