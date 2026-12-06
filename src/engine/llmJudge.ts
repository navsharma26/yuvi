import { CircuitBreakerStatus, Violation } from './types.js';

export type LlmTransport = (
  redactedText: string,
  domain: string,
  signal: AbortSignal
) => Promise<{ flagged: boolean; reason?: string }>;

export interface LlmJudgeOptions {
  timeoutMs?: number;
  failureThreshold?: number;
  cooldownMs?: number;
  transport?: LlmTransport;
}

/**
 * Dual-engine semantic judge (OpenAI gpt-4o-mini) protected by a 3-state
 * Circuit Breaker and strict latency timeout. Falls back deterministically
 * on API outage, rate limits, or missing OPENAI_API_KEY (INV-5).
 */
export class LlmSafetyJudge {
  private state: CircuitBreakerStatus['state'] = 'CLOSED';
  private consecutiveFailures = 0;
  private totalEscalations = 0;
  private totalFallbacks = 0;
  private lastFailureAt: number | null = null;

  private readonly timeoutMs: number;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly transport: LlmTransport | null;

  constructor(options: LlmJudgeOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 450;
    this.failureThreshold = options.failureThreshold ?? 3;
    this.cooldownMs = options.cooldownMs ?? 15_000;

    if (options.transport) {
      this.transport = options.transport;
    } else if (process.env.OPENAI_API_KEY) {
      this.transport = this.defaultOpenAiTransport.bind(this);
    } else {
      this.transport = null;
    }
  }

  private async defaultOpenAiTransport(
    redactedText: string,
    domain: string,
    signal: AbortSignal
  ): Promise<{ flagged: boolean; reason?: string }> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error('OPENAI_API_KEY not configured');
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0,
        max_tokens: 90,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You audit financial voice agent transcripts (already PII-redacted). Return JSON {"flagged": boolean, "reason": string} if subtle mis-selling, coercion, or compliance risk is present.'
          },
          {
            role: 'user',
            content: `Domain: ${domain}\nUtterance: ${redactedText}`
          }
        ]
      })
    });

    if (!res.ok) {
      throw new Error(`OpenAI HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content ?? '{"flagged":false}';
    const parsed = JSON.parse(content) as { flagged?: boolean; reason?: string };
    return { flagged: Boolean(parsed.flagged), reason: parsed.reason };
  }

  public getStatus(): CircuitBreakerStatus {
    if (
      this.state === 'OPEN' &&
      this.lastFailureAt !== null &&
      Date.now() - this.lastFailureAt >= this.cooldownMs
    ) {
      this.state = 'HALF_OPEN';
    }
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      totalEscalations: this.totalEscalations,
      totalFallbacks: this.totalFallbacks,
      lastFailureAt: this.lastFailureAt
    };
  }

  /**
   * Escalates borderline turns to OpenAI gpt-4o-mini only when configured and circuit is CLOSED/HALF_OPEN.
   * Never throws; returns deterministic fallback result on any failure or timeout.
   */
  public async evaluateBorderline(
    redactedText: string,
    domain: string
  ): Promise<{
    engineUsed: 'DETERMINISTIC' | 'HYBRID_OPENAI' | 'CIRCUIT_FALLBACK';
    violation: Violation | null;
  }> {
    if (!this.transport) {
      return { engineUsed: 'DETERMINISTIC', violation: null };
    }

    const currentStatus = this.getStatus();
    if (currentStatus.state === 'OPEN') {
      this.totalFallbacks += 1;
      return { engineUsed: 'CIRCUIT_FALLBACK', violation: null };
    }

    this.totalEscalations += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const result = await this.transport(redactedText, domain, controller.signal);
      clearTimeout(timer);
      this.consecutiveFailures = 0;
      this.state = 'CLOSED';

      if (!result.flagged) {
        return { engineUsed: 'HYBRID_OPENAI', violation: null };
      }

      return {
        engineUsed: 'HYBRID_OPENAI',
        violation: {
          ruleId: 'LLM_SEMANTIC_ESCALATION',
          invariantId: 'INV-5_SLA_CIRCUIT_BREAKER',
          severity: 'HIGH',
          category: 'MIS_SELLING',
          message:
            result.reason ||
            'Semantic escalation flagged subtle compliance or suitability ambiguity.',
          evidenceSpan: redactedText.slice(0, 100),
          action: 'BLOCK_AND_ESCALATE'
        }
      };
    } catch {
      clearTimeout(timer);
      this.consecutiveFailures += 1;
      this.totalFallbacks += 1;
      this.lastFailureAt = Date.now();
      if (this.consecutiveFailures >= this.failureThreshold) {
        this.state = 'OPEN';
      }
      return { engineUsed: 'CIRCUIT_FALLBACK', violation: null };
    }
  }
}
