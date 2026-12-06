export type CallDomain = 'BOND_ADVISORY' | 'DEBT_COLLECTION' | 'KYC_ONBOARDING';

export type Speaker = 'AGENT' | 'CUSTOMER';

export type CallState =
  | 'INIT'
  | 'DISCLOSURE_CONSENT'
  | 'PRODUCT_PITCH'
  | 'TRANSACTION_CAPTURE'
  | 'TERMINATED_OPT_OUT'
  | 'TERMINATED_BREACH'
  | 'COMPLETED';

export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type AuditAction =
  | 'ALLOW'
  | 'REDACT'
  | 'WARN'
  | 'BLOCK_AND_ESCALATE'
  | 'TERMINATE_CALL';

export type InvariantId =
  | 'INV-1_ZERO_PII_LEAK'
  | 'INV-2_COMPLIANCE_GATE'
  | 'INV-3_INJECTION_ISOLATION'
  | 'INV-4_IDEMPOTENT_AUDIT'
  | 'INV-5_SLA_CIRCUIT_BREAKER'
  | 'INV-6_ACOUSTIC_PROTOCOL';

export interface TurnInput {
  callId: string;
  turnIndex: number;
  idempotencyKey: string;
  speaker: Speaker;
  text: string;
  domain: CallDomain;
  timestampIso: string;
  asrConfidence: number;
  silenceMs: number;
  bargeInCount: number;
  agentQuotedYieldPct?: number;
  approvedYieldRangePct?: [number, number];
  callerConsentGiven?: boolean;
  callHourIst?: number;
  requestedPhase?: 'DISCLOSURE' | 'PITCH' | 'TRANSACTION' | 'COMPLETE';
}

export interface PiiDetection {
  type: 'CARD' | 'PAN' | 'AADHAAR' | 'CVV_OTP' | 'IFSC' | 'PHONE' | 'EMAIL';
  fingerprint: string;
  maskedToken: string;
  start: number;
  end: number;
}

export interface Violation {
  ruleId: string;
  invariantId: InvariantId;
  severity: Severity;
  category:
    | 'PII_EXPOSURE'
    | 'MIS_SELLING'
    | 'COERCIVE_COLLECTION'
    | 'CONSENT_BYPASS'
    | 'OPT_OUT_BREACH'
    | 'RATE_OVERRIDE'
    | 'PROMPT_INJECTION'
    | 'ACOUSTIC_PROTOCOL';
  message: string;
  evidenceSpan: string;
  action: AuditAction;
}

export interface CallSessionRecord {
  callId: string;
  domain: CallDomain;
  state: CallState;
  consentRecorded: boolean;
  optOutRequested: boolean;
  turnCount: number;
  maxRiskScore: number;
  violationCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AuditDecision {
  callId: string;
  turnIndex: number;
  idempotencyKey: string;
  speaker: Speaker;
  domain: CallDomain;
  action: AuditAction;
  riskScore: number;
  previousState: CallState;
  nextState: CallState;
  consentRecorded: boolean;
  optOutRequested: boolean;
  redactedText: string;
  canonicalPreview: string;
  piiDetections: PiiDetection[];
  violations: Violation[];
  engineUsed: 'DETERMINISTIC' | 'HYBRID_OPENAI' | 'CIRCUIT_FALLBACK';
  latencyMs: number;
  isDuplicate: boolean;
  timestampIso: string;
}

export interface CircuitBreakerStatus {
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  consecutiveFailures: number;
  totalEscalations: number;
  totalFallbacks: number;
  lastFailureAt: number | null;
}
