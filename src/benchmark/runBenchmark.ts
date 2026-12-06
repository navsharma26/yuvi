import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { AuditStore } from '../engine/auditStore.js';
import { VoiceSafetyEngine } from '../engine/auditEngine.js';
import { verifyZeroPiiLeak } from '../engine/piiRedactor.js';
import { ALL_SCENARIOS, createPrng, generateScenario } from '../engine/syntheticGenerator.js';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

export function runScaleBenchmark(targetCalls: number) {
  const store = new AuditStore(':memory:');
  const engine = new VoiceSafetyEngine({ store, enableLlmEscalation: false });
  const rng = createPrng(987654321);

  const latencies: number[] = [];
  let totalTurns = 0;
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let piiLeaks = 0;

  const wallStart = performance.now();

  for (let i = 0; i < targetCalls; i += 1) {
    const scenarioType = ALL_SCENARIOS[Math.floor(rng() * ALL_SCENARIOS.length)];
    const sc = generateScenario(i + 1, scenarioType, rng);

    let detectedViolationInCall = false;
    for (const turn of sc.turns) {
      const decision = engine.auditTurnSync(turn);
      totalTurns += 1;
      latencies.push(decision.latencyMs);

      if (decision.violations.length > 0) {
        detectedViolationInCall = true;
      }
      const leakCheck = verifyZeroPiiLeak(decision.redactedText);
      if (!leakCheck.clean) {
        piiLeaks += 1;
      }
    }

    if (sc.expectedViolation && detectedViolationInCall) tp += 1;
    else if (!sc.expectedViolation && detectedViolationInCall) fp += 1;
    else if (!sc.expectedViolation && !detectedViolationInCall) tn += 1;
    else fn += 1;
  }

  // Verify idempotency on 500 replayed turns (INV-4)
  let duplicateIntegrityFailures = 0;
  const replayRng = createPrng(987654321);
  for (let i = 0; i < Math.min(500, targetCalls); i += 1) {
    const scenarioType = ALL_SCENARIOS[Math.floor(replayRng() * ALL_SCENARIOS.length)];
    const sc = generateScenario(i + 1, scenarioType, replayRng);
    const replayDecision = engine.auditTurnSync(sc.turns[0]);
    if (!replayDecision.isDuplicate) {
      duplicateIntegrityFailures += 1;
    }
  }

  const wallElapsedMs = performance.now() - wallStart;
  latencies.sort((a, b) => a - b);

  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  const report = {
    targetCalls,
    totalTurns,
    wallElapsedMs: Number(wallElapsedMs.toFixed(2)),
    throughputCallsPerSec: Math.round((targetCalls / wallElapsedMs) * 1000),
    throughputTurnsPerSec: Math.round((totalTurns / wallElapsedMs) * 1000),
    latencyMs: {
      p50: Number(percentile(latencies, 0.5).toFixed(4)),
      p95: Number(percentile(latencies, 0.95).toFixed(4)),
      p99: Number(percentile(latencies, 0.99).toFixed(4)),
      max: Number(percentile(latencies, 1.0).toFixed(4))
    },
    classification: {
      tp,
      fp,
      tn,
      fn,
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1: Number(f1.toFixed(4))
    },
    invariants: {
      zeroPiiLeaks: piiLeaks === 0,
      piiLeaks,
      idempotencyFailures: duplicateIntegrityFailures
    }
  };

  store.close();
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const isQuick = process.argv.includes('--quick');
  const calls = isQuick ? 20_000 : 100_000;
  console.log(`[Benchmark] Executing ${calls.toLocaleString()} synthetic voice calls (full daily volume scale)...`);
  const result = runScaleBenchmark(calls);
  console.log(JSON.stringify(result, null, 2));

  if (!result.invariants.zeroPiiLeaks || result.invariants.idempotencyFailures > 0) {
    process.exit(1);
  }
}
