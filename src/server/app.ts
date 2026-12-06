import path from 'node:path';
import { existsSync } from 'node:fs';
import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { VoiceSafetyEngine } from '../engine/auditEngine.js';
import {
  ALL_SCENARIOS,
  ScenarioType,
  createPrng,
  generateScenario
} from '../engine/syntheticGenerator.js';
import { Severity } from '../engine/types.js';
import { createRateLimiter, requireRole } from './middleware.js';
import {
  SimulateBurstSchema,
  SimulateScenarioSchema,
  TurnInputSchema
} from './schemas.js';

export function createApp(
  engine: VoiceSafetyEngine,
  io?: SocketIOServer
): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '512kb' }));
  app.use('/api', createRateLimiter(6000));

  const store = engine.getStore();

  const emitLiveUpdate = (decision?: unknown) => {
    if (!io) return;
    if (decision) {
      io.emit('audit:turn', decision);
    }
    io.emit('audit:metrics', {
      metrics: store.getMetricsSummary(),
      circuitBreaker: engine.getJudge().getStatus()
    });
  };

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'yubi-sentinel-voice-auditor',
      llmEscalationEnabled: Boolean(process.env.OPENAI_API_KEY),
      circuitBreaker: engine.getJudge().getStatus(),
      metrics: store.getMetricsSummary()
    });
  });

  app.get(
    '/api/metrics',
    requireRole(['AUDITOR', 'COMPLIANCE_ADMIN']),
    (_req: Request, res: Response) => {
      res.json({
        metrics: store.getMetricsSummary(),
        circuitBreaker: engine.getJudge().getStatus()
      });
    }
  );

  app.get(
    '/api/calls',
    requireRole(['AUDITOR', 'COMPLIANCE_ADMIN']),
    (req: Request, res: Response) => {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      res.json({ calls: store.listCalls(limit) });
    }
  );

  app.get(
    '/api/calls/:callId',
    requireRole(['AUDITOR', 'COMPLIANCE_ADMIN']),
    (req: Request, res: Response) => {
      const callId = String(req.params.callId);
      const turns = store.getCallTurns(callId);
      if (turns.length === 0) {
        res.status(404).json({ error: `Call ${callId} not found.` });
        return;
      }
      res.json({ callId, turns });
    }
  );

  app.get(
    '/api/violations',
    requireRole(['AUDITOR', 'COMPLIANCE_ADMIN']),
    (req: Request, res: Response) => {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const sev = req.query.severity as Severity | undefined;
      res.json({ violations: store.getRecentViolations(limit, sev) });
    }
  );

  app.post(
    '/api/audit/turn',
    requireRole(['VOICE_AGENT_INGEST', 'COMPLIANCE_ADMIN']),
    async (req: Request, res: Response) => {
      const parsed = TurnInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Schema validation failed',
          issues: parsed.error.issues
        });
        return;
      }

      const payload = {
        ...parsed.data,
        timestampIso: parsed.data.timestampIso ?? new Date().toISOString()
      };
      const decision = await engine.auditTurn(payload);
      emitLiveUpdate(decision);
      res.status(decision.isDuplicate ? 200 : 201).json(decision);
    }
  );

  app.post(
    '/api/simulate/scenario',
    requireRole(['COMPLIANCE_ADMIN']),
    async (req: Request, res: Response) => {
      const parsed = SimulateScenarioSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid scenario payload', issues: parsed.error.issues });
        return;
      }
      const seed = parsed.data.seed ?? Math.floor(Date.now() % 100000);
      const rng = createPrng(seed);
      const scenario = generateScenario(
        Math.floor(Date.now() % 900000) + 1000,
        parsed.data.scenario as ScenarioType,
        rng
      );

      const decisions = [];
      for (const turn of scenario.turns) {
        const decision = await engine.auditTurn(turn);
        decisions.push(decision);
        emitLiveUpdate(decision);
      }

      res.status(201).json({
        callId: scenario.callId,
        scenario: scenario.scenario,
        decisions
      });
    }
  );

  app.post(
    '/api/simulate/burst',
    requireRole(['COMPLIANCE_ADMIN']),
    (req: Request, res: Response) => {
      const parsed = SimulateBurstSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid burst payload', issues: parsed.error.issues });
        return;
      }

      const { callCount, seed } = parsed.data;
      const rng = createPrng(seed ?? (Date.now() & 0xfffffff));
      const baseIndex = Math.floor(Date.now() % 900000) + 10000;
      const startNs = process.hrtime.bigint();

      let turnsProcessed = 0;
      let violationsDetected = 0;
      const latencies: number[] = [];

      for (let i = 0; i < callCount; i += 1) {
        const scenarioType = ALL_SCENARIOS[Math.floor(rng() * ALL_SCENARIOS.length)];
        const sc = generateScenario(baseIndex + i, scenarioType, rng);
        for (const t of sc.turns) {
          const decision = engine.auditTurnSync(t);
          turnsProcessed += 1;
          violationsDetected += decision.violations.length;
          latencies.push(decision.latencyMs);
        }
      }

      const totalMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      latencies.sort((a, b) => a - b);
      const p99 = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.99))] ?? 0;
      const throughputTurnsPerSec = Math.round((turnsProcessed / Math.max(totalMs, 0.01)) * 1000);

      emitLiveUpdate();
      res.status(201).json({
        callCount,
        turnsProcessed,
        violationsDetected,
        elapsedMs: Number(totalMs.toFixed(2)),
        p99LatencyMs: Number(p99.toFixed(4)),
        throughputTurnsPerSec
      });
    }
  );

  // Serve built React frontend if present
  const clientDistDir = path.resolve(process.cwd(), 'dist/client');
  if (existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api')) {
        res.status(404).json({ error: 'API route not found' });
        return;
      }
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  return app;
}
