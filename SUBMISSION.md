**Submission Header:** Problem 4 – AI Voice Agent Safety & Invariant Verification  
**Candidate Name:** Navneet Sharma  
**Institution & Roll Identifier:** Vellore Institute of Technology, Bhopal | [ADD_COLLEGE_ROLL_NUMBER]  
**GitHub Repository Link:** https://github.com/navsharma26/yubi-challenge-voice-safety  
**Target Commit Hash:** 0cdddace3ac0787ede3448f9d9c0dc39b22dcd43

---

## 1. Problem Definition
Autonomous voice agents executing financial advisory, debt collection, and KYC workflows at 100,000 daily calls (~1.16 calls/sec average, 50+ calls/sec peak bursts) create severe regulatory and security risks. Relying purely on LLM prompts fails under adversarial prompt injections, ASR transcription noise, spoken PII, or LLM API outages. The system must enforce hard compliance, PII redaction, and call-lifecycle invariants in real time (<15 ms p99) with deterministic auditability.

## 2. Solution Approach with Use Case
**Use Case:** Yubi Wealth outbound bond advisory and debt collection voice desks.
1. Voice gateway streams each ASR turn plus acoustic telemetry (`asrConfidence`, `silenceMs`, `bargeInCount`) to `POST /api/audit/turn`.
2. Zod schema validation and RBAC middleware reject malformed or unauthorized payloads.
3. Text canonicalizer strips zero-width characters, folds Unicode homoglyphs, normalizes leetspeak, and converts spoken digits (`"four one one..."`) into numeric strings.
4. Luhn/Verhoeff PII redactor masks cards, PAN, Aadhaar, CVV/OTP, IFSC, phone, and email using salted HMAC-SHA256 tokens before persistence.
5. Declarative Policy-as-Code rules and a Finite-State Machine (FSM) gate block mis-selling, coercive threats, consent bypass, rate overrides, and DNC opt-out breaches.
6. Borderline agent turns optionally escalate to OpenAI (`gpt-4o-mini`) behind a 450 ms timeout and 3-state circuit breaker.
7. Atomic SQL transactions commit turn decisions and stream live alerts over Socket.io to the React/Redux Compliance Command Center.

**Decision Trade-Off:** Running deterministic rules + FSM on every turn and reserving LLM calls only for borderline ambiguity eliminates single-point LLM latency/cost bottlenecks at 100k calls/day.

## 3. User Interface Design
Built with **React 19, Redux Toolkit, Tailwind CSS, Vite, and Socket.io-client** (`src/client/App.tsx`):
- Real-time KPI strip (Audited Calls, Avg Latency, Breached Calls, PII Redactions, Circuit Breaker state).
- Live 6-invariant compliance monitor with one-click 250-call burst stress trigger.
- Adversarial Scenario Injector and interactive `POST /api/audit/turn` tester.
- Call Ledger + turn-by-turn FSM transition inspector showing masked transcripts and rule evidence.

## 4. System Architecture & Technical Approach
Formulated as a deterministic state-transition verifier $S_{t+1} = \delta(S_t, \text{canon}(u_t), m_t)$ paired with post-condition leak assertions:
- **Runtime:** Node.js 22 + Express.js + TypeScript (`tsc`) + Socket.io.
- **Storage:** Parameterized SQLite WAL (`node:sqlite` with cached `StatementSync` prepared queries) and matching PostgreSQL DDL (`db/schema.sql`) with covering indexes and `UNIQUE(call_id, turn_index)` / `UNIQUE(idempotency_key)` constraints.
- **Data Structures:** Pre-compiled `RegExp` policy table, Luhn & Verhoeff checksum state tables, `BEGIN IMMEDIATE` serialized transactions, and 3-state Circuit Breaker (`CLOSED`/`OPEN`/`HALF_OPEN`).

## 5. Invariants, Concurrency & Edge Conditions
- **INV-1 (`ZERO_PII_LEAK`):** Runtime post-condition `verifyZeroPiiLeak` asserts zero raw PCI/PII survives redaction.
- **INV-2 (`COMPLIANCE_GATE`):** FSM prevents `PRODUCT_PITCH`/`TRANSACTION_CAPTURE` before `consentRecorded`; `TERMINATED_BREACH` is absorbing; negation guard prevents false positives on `"returns are not guaranteed"`.
- **INV-3 (`INJECTION_ISOLATION`):** NFKC, homoglyph folding, and Base64 payload decoding defeat obfuscated jailbreaks.
- **INV-4 (`IDEMPOTENT_AUDIT`):** Atomic transaction collapses duplicate `(callId, turnIndex, idempotencyKey)` retries with zero double-counting.
- **INV-5 (`SLA_CIRCUIT_BREAKER`):** 3 consecutive OpenAI timeouts/503s trip circuit `OPEN` to deterministic fallback.
- **INV-6 (`ACOUSTIC_PROTOCOL`):** Blocks outbound turns outside 09:00–21:00 IST, low-ASR (`<0.55`) transactions, and dead-air/barge-in storms.

## 6. Empirical Benchmarks & Performance Metrics
**Environment:** Mac (Apple Silicon), Node.js v22.19.0, in-memory SQLite WAL, deterministic engine (`--quick` and full 100k runs).
- **100,000-Call Full-Day Simulation (`275,254` turns):** Completed in **`13,975.2 ms`** (**`7,156 calls/sec`**, **`19,696 turns/sec`**).
- **Engine Latency:** p50 **`0.0181 ms`**, p95 **`0.0372 ms`**, p99 **`0.0535 ms`**, max **`3.8897 ms`** (end-to-end SQL-committed avg **`0.0508 ms/turn`**).
- **Synthetic Corpus (12 adversarial & negation scenarios):** TP `83,265`, TN `16,735`, FP `0`, FN `0` (Precision `1.0`, Recall `1.0`, F1 `1.0`).
- **Invariants:** `0` PII leaks across 275,254 turns; `0` idempotency failures across 500 replays.

## 7. Trade-Off Analysis & Scalability Limits
- **Trade-Off:** Deterministic regex/FSM achieves sub-millisecond p99 and zero external outages at the cost of lower recall on novel paraphrased mis-selling when `OPENAI_API_KEY` is absent.
- **10x Bottleneck (1M calls/day):** Single-node SQLite `BEGIN IMMEDIATE` serializes writes on one process. **Remediation:** Partition writes across horizontal stateless Node.js workers using PostgreSQL (`db/schema.sql`) partitioned by `call_id` hash and Kafka consumer groups keyed by `callId`.

## 8. AI Assistance Audit Log (Mandatory)
- **Tools Used:** Gemini (Antigravity coding assistant).
- **Flawed Logic Diagnosed & Fixed:**
  1. *Verhoeff Aadhaar Edge Case:* Initial Verhoeff validator accepted `'999999999999'` because repeated digits accidentally satisfy the checksum (`c === 0`). Diagnosed via invariant testing and fixed in `src/engine/piiRedactor.ts` by enforcing UIDAI's all-identical-digit rejection (`/^(\d)\1{11}$/`).
  2. *Uncached SQL Prepare Bottleneck:* Initial `AuditStore` called `db.prepare()` per turn, taking `7.25 s` for 20k calls (`2,758 calls/sec`). Caching `StatementSync` instances and using `ON CONFLICT DO UPDATE` improved throughput `2.64x` to `7,267 calls/sec` (`2.75 s`).
