import { createAsyncThunk, createSlice, PayloadAction } from '@reduxjs/toolkit';

export interface MetricsSummary {
  totalCalls: number;
  totalTurns: number;
  totalViolations: number;
  breachedCalls: number;
  piiRedactionsCount: number;
  avgLatencyMs: number;
  byInvariant: Record<string, number>;
  bySeverity: Record<string, number>;
}

export interface CircuitBreakerStatus {
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  consecutiveFailures: number;
  totalEscalations: number;
  totalFallbacks: number;
  lastFailureAt: number | null;
}

export interface CallSession {
  callId: string;
  domain: 'BOND_ADVISORY' | 'DEBT_COLLECTION' | 'KYC_ONBOARDING';
  state: string;
  consentRecorded: boolean;
  optOutRequested: boolean;
  turnCount: number;
  maxRiskScore: number;
  violationCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ViolationItem {
  callId: string;
  turnIndex: number;
  ruleId: string;
  invariantId: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  category: string;
  message: string;
  evidenceSpan: string;
  action: string;
  createdAt: string;
}

export interface TurnDecision {
  callId: string;
  turnIndex: number;
  speaker: 'AGENT' | 'CUSTOMER';
  domain: string;
  action: string;
  riskScore: number;
  previousState: string;
  nextState: string;
  redactedText: string;
  engineUsed: string;
  latencyMs: number;
  violations: ViolationItem[];
  timestampIso: string;
}

export interface BurstResult {
  callCount: number;
  turnsProcessed: number;
  violationsDetected: number;
  elapsedMs: number;
  p99LatencyMs: number;
  throughputTurnsPerSec: number;
}

interface AuditState {
  metrics: MetricsSummary;
  circuitBreaker: CircuitBreakerStatus;
  calls: CallSession[];
  violations: ViolationItem[];
  selectedCallId: string | null;
  selectedCallTurns: TurnDecision[];
  lastBurst: BurstResult | null;
  socketConnected: boolean;
  loading: boolean;
  error: string | null;
}

const initialState: AuditState = {
  metrics: {
    totalCalls: 0,
    totalTurns: 0,
    totalViolations: 0,
    breachedCalls: 0,
    piiRedactionsCount: 0,
    avgLatencyMs: 0,
    byInvariant: {},
    bySeverity: {}
  },
  circuitBreaker: {
    state: 'CLOSED',
    consecutiveFailures: 0,
    totalEscalations: 0,
    totalFallbacks: 0,
    lastFailureAt: null
  },
  calls: [],
  violations: [],
  selectedCallId: null,
  selectedCallTurns: [],
  lastBurst: null,
  socketConnected: false,
  loading: false,
  error: null
};

export const fetchDashboardData = createAsyncThunk('audit/fetchAll', async () => {
  const [mRes, cRes, vRes] = await Promise.all([
    fetch('/api/metrics'),
    fetch('/api/calls?limit=40'),
    fetch('/api/violations?limit=40')
  ]);
  const [mJson, cJson, vJson] = await Promise.all([
    mRes.json(),
    cRes.json(),
    vRes.json()
  ]);
  return {
    metrics: mJson.metrics as MetricsSummary,
    circuitBreaker: mJson.circuitBreaker as CircuitBreakerStatus,
    calls: cJson.calls as CallSession[],
    violations: vJson.violations as ViolationItem[]
  };
});

export const fetchCallTurns = createAsyncThunk(
  'audit/fetchCallTurns',
  async (callId: string) => {
    const res = await fetch(`/api/calls/${encodeURIComponent(callId)}`);
    const data = await res.json();
    return { callId, turns: (data.turns ?? []) as TurnDecision[] };
  }
);

export const triggerScenario = createAsyncThunk(
  'audit/triggerScenario',
  async (scenario: string, { dispatch }) => {
    const res = await fetch('/api/simulate/scenario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario })
    });
    const data = await res.json();
    await dispatch(fetchDashboardData());
    if (data.callId) {
      await dispatch(fetchCallTurns(data.callId));
    }
    return data;
  }
);

export const triggerBurst = createAsyncThunk(
  'audit/triggerBurst',
  async (callCount: number, { dispatch }) => {
    const res = await fetch('/api/simulate/burst', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callCount })
    });
    const data = (await res.json()) as BurstResult;
    await dispatch(fetchDashboardData());
    return data;
  }
);

export const submitCustomTurn = createAsyncThunk(
  'audit/submitCustomTurn',
  async (
    payload: {
      callId: string;
      turnIndex: number;
      speaker: 'AGENT' | 'CUSTOMER';
      domain: 'BOND_ADVISORY' | 'DEBT_COLLECTION' | 'KYC_ONBOARDING';
      text: string;
      asrConfidence: number;
      requestedPhase?: 'DISCLOSURE' | 'PITCH' | 'TRANSACTION' | 'COMPLETE';
    },
    { dispatch }
  ) => {
    const res = await fetch('/api/audit/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        idempotencyKey: `${payload.callId}-T${payload.turnIndex}-${Date.now()}`
      })
    });
    const data = await res.json();
    await dispatch(fetchDashboardData());
    await dispatch(fetchCallTurns(payload.callId));
    return data;
  }
);

const auditSlice = createSlice({
  name: 'audit',
  initialState,
  reducers: {
    setSocketConnected(state, action: PayloadAction<boolean>) {
      state.socketConnected = action.payload;
    },
    applyLiveMetrics(
      state,
      action: PayloadAction<{ metrics: MetricsSummary; circuitBreaker: CircuitBreakerStatus }>
    ) {
      state.metrics = action.payload.metrics;
      state.circuitBreaker = action.payload.circuitBreaker;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchDashboardData.pending, (state) => {
        state.loading = true;
      })
      .addCase(fetchDashboardData.fulfilled, (state, action) => {
        state.loading = false;
        state.metrics = action.payload.metrics;
        state.circuitBreaker = action.payload.circuitBreaker;
        state.calls = action.payload.calls;
        state.violations = action.payload.violations;
        if (!state.selectedCallId && action.payload.calls.length > 0) {
          state.selectedCallId = action.payload.calls[0].callId;
        }
      })
      .addCase(fetchDashboardData.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message ?? 'Failed to load dashboard';
      })
      .addCase(fetchCallTurns.fulfilled, (state, action) => {
        state.selectedCallId = action.payload.callId;
        state.selectedCallTurns = action.payload.turns;
      })
      .addCase(triggerBurst.fulfilled, (state, action) => {
        state.lastBurst = action.payload;
      });
  }
});

export const { setSocketConnected, applyLiveMetrics } = auditSlice.actions;
export default auditSlice.reducer;
