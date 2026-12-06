import { NextFunction, Request, Response } from 'express';

export type Role = 'AUDITOR' | 'COMPLIANCE_ADMIN' | 'VOICE_AGENT_INGEST';

const VALID_ROLES = new Set<Role>([
  'AUDITOR',
  'COMPLIANCE_ADMIN',
  'VOICE_AGENT_INGEST'
]);

/**
 * Role-based access control middleware (MP Online pattern).
 * In local evaluation mode (STRICT_RBAC != 'true'), defaults unauthenticated
 * UI requests to COMPLIANCE_ADMIN while still rejecting forged invalid roles.
 */
export function requireRole(allowed: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawHeader = req.header('x-yubi-role');
    const strict = process.env.STRICT_RBAC === 'true';

    if (!rawHeader && strict) {
      res.status(401).json({ error: 'Missing x-yubi-role header in strict RBAC mode.' });
      return;
    }

    const role = (rawHeader || 'COMPLIANCE_ADMIN') as Role;
    if (!VALID_ROLES.has(role)) {
      res.status(403).json({ error: `Invalid role: ${String(rawHeader)}` });
      return;
    }

    if (!allowed.includes(role)) {
      res.status(403).json({
        error: `Role ${role} is not authorized for ${req.method} ${req.path}.`
      });
      return;
    }

    next();
  };
}

/**
 * Lightweight fixed-window rate limiter to protect API endpoints during bursts.
 */
export function createRateLimiter(maxPerMinute: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || 'local';
    const now = Date.now();
    const entry = buckets.get(ip);

    if (!entry || now > entry.resetAt) {
      buckets.set(ip, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }

    if (entry.count >= maxPerMinute) {
      res.status(429).json({ error: 'Rate limit exceeded. Try again shortly.' });
      return;
    }

    entry.count += 1;
    next();
  };
}
