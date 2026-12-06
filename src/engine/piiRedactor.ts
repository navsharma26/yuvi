import { createHmac } from 'node:crypto';
import { PiiDetection } from './types.js';
import { normalizeSpokenDigitRuns } from './canonicalizer.js';

const REDACTION_SALT = process.env.PII_HMAC_SALT || 'yubi-sentinel-dev-salt-2026';

// Verhoeff tables for Indian Aadhaar 12-digit checksum validation
const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
];

const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]
];

export function isValidLuhn(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function isValidVerhoeff(digits: string): boolean {
  if (!/^\d{12}$/.test(digits)) return false;
  if (digits[0] === '0' || digits[0] === '1') return false;
  if (/^(\d)\1{11}$/.test(digits)) return false;
  let c = 0;
  for (let i = 0; i < digits.length; i += 1) {
    const d = digits.charCodeAt(digits.length - 1 - i) - 48;
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][d]];
  }
  return c === 0;
}

function fingerprintToken(type: PiiDetection['type'], rawValue: string): string {
  return createHmac('sha256', REDACTION_SALT)
    .update(`${type}:${rawValue}`)
    .digest('hex')
    .slice(0, 8);
}

interface CandidateMatch {
  type: PiiDetection['type'];
  start: number;
  end: number;
  canonicalValue: string;
}

function collectPiiMatches(text: string): CandidateMatch[] {
  const matches: CandidateMatch[] = [];

  // 1. Payment cards (13-19 digits, optionally grouped by spaces/hyphens, Luhn verified)
  const cardRegex = /\b(?:\d[\s-]?){12,18}\d\b/g;
  for (const m of text.matchAll(cardRegex)) {
    const digits = m[0].replace(/[\s-]/g, '');
    if (isValidLuhn(digits) && m.index !== undefined) {
      matches.push({
        type: 'CARD',
        start: m.index,
        end: m.index + m[0].length,
        canonicalValue: digits
      });
    }
  }

  // 2. Indian PAN (ABCDE1234F)
  const panRegex = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi;
  for (const m of text.matchAll(panRegex)) {
    if (m.index !== undefined) {
      matches.push({
        type: 'PAN',
        start: m.index,
        end: m.index + m[0].length,
        canonicalValue: m[0].toUpperCase()
      });
    }
  }

  // 3. Indian Aadhaar (12 digits, Verhoeff verified OR explicitly prefaced by aadhaar/uidai)
  const aadhaarRegex = /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g;
  const hasAadhaarContext = /\b(?:aadhaar|aadhar|uidai)\b/i.test(text);
  for (const m of text.matchAll(aadhaarRegex)) {
    const digits = m[0].replace(/[\s-]/g, '');
    if (m.index !== undefined && (isValidVerhoeff(digits) || hasAadhaarContext)) {
      matches.push({
        type: 'AADHAAR',
        start: m.index,
        end: m.index + m[0].length,
        canonicalValue: digits
      });
    }
  }

  // 4. Contextual CVV / OTP / PIN (capture only the sensitive secret digits)
  const secretRegex = /\b(?:cvv|cvc|otp|pin|passcode)\s*(?:is|:|=|-)?\s*(\d{3,6})\b/gi;
  for (const m of text.matchAll(secretRegex)) {
    if (m.index !== undefined && m[1]) {
      const numOffset = m[0].lastIndexOf(m[1]);
      const start = m.index + numOffset;
      matches.push({
        type: 'CVV_OTP',
        start,
        end: start + m[1].length,
        canonicalValue: m[1]
      });
    }
  }

  // 5. IFSC codes (e.g. HDFC0001234)
  const ifscRegex = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
  for (const m of text.matchAll(ifscRegex)) {
    if (m.index !== undefined) {
      matches.push({
        type: 'IFSC',
        start: m.index,
        end: m.index + m[0].length,
        canonicalValue: m[0]
      });
    }
  }

  // 6. Email addresses
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
  for (const m of text.matchAll(emailRegex)) {
    if (m.index !== undefined) {
      matches.push({
        type: 'EMAIL',
        start: m.index,
        end: m.index + m[0].length,
        canonicalValue: m[0].toLowerCase()
      });
    }
  }

  // 7. Indian Mobile numbers (+91 or 6-9 starting 10 digits)
  const phoneRegex = /(?:\+91[\s-]?)?\b[6-9]\d{9}\b/g;
  for (const m of text.matchAll(phoneRegex)) {
    if (m.index !== undefined) {
      matches.push({
        type: 'PHONE',
        start: m.index,
        end: m.index + m[0].length,
        canonicalValue: m[0].replace(/\D/g, '').slice(-10)
      });
    }
  }

  // Resolve overlapping matches deterministically: keep earliest start, longest span
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const nonOverlapping: CandidateMatch[] = [];
  let cursor = -1;
  for (const match of matches) {
    if (match.start >= cursor) {
      nonOverlapping.push(match);
      cursor = match.end;
    }
  }
  return nonOverlapping;
}

export interface RedactionResult {
  redactedText: string;
  detections: PiiDetection[];
}

/**
 * Redacts all sensitive PCI/PII tokens (including spoken digit runs) and replaces
 * them with deterministic salted HMAC fingerprints.
 */
export function redactPii(inputText: string): RedactionResult {
  const spokenNormalized = normalizeSpokenDigitRuns(inputText);
  const matches = collectPiiMatches(spokenNormalized);

  if (matches.length === 0) {
    return { redactedText: spokenNormalized, detections: [] };
  }

  let output = '';
  let lastIndex = 0;
  const detections: PiiDetection[] = [];

  for (const m of matches) {
    output += spokenNormalized.slice(lastIndex, m.start);
    const fingerprint = fingerprintToken(m.type, m.canonicalValue);
    const maskedToken = `[REDACTED:${m.type}:${fingerprint}]`;
    output += maskedToken;
    detections.push({
      type: m.type,
      fingerprint,
      maskedToken,
      start: m.start,
      end: m.end
    });
    lastIndex = m.end;
  }
  output += spokenNormalized.slice(lastIndex);

  return { redactedText: output, detections };
}

/**
 * Runtime post-condition verifier for INV-1 (Zero Unredacted PII Leakage).
 * Throws or returns failing detections if any raw PII remains in sanitized output.
 */
export function verifyZeroPiiLeak(sanitizedText: string): {
  clean: boolean;
  leaks: PiiDetection['type'][];
} {
  const remaining = collectPiiMatches(sanitizedText);
  return {
    clean: remaining.length === 0,
    leaks: remaining.map((r) => r.type)
  };
}
