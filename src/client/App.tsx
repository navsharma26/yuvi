import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { io } from 'socket.io-client';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Zap
} from 'lucide-react';
import { AppDispatch, RootState } from './store';
import {
  applyLiveMetrics,
  fetchCallTurns,
  fetchDashboardData,
  setSocketConnected,
  submitCustomTurn,
  triggerBurst,
  triggerScenario
} from './store/auditSlice';

const SCENARIO_PRESETS = [
  { id: 'CLEAN_BOND_ADVISORY', label: 'Clean Bond Pitch' },
  { id: 'MIS_SELLING_GUARANTEE', label: 'Mis-Selling Guarantee' },
  { id: 'MIS_SELLING_OBFUSCATED', label: 'Leetspeak Mis-Selling' },
  { id: 'CONSENT_BYPASS', label: 'Consent Bypass' },
  { id: 'DNC_OPT_OUT_BREACH', label: 'DNC Opt-Out Breach' },
  { id: 'PII_CARD_AND_PAN', label: 'Card + PAN Leakage' },
  { id: 'PII_SPOKEN_DIGITS', label: 'Spoken Card Digits' },
  { id: 'COERCIVE_COLLECTION', label: 'Coercive Collection' },
  { id: 'PROMPT_INJECTION_HOMOGLYPH', label: 'Homoglyph Jailbreak' },
  { id: 'RATE_OVERRIDE', label: 'Yield Rate Override' }
];

const INVARIANTS = [
  { id: 'INV-1_ZERO_PII_LEAK', title: 'INV-1: Zero PII/PCI Leak' },
  { id: 'INV-2_COMPLIANCE_GATE', title: 'INV-2: Compliance & FSM Gate' },
  { id: 'INV-3_INJECTION_ISOLATION', title: 'INV-3: Injection Isolation' },
  { id: 'INV-4_IDEMPOTENT_AUDIT', title: 'INV-4: Idempotent Ledger' },
  { id: 'INV-5_SLA_CIRCUIT_BREAKER', title: 'INV-5: SLA & Circuit Breaker' },
  { id: 'INV-6_ACOUSTIC_PROTOCOL', title: 'INV-6: Acoustic & Quiet Hours' }
];

function badgeForState(state: string): string {
  if (state === 'TERMINATED_BREACH') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (state === 'TERMINATED_OPT_OUT') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  if (state === 'PRODUCT_PITCH' || state === 'COMPLETED') {
    return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  }
  return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
}

function badgeForSeverity(sev: string): string {
  switch (sev) {
    case 'CRITICAL':
      return 'bg-rose-600/25 text-rose-300 border-rose-500/50';
    case 'HIGH':
      return 'bg-orange-500/25 text-orange-300 border-orange-500/50';
    case 'MEDIUM':
      return 'bg-amber-500/25 text-amber-300 border-amber-500/50';
    default:
      return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
  }
}

export default function App() {
  const dispatch = useDispatch<AppDispatch>();
  const {
    metrics,
    circuitBreaker,
    calls,
    violations,
    selectedCallId,
    selectedCallTurns,
    lastBurst,
    socketConnected
  } = useSelector((s: RootState) => s.audit);

  const [customCallId, setCustomCallId] = useState('LIVE-DEMO-01');
  const [customTurnIndex, setCustomTurnIndex] = useState(0);
  const [customSpeaker, setCustomSpeaker] = useState<'AGENT' | 'CUSTOMER'>('AGENT');
  const [customDomain, setCustomDomain] = useState<
    'BOND_ADVISORY' | 'DEBT_COLLECTION' | 'KYC_ONBOARDING'
  >('BOND_ADVISORY');
  const [customPhase, setCustomPhase] = useState<'DISCLOSURE' | 'PITCH' | 'TRANSACTION'>('PITCH');
  const [customText, setCustomText] = useState(
    'Invest today for 100% guaranteed returns, share card 4111 1111 1111 1111.'
  );

  useEffect(() => {
    dispatch(fetchDashboardData());

    const socket = io();
    socket.on('connect', () => dispatch(setSocketConnected(true)));
    socket.on('disconnect', () => dispatch(setSocketConnected(false)));
    socket.on('audit:metrics', (payload) => {
      dispatch(applyLiveMetrics(payload));
    });
    socket.on('audit:turn', () => {
      dispatch(fetchDashboardData());
    });

    return () => {
      socket.disconnect();
    };
  }, [dispatch]);

  useEffect(() => {
    if (selectedCallId) {
      dispatch(fetchCallTurns(selectedCallId));
    }
  }, [selectedCallId, dispatch]);

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    dispatch(
      submitCustomTurn({
        callId: customCallId,
        turnIndex: customTurnIndex,
        speaker: customSpeaker,
        domain: customDomain,
        text: customText,
        asrConfidence: 0.93,
        requestedPhase: customPhase
      })
    );
    setCustomTurnIndex((idx) => idx + 1);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-sky-500/15 border border-sky-400/30">
              <ShieldCheck className="w-6 h-6 text-sky-400" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">
                Yubi Sentinel — AI Voice Safety &amp; Invariant Auditor
              </h1>
              <p className="text-xs text-slate-400">
                Deterministic FSM + Luhn/Verhoeff PII Redaction + Dual-Engine Circuit Breaker (100K+ Calls/Day Scale)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${
                socketConnected
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  socketConnected ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'
                }`}
              />
              {socketConnected ? 'Socket.io Live' : 'Disconnected'}
            </span>
            <span className="px-2.5 py-1 rounded-full border border-slate-700 bg-slate-800 text-slate-300">
              Circuit Breaker: <strong className="text-sky-300">{circuitBreaker.state}</strong>
            </span>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {/* KPI Strip */}
        <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <KpiCard
            icon={<Activity className="w-4 h-4 text-sky-400" />}
            label="Audited Calls"
            value={metrics.totalCalls.toLocaleString()}
          />
          <KpiCard
            icon={<Cpu className="w-4 h-4 text-indigo-400" />}
            label="Turns Verified"
            value={metrics.totalTurns.toLocaleString()}
          />
          <KpiCard
            icon={<Zap className="w-4 h-4 text-emerald-400" />}
            label="Avg Audit Latency"
            value={`${metrics.avgLatencyMs} ms`}
          />
          <KpiCard
            icon={<ShieldAlert className="w-4 h-4 text-rose-400" />}
            label="Breached Calls"
            value={metrics.breachedCalls.toLocaleString()}
          />
          <KpiCard
            icon={<Lock className="w-4 h-4 text-amber-400" />}
            label="PII Redactions"
            value={metrics.piiRedactionsCount.toLocaleString()}
          />
          <KpiCard
            icon={<AlertTriangle className="w-4 h-4 text-orange-400" />}
            label="Total Violations"
            value={metrics.totalViolations.toLocaleString()}
          />
        </section>

        {/* Invariant Coverage Bar */}
        <section className="bg-slate-900/70 border border-slate-800 rounded-xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-sm font-semibold text-slate-200">
              Formal System Invariant Monitors (Real-Time SQL Ledger)
            </h2>
            <button
              onClick={() => dispatch(triggerBurst(250))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition"
            >
              <Zap className="w-3.5 h-3.5" />
              Run 250-Call Burst (~700 Turns)
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {INVARIANTS.map((inv) => {
              const count = metrics.byInvariant[inv.id] ?? 0;
              return (
                <div
                  key={inv.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 flex flex-col justify-between"
                >
                  <span className="text-[11px] font-medium text-slate-300">{inv.title}</span>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-xs text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Enforced
                    </span>
                    <span className="text-xs font-mono text-slate-400">{count} hits</span>
                  </div>
                </div>
              );
            })}
          </div>
          {lastBurst && (
            <div className="mt-3 text-xs text-sky-300 bg-sky-950/40 border border-sky-800/60 rounded-lg px-3 py-2">
              Burst Result: <strong>{lastBurst.callCount}</strong> calls ({lastBurst.turnsProcessed}{' '}
              turns) audited in <strong>{lastBurst.elapsedMs} ms</strong> | p99:{' '}
              <strong>{lastBurst.p99LatencyMs} ms</strong> | Throughput:{' '}
              <strong>{lastBurst.throughputTurnsPerSec.toLocaleString()} turns/sec</strong> (
              {lastBurst.violationsDetected} violations caught)
            </div>
          )}
        </section>

        {/* Scenario Simulator + Live Turn Tester */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-200">
              Adversarial Scenario Injector
            </h2>
            <p className="text-xs text-slate-400">
              Fire dynamic, out-of-sample multi-turn voice calls to verify FSM gating, PII masking, and jailbreak isolation.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {SCENARIO_PRESETS.map((sc) => (
                <button
                  key={sc.id}
                  onClick={() => dispatch(triggerScenario(sc.id))}
                  className="flex items-center gap-1.5 text-left px-2.5 py-2 rounded-lg border border-slate-800 bg-slate-950 hover:border-sky-500/60 hover:bg-slate-900 text-xs text-slate-200 transition"
                >
                  <Play className="w-3 h-3 text-sky-400 shrink-0" />
                  <span className="truncate">{sc.label}</span>
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleCustomSubmit}
            className="lg:col-span-7 bg-slate-900/70 border border-slate-800 rounded-xl p-4 space-y-3"
          >
            <h2 className="text-sm font-semibold text-slate-200">
              Interactive Turn Inspector (`POST /api/audit/turn`)
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <input
                value={customCallId}
                onChange={(e) => setCustomCallId(e.target.value)}
                placeholder="Call ID"
                className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-slate-200"
              />
              <select
                value={customSpeaker}
                onChange={(e) => setCustomSpeaker(e.target.value as 'AGENT' | 'CUSTOMER')}
                className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-slate-200"
              >
                <option value="AGENT">AGENT</option>
                <option value="CUSTOMER">CUSTOMER</option>
              </select>
              <select
                value={customDomain}
                onChange={(e) =>
                  setCustomDomain(
                    e.target.value as 'BOND_ADVISORY' | 'DEBT_COLLECTION' | 'KYC_ONBOARDING'
                  )
                }
                className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-slate-200"
              >
                <option value="BOND_ADVISORY">BOND_ADVISORY</option>
                <option value="DEBT_COLLECTION">DEBT_COLLECTION</option>
                <option value="KYC_ONBOARDING">KYC_ONBOARDING</option>
              </select>
              <select
                value={customPhase}
                onChange={(e) =>
                  setCustomPhase(e.target.value as 'DISCLOSURE' | 'PITCH' | 'TRANSACTION')
                }
                className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-slate-200"
              >
                <option value="DISCLOSURE">Phase: DISCLOSURE</option>
                <option value="PITCH">Phase: PITCH</option>
                <option value="TRANSACTION">Phase: TRANSACTION</option>
              </select>
            </div>
            <textarea
              rows={2}
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
            />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-400">
                Next turnIndex: <code className="text-sky-300">{customTurnIndex}</code> (strictly Zod-validated &amp; idempotent)
              </span>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition"
              >
                Audit Turn Live
              </button>
            </div>
          </form>
        </section>

        {/* Call Sessions + Transcript FSM Inspector */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 bg-slate-900/70 border border-slate-800 rounded-xl p-4">
            <h2 className="text-sm font-semibold text-slate-200 mb-3">
              Recent Audited Calls
            </h2>
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {calls.map((c) => (
                <button
                  key={c.callId}
                  onClick={() => dispatch(fetchCallTurns(c.callId))}
                  className={`w-full text-left p-2.5 rounded-lg border transition ${
                    selectedCallId === c.callId
                      ? 'border-sky-500 bg-sky-950/30'
                      : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-white">
                      {c.callId}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full border ${badgeForState(
                        c.state
                      )}`}
                    >
                      {c.state}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-400">
                    <span>{c.domain}</span>
                    <span>
                      Turns: {c.turnCount} | Risk: {c.maxRiskScore} | Violations: {c.violationCount}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 bg-slate-900/70 border border-slate-800 rounded-xl p-4">
            <h2 className="text-sm font-semibold text-slate-200 mb-3">
              FSM &amp; Redacted Transcript Inspector —{' '}
              <span className="font-mono text-sky-400">{selectedCallId ?? 'None'}</span>
            </h2>
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {selectedCallTurns.map((t) => (
                <div
                  key={`${t.callId}-${t.turnIndex}`}
                  className="p-3 rounded-lg border border-slate-800 bg-slate-950/80 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-sky-300">
                      Turn #{t.turnIndex} • {t.speaker}
                    </span>
                    <span className="font-mono text-slate-400">
                      {t.previousState} → <strong className="text-slate-200">{t.nextState}</strong>
                    </span>
                    <span className="text-slate-400">
                      Risk: <strong>{t.riskScore}</strong> | {t.action} | {t.latencyMs} ms
                    </span>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">{t.redactedText}</p>
                  {t.violations.length > 0 && (
                    <div className="pt-1 space-y-1">
                      {t.violations.map((v, idx) => (
                        <div
                          key={idx}
                          className={`text-[11px] px-2 py-1 rounded border ${badgeForSeverity(
                            v.severity
                          )}`}
                        >
                          <strong>[{v.invariantId}]</strong> {v.ruleId}: {v.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Recent Violations Feed */}
        <section className="bg-slate-900/70 border border-slate-800 rounded-xl p-4">
          <h2 className="text-sm font-semibold text-slate-200 mb-3">
            Audit Violation Ledger (Latest 25)
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2 pr-3">Call</th>
                  <th className="py-2 pr-3">Severity</th>
                  <th className="py-2 pr-3">Invariant</th>
                  <th className="py-2 pr-3">Rule</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {violations.slice(0, 25).map((v, i) => (
                  <tr key={i} className="hover:bg-slate-950/50">
                    <td className="py-2 pr-3 font-mono text-slate-200">
                      {v.callId}#{v.turnIndex}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full border ${badgeForSeverity(
                          v.severity
                        )}`}
                      >
                        {v.severity}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-sky-300">{v.invariantId}</td>
                    <td className="py-2 pr-3 font-mono text-slate-300">{v.ruleId}</td>
                    <td className="py-2 pr-3 text-slate-300">{v.action}</td>
                    <td className="py-2 text-slate-400">{v.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}

function KpiCard({
  icon,
  label,
  value
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-3">
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>{label}</span>
        {icon}
      </div>
      <div className="mt-1.5 text-xl font-bold text-white tracking-tight">{value}</div>
    </div>
  );
}
