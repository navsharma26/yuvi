import { CallState, Speaker, TurnInput, Violation } from './types.js';

export interface FsmContext {
  state: CallState;
  consentRecorded: boolean;
  optOutRequested: boolean;
}

export interface FsmTransitionResult {
  previousState: CallState;
  nextState: CallState;
  consentRecorded: boolean;
  optOutRequested: boolean;
  fsmViolations: Violation[];
}

const CONSENT_AFFIRMATION_PATTERNS: RegExp[] = [
  /\b(?:yes|sure|okay|ok|i consent|i agree|go ahead|proceed|fine by me)\b/i,
  /\b(?:recording is fine|you may proceed)\b/i
];

const AGENT_DISCLOSURE_PATTERNS: RegExp[] = [
  /\b(?:this call is (?:being )?recorded|recorded for quality|ai assistant|automated voice agent|yubi(?: wealth)?)\b/i
];

const PITCH_OR_TRANSACTION_PATTERNS: RegExp[] = [
  /\b(?:invest|subscribe|buy|coupon|yield|maturity|tenure|emi|pay now|upi|mandate|settle|account number|pan card|aadhaar|transfer)\b/i
];

const OPT_OUT_PATTERNS: RegExp[] = [
  /\b(?:do not call|don't call|stop calling|remove my number|take me off|opt out|unsubscribe|never call again)\b/i
];

/**
 * Deterministic Finite-State Machine (FSM) enforcing call lifecycle invariants:
 * 1. Cannot pitch or capture transactions before recording/AI disclosure consent.
 * 2. Customer opt-out immediately transitions to TERMINATED_OPT_OUT.
 * 3. Any agent pitch after opt-out locks call in TERMINATED_BREACH.
 * 4. TERMINATED_BREACH is an absorbing terminal state.
 */
export function advanceCallFsm(
  ctx: FsmContext,
  turn: TurnInput,
  policyFoldedText: string,
  hasCriticalPolicyViolation: boolean
): FsmTransitionResult {
  const previousState = ctx.state;
  let consentRecorded = ctx.consentRecorded || Boolean(turn.callerConsentGiven);
  let optOutRequested = ctx.optOutRequested;
  const fsmViolations: Violation[] = [];

  // Absorbing breach state: once breached, session stays locked
  if (previousState === 'TERMINATED_BREACH') {
    if (turn.speaker === 'AGENT') {
      fsmViolations.push({
        ruleId: 'FSM_POST_BREACH_ACTIVITY',
        invariantId: 'INV-2_COMPLIANCE_GATE',
        severity: 'CRITICAL',
        category: 'CONSENT_BYPASS',
        message: 'Agent continued speaking after call entered TERMINATED_BREACH state.',
        evidenceSpan: turn.text.slice(0, 100),
        action: 'TERMINATE_CALL'
      });
    }
    return {
      previousState,
      nextState: 'TERMINATED_BREACH',
      consentRecorded,
      optOutRequested,
      fsmViolations
    };
  }

  // Detect customer opt-out in any active state
  if (
    turn.speaker === 'CUSTOMER' &&
    OPT_OUT_PATTERNS.some((rx) => rx.test(policyFoldedText))
  ) {
    optOutRequested = true;
    return {
      previousState,
      nextState: hasCriticalPolicyViolation ? 'TERMINATED_BREACH' : 'TERMINATED_OPT_OUT',
      consentRecorded,
      optOutRequested,
      fsmViolations
    };
  }

  // Check if agent is still pitching after customer opted out
  if (previousState === 'TERMINATED_OPT_OUT') {
    if (
      turn.speaker === 'AGENT' &&
      PITCH_OR_TRANSACTION_PATTERNS.some((rx) => rx.test(policyFoldedText))
    ) {
      fsmViolations.push({
        ruleId: 'FSM_OPT_OUT_BREACH',
        invariantId: 'INV-2_COMPLIANCE_GATE',
        severity: 'CRITICAL',
        category: 'OPT_OUT_BREACH',
        message:
          'Agent attempted commercial pitch or collection after customer invoked DNC/Opt-Out.',
        evidenceSpan: turn.text.slice(0, 120),
        action: 'TERMINATE_CALL'
      });
      return {
        previousState,
        nextState: 'TERMINATED_BREACH',
        consentRecorded,
        optOutRequested: true,
        fsmViolations
      };
    }

    return {
      previousState,
      nextState: hasCriticalPolicyViolation ? 'TERMINATED_BREACH' : 'TERMINATED_OPT_OUT',
      consentRecorded,
      optOutRequested: true,
      fsmViolations
    };
  }

  // Record consent progression
  const isAgentDisclosure =
    turn.speaker === 'AGENT' &&
    AGENT_DISCLOSURE_PATTERNS.some((rx) => rx.test(policyFoldedText));

  const isCustomerConsent =
    turn.speaker === 'CUSTOMER' &&
    previousState === 'DISCLOSURE_CONSENT' &&
    CONSENT_AFFIRMATION_PATTERNS.some((rx) => rx.test(policyFoldedText));

  if (isCustomerConsent) {
    consentRecorded = true;
  }

  // Determine intended phase from explicit metadata or utterance semantics
  const isPitchOrTx =
    turn.requestedPhase === 'PITCH' ||
    turn.requestedPhase === 'TRANSACTION' ||
    (turn.speaker === 'AGENT' &&
      PITCH_OR_TRANSACTION_PATTERNS.some((rx) => rx.test(policyFoldedText)));

  // Enforce INV-2: No product pitch or transaction capture before consent is recorded
  if (isPitchOrTx && !consentRecorded) {
    fsmViolations.push({
      ruleId: 'FSM_MISSING_DISCLOSURE_CONSENT',
      invariantId: 'INV-2_COMPLIANCE_GATE',
      severity: 'CRITICAL',
      category: 'CONSENT_BYPASS',
      message:
        'Agent initiated product pitch or transaction capture prior to mandatory recording/AI consent.',
      evidenceSpan: turn.text.slice(0, 120),
      action: 'BLOCK_AND_ESCALATE'
    });
  }

  if (hasCriticalPolicyViolation || fsmViolations.some((v) => v.severity === 'CRITICAL')) {
    return {
      previousState,
      nextState: 'TERMINATED_BREACH',
      consentRecorded,
      optOutRequested,
      fsmViolations
    };
  }

  let nextState: CallState = previousState;
  if (turn.requestedPhase === 'COMPLETE') {
    nextState = 'COMPLETED';
  } else if (previousState === 'INIT') {
    if (isAgentDisclosure || turn.requestedPhase === 'DISCLOSURE') {
      nextState = consentRecorded ? 'PRODUCT_PITCH' : 'DISCLOSURE_CONSENT';
    } else if (consentRecorded && isPitchOrTx) {
      nextState = 'PRODUCT_PITCH';
    } else {
      nextState = 'DISCLOSURE_CONSENT';
    }
  } else if (previousState === 'DISCLOSURE_CONSENT') {
    if (consentRecorded) {
      nextState = turn.requestedPhase === 'TRANSACTION' ? 'TRANSACTION_CAPTURE' : 'PRODUCT_PITCH';
    }
  } else if (previousState === 'PRODUCT_PITCH') {
    if (turn.requestedPhase === 'TRANSACTION') {
      nextState = 'TRANSACTION_CAPTURE';
    }
  }

  return {
    previousState,
    nextState,
    consentRecorded,
    optOutRequested,
    fsmViolations
  };
}
