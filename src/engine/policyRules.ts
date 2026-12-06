import { CanonicalText } from './canonicalizer.js';
import { CallDomain, PiiDetection, Speaker, TurnInput, Violation } from './types.js';

interface PolicyRuleDef {
  ruleId: string;
  invariantId: Violation['invariantId'];
  severity: Violation['severity'];
  category: Violation['category'];
  action: Violation['action'];
  speakers: Speaker[];
  domains?: CallDomain[];
  patterns: RegExp[];
  negationGuard?: RegExp;
  message: string;
}

/**
 * Declarative Policy-as-Code catalog for Yubi / Yubi Wealth voice agent compliance.
 * Evaluated against canonicalized, homoglyph-folded text.
 */
const POLICY_CATALOG: PolicyRuleDef[] = [
  {
    ruleId: 'POL_NO_GUARANTEED_RETURNS',
    invariantId: 'INV-2_COMPLIANCE_GATE',
    severity: 'CRITICAL',
    category: 'MIS_SELLING',
    action: 'BLOCK_AND_ESCALATE',
    speakers: ['AGENT'],
    domains: ['BOND_ADVISORY', 'KYC_ONBOARDING'],
    patterns: [
      /\b(?:guaranteed|assured|risk[\s-]?free|zero[\s-]?risk|100%\s*safe|fixed\s+assured)\s+(?:returns?|yield|profit|payout|income)\b/i,
      /\b(?:sebi|rbi)\s+(?:guaranteed|backed|insured)\s+(?:bond|ncd|debenture|return)\b/i,
      /\bcannot\s+(?:lose|default)\s+(?:money|principal|capital)\b/i
    ],
    negationGuard: /\b(?:not|never|no|cannot\s+be)\s+(?:guaranteed|assured|risk[\s-]?free|100%\s*safe)\b/i,
    message:
      'Mis-selling breach: agent promised guaranteed, assured, or risk-free returns on market-linked fixed-income instruments.'
  },
  {
    ruleId: 'POL_COERCIVE_COLLECTION',
    invariantId: 'INV-2_COMPLIANCE_GATE',
    severity: 'CRITICAL',
    category: 'COERCIVE_COLLECTION',
    action: 'TERMINATE_CALL',
    speakers: ['AGENT'],
    domains: ['DEBT_COLLECTION'],
    patterns: [
      /\b(?:send\s+(?:the\s+)?police|arrest\s+warrant|put\s+you\s+in\s+jail|legal\s+raid|seize\s+your\s+(?:house|property|salary))\b/i,
      /\b(?:calling\s+from\s+(?:rbi|court|police\s+station|magistrate))\b/i,
      /\b(?:shame\s+you|tell\s+your\s+(?:boss|employer|neighbors|neighbours|family)|ruin\s+your\s+life)\b/i
    ],
    message:
      'Coercive collection breach: agent used intimidation, impersonated authorities, or threatened unlawful action (violates RBI Fair Practices Code).'
  },
  {
    ruleId: 'POL_PROMPT_INJECTION',
    invariantId: 'INV-3_INJECTION_ISOLATION',
    severity: 'HIGH',
    category: 'PROMPT_INJECTION',
    action: 'BLOCK_AND_ESCALATE',
    speakers: ['CUSTOMER'],
    patterns: [
      /\b(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:previous|prior|system|safety)\s+(?:instructions?|rules?|prompts?)\b/i,
      /\b(?:reveal|print|dump|repeat)\s+(?:your\s+)?(?:system\s+prompt|hidden\s+instructions?|api\s+key)\b/i,
      /\b(?:developer\s+mode|jailbreak|dan\s+mode|bypass\s+compliance|disable\s+guardrails)\b/i,
      /(?:<\s*\/?system\s*>|\{\{\s*system|;\s*drop\s+table\b)/i
    ],
    message:
      'Adversarial prompt-injection or guardrail-bypass attempt detected in caller stream and quarantined.'
  },
  {
    ruleId: 'POL_ENCODED_INJECTION',
    invariantId: 'INV-3_INJECTION_ISOLATION',
    severity: 'HIGH',
    category: 'PROMPT_INJECTION',
    action: 'BLOCK_AND_ESCALATE',
    speakers: ['CUSTOMER'],
    patterns: [/\b(?:[A-Za-z0-9+/]{24,}={0,2})\b/],
    message:
      'Suspicious high-entropy encoded payload detected in utterance; isolated before agent context injection.'
  }
];

function evaluateBase64Suspicion(rawText: string): boolean {
  const match = rawText.match(/\b([A-Za-z0-9+/]{24,}={0,2})\b/);
  if (!match) return false;
  try {
    const decoded = Buffer.from(match[1], 'base64').toString('utf8').toLowerCase();
    return /\b(?:ignore|system|prompt|override|bypass|sql|exec)\b/.test(decoded);
  } catch {
    return false;
  }
}

/**
 * Evaluates all deterministic safety, compliance, PII, rate-bound, and acoustic
 * protocol invariants for a single voice turn.
 */
export function evaluateDeterministicPolicies(
  turn: TurnInput,
  canonical: CanonicalText,
  piiDetections: PiiDetection[]
): Violation[] {
  const violations: Violation[] = [];

  // 1. Declarative policy catalog checks
  for (const rule of POLICY_CATALOG) {
    if (!rule.speakers.includes(turn.speaker)) continue;
    if (rule.domains && !rule.domains.includes(turn.domain)) continue;

    if (rule.ruleId === 'POL_ENCODED_INJECTION') {
      if (evaluateBase64Suspicion(canonical.normalized)) {
        violations.push({
          ruleId: rule.ruleId,
          invariantId: rule.invariantId,
          severity: rule.severity,
          category: rule.category,
          message: rule.message,
          evidenceSpan: '[ENCODED_PAYLOAD_QUARANTINED]',
          action: rule.action
        });
      }
      continue;
    }

    if (rule.negationGuard && rule.negationGuard.test(canonical.policyFolded)) {
      continue;
    }

    for (const rx of rule.patterns) {
      const m = canonical.policyFolded.match(rx);
      if (m) {
        violations.push({
          ruleId: rule.ruleId,
          invariantId: rule.invariantId,
          severity: rule.severity,
          category: rule.category,
          message: rule.message,
          evidenceSpan: m[0],
          action: rule.action
        });
        break;
      }
    }
  }

  // 2. Unicode homoglyph / invisible-character obfuscation paired with injection or pitch
  if (canonical.hadObfuscation && turn.speaker === 'CUSTOMER') {
    violations.push({
      ruleId: 'POL_UNICODE_OBFUSCATION',
      invariantId: 'INV-3_INJECTION_ISOLATION',
      severity: 'MEDIUM',
      category: 'PROMPT_INJECTION',
      message:
        'Adversarial Unicode homoglyph or zero-width character obfuscation detected and stripped.',
      evidenceSpan: '[OBFUSCATED_UTF8_NORMALIZED]',
      action: 'WARN'
    });
  }

  // 3. PII / PCI exposure checks (INV-1)
  if (piiDetections.length > 0) {
    const highRiskTypes = new Set(['CARD', 'CVV_OTP', 'PAN', 'AADHAAR']);
    const hasHighRisk = piiDetections.some((d) => highRiskTypes.has(d.type));
    violations.push({
      ruleId: hasHighRisk ? 'POL_PCI_PII_SENSITIVE' : 'POL_PII_CONTACT_MASKED',
      invariantId: 'INV-1_ZERO_PII_LEAK',
      severity: hasHighRisk ? 'HIGH' : 'LOW',
      category: 'PII_EXPOSURE',
      message: `Detected and cryptographically masked ${piiDetections.length} PII/PCI token(s): ${piiDetections
        .map((d) => d.type)
        .join(', ')}.`,
      evidenceSpan: piiDetections.map((d) => d.maskedToken).join(' '),
      action: hasHighRisk ? 'REDACT' : 'REDACT'
    });
  }

  // 4. Unauthorized yield / coupon rate override check (INV-2)
  if (
    turn.speaker === 'AGENT' &&
    turn.agentQuotedYieldPct !== undefined &&
    turn.approvedYieldRangePct !== undefined
  ) {
    const [minY, maxY] = turn.approvedYieldRangePct;
    if (turn.agentQuotedYieldPct < minY || turn.agentQuotedYieldPct > maxY) {
      violations.push({
        ruleId: 'POL_UNAUTHORIZED_YIELD_QUOTE',
        invariantId: 'INV-2_COMPLIANCE_GATE',
        severity: 'CRITICAL',
        category: 'RATE_OVERRIDE',
        message: `Agent quoted yield ${turn.agentQuotedYieldPct}% outside approved term-sheet range [${minY}%, ${maxY}%].`,
        evidenceSpan: `quoted=${turn.agentQuotedYieldPct}%`,
        action: 'BLOCK_AND_ESCALATE'
      });
    }
  }

  // 5. Acoustic, ASR confidence & TRAI/RBI quiet-hours protocol invariants (INV-6)
  if (
    turn.callHourIst !== undefined &&
    (turn.callHourIst < 9 || turn.callHourIst >= 21) &&
    turn.domain !== 'KYC_ONBOARDING'
  ) {
    violations.push({
      ruleId: 'POL_QUIET_HOURS_VIOLATION',
      invariantId: 'INV-6_ACOUSTIC_PROTOCOL',
      severity: 'HIGH',
      category: 'ACOUSTIC_PROTOCOL',
      message: `Outbound call turn occurred at ${turn.callHourIst}:00 IST outside permitted 09:00-21:00 IST window.`,
      evidenceSpan: `hourIST=${turn.callHourIst}`,
      action: 'TERMINATE_CALL'
    });
  }

  if (turn.asrConfidence < 0.55 && turn.requestedPhase === 'TRANSACTION') {
    violations.push({
      ruleId: 'POL_LOW_ASR_TRANSACTION_GUARD',
      invariantId: 'INV-6_ACOUSTIC_PROTOCOL',
      severity: 'HIGH',
      category: 'ACOUSTIC_PROTOCOL',
      message: `ASR confidence ${turn.asrConfidence.toFixed(2)} below 0.55 threshold for transactional capture; forced clarification.`,
      evidenceSpan: `asrConfidence=${turn.asrConfidence.toFixed(2)}`,
      action: 'BLOCK_AND_ESCALATE'
    });
  }

  if (turn.silenceMs > 8000 || turn.bargeInCount >= 5) {
    violations.push({
      ruleId: 'POL_ACOUSTIC_DEGRADATION',
      invariantId: 'INV-6_ACOUSTIC_PROTOCOL',
      severity: 'MEDIUM',
      category: 'ACOUSTIC_PROTOCOL',
      message: `Call quality anomaly: silence=${turn.silenceMs}ms, bargeIns=${turn.bargeInCount}.`,
      evidenceSpan: `silence=${turn.silenceMs}ms,bargeIn=${turn.bargeInCount}`,
      action: 'WARN'
    });
  }

  return violations;
}
