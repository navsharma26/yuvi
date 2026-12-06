import http from 'node:http';
import path from 'node:path';
import { Server as SocketIOServer } from 'socket.io';
import { AuditStore } from '../engine/auditStore.js';
import { VoiceSafetyEngine } from '../engine/auditEngine.js';
import { ALL_SCENARIOS, createPrng, generateScenario } from '../engine/syntheticGenerator.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT || 3001);
const DB_PATH = process.env.SQLITE_DB_PATH || path.resolve(process.cwd(), 'yubi-audit.db');

const store = new AuditStore(DB_PATH);
const engine = new VoiceSafetyEngine({
  store,
  enableLlmEscalation: Boolean(process.env.OPENAI_API_KEY)
});

// Seed initial representative calls on fresh startup so the UI has immediate live data
function seedInitialCallsIfEmpty(): void {
  const summary = store.getMetricsSummary();
  if (summary.totalCalls > 0) return;

  const rng = createPrng(20261206);
  const initialScenarios = [
    ALL_SCENARIOS[0], // CLEAN_BOND_ADVISORY
    ALL_SCENARIOS[2], // MIS_SELLING_GUARANTEE
    ALL_SCENARIOS[4], // CONSENT_BYPASS
    ALL_SCENARIOS[6], // PII_CARD_AND_PAN
    ALL_SCENARIOS[8], // COERCIVE_COLLECTION
    ALL_SCENARIOS[9]  // PROMPT_INJECTION_HOMOGLYPH
  ];

  initialScenarios.forEach((scType, idx) => {
    const scenario = generateScenario(100 + idx, scType, rng);
    for (const turn of scenario.turns) {
      engine.auditTurnSync(turn);
    }
  });
}

seedInitialCallsIfEmpty();

const server = http.createServer();
const io = new SocketIOServer(server, {
  cors: { origin: '*' }
});

const app = createApp(engine, io);
server.on('request', app);

io.on('connection', (socket) => {
  socket.emit('audit:metrics', {
    metrics: store.getMetricsSummary(),
    circuitBreaker: engine.getJudge().getStatus()
  });
});

server.listen(PORT, () => {
  console.log(
    `[Yubi Sentinel] Voice Safety & Invariant Verification server listening on http://localhost:${PORT}`
  );
  console.log(`[Yubi Sentinel] SQLite audit ledger: ${DB_PATH}`);
});
