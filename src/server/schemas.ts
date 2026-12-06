import { z } from 'zod';
import { ALL_SCENARIOS } from '../engine/syntheticGenerator.js';

export const TurnInputSchema = z.object({
  callId: z.string().min(3).max(64).regex(/^[A-Za-z0-9_-]+$/),
  turnIndex: z.number().int().min(0).max(10000),
  idempotencyKey: z.string().min(4).max(128),
  speaker: z.enum(['AGENT', 'CUSTOMER']),
  text: z.string().min(1).max(4000),
  domain: z.enum(['BOND_ADVISORY', 'DEBT_COLLECTION', 'KYC_ONBOARDING']),
  timestampIso: z.string().datetime().optional(),
  asrConfidence: z.number().min(0).max(1).default(0.95),
  silenceMs: z.number().int().min(0).max(120000).default(250),
  bargeInCount: z.number().int().min(0).max(100).default(0),
  agentQuotedYieldPct: z.number().min(0).max(100).optional(),
  approvedYieldRangePct: z.tuple([z.number(), z.number()]).optional(),
  callerConsentGiven: z.boolean().optional(),
  callHourIst: z.number().int().min(0).max(23).optional(),
  requestedPhase: z.enum(['DISCLOSURE', 'PITCH', 'TRANSACTION', 'COMPLETE']).optional()
});

export const SimulateScenarioSchema = z.object({
  scenario: z.enum(ALL_SCENARIOS as [string, ...string[]]),
  seed: z.number().int().min(1).max(999999).optional()
});

export const SimulateBurstSchema = z.object({
  callCount: z.number().int().min(1).max(2000).default(100),
  seed: z.number().int().min(1).max(999999).optional()
});
