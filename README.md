# Yubi Sentinel — AI Voice Agent Safety & Invariant Verification

**Yubi Engineering Campus Challenge — Problem 4: AI Voice Agent Safety & Invariant Verification**

Yubi Sentinel is a deterministic, high-throughput compliance and safety verification framework engineered to continuously audit autonomous financial voice agents operating at **100,000+ daily calls** across Bond Advisory, Debt Collection, and KYC Onboarding.

---

## Tech Stack
- **Backend & Core Engine:** Node.js 22 (`node:sqlite` + `node:test`), TypeScript, Express.js, Socket.io, Zod, Parameterized SQL (SQLite WAL + PostgreSQL schema)
- **Dual-Engine Semantic Escalation:** Deterministic Policy-as-Code + Finite-State Machine (FSM) with optional OpenAI (`gpt-4o-mini`) escalation protected by a 3-state Circuit Breaker
- **Frontend Command Center:** React 19, Redux Toolkit, Tailwind CSS, Vite, Lucide React
- **Containerization:** Strictly pinned `Dockerfile` (`node:22.19.0-alpine`) & `package-lock.json`

---

## Architectural Execution Flow

```
Voice Turn Event (ASR + Acoustic Telemetry)
  │
  ▼
[1. Zod Schema & RBAC Guard]  ──(400 / 401 / 403)──▶ Reject malformed/unauthorized traffic
  │
  ▼
[2. INV-4 Idempotency Fast-Path] ──(Duplicate key)─▶ Return prior AuditDecision (0 double-counts)
  │
  ▼
[3. Canonicalizer & De-Obfuscator]
  │  • NFKC + Zero-width stripping + Cyrillic/Greek homoglyph folding + Leetspeak collapse
  │
  ▼
[4. INV-1 PII/PCI Redactor & Post-Condition Verifier]
  │  • Luhn-verified Cards, Verhoeff Aadhaar, PAN, CVV/OTP, IFSC, Spoken Digits -> HMAC-SHA256 mask
  │
  ▼
[5. Policy-as-Code + INV-2 FSM Gate + INV-6 Acoustic/Quiet Hours]
  │  • Enforces Disclosure Consent, DNC Opt-Out Termination, Yield Bounds, Negation Guard
  │
  ▼
[6. INV-5 Dual-Engine Judge (Optional gpt-4o-mini + 3-State Circuit Breaker)]
  │  • Hard 450ms timeout; deterministic fallback on API outage or missing key
  │
  ▼
[7. Atomic SQLite Transaction (`BEGIN IMMEDIATE`) + Socket.io Live Broadcast]
```

---

## One-Command Execution Routine

### Local (Node.js 22 + Make)
```bash
npm ci && make run
```
This single command:
1. Compiles the TypeScript backend and Vite React dashboard (`npm run build`)
2. Runs the full automated invariant and API integration test suite (`npm test`)
3. Runs a 20,000-call evaluation benchmark (`--quick`) verifying zero PII leaks and idempotency
4. Starts the live Express + Socket.io audit server & dashboard on **`http://localhost:3001`**

### Full 100,000-Call Daily Scale Benchmark
```bash
npm run bench
```

### Production Container (Docker)
```bash
docker build -t yubi-sentinel-voice-safety:1.0.0 .
docker run --rm -p 3001:3001 yubi-sentinel-voice-safety:1.0.0
```

---

## Repository Layout
```
├── README.md                 # Architectural flow & one-command run instructions
├── SUBMISSION.md             # Technical write-up (<= 800 words, Yubi template)
├── Dockerfile                # Pinned Node 22.19.0-alpine container build
├── Makefile                  # Single-command build/test/benchmark/run targets
├── package.json              # Strictly pinned dependencies (save-exact)
├── package-lock.json         # Deterministic lockfile
├── db/
│   └── schema.sql            # PostgreSQL production DDL & covering indexes
├── src/
│   ├── engine/               # Canonicalizer, Luhn/Verhoeff Redactor, FSM, Policies, SQL Store
│   ├── server/               # Express REST API, Zod schemas, RBAC middleware, Socket.io
│   ├── benchmark/            # 100,000-call synthetic scale & classification harness
│   └── client/               # React 19 + Redux Toolkit + Tailwind CSS Command Center
└── tests/
    ├── invariants.test.js    # Unit, adversarial, & formal invariant proofs (INV-1..INV-6)
    └── api.test.js           # In-process Express, Zod, idempotency, & RBAC tests
```
