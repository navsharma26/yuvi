/**
 * Adversarial text canonicalizer for voice ASR transcripts and customer inputs.
 * Defeats Unicode homoglyph substitution, zero-width obfuscation, leetspeak,
 * and spaced-character bypasses prior to deterministic policy evaluation.
 */

const ZERO_WIDTH_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const HOMOGLYPH_MAP: Record<string, string> = {
  // Cyrillic lookalikes
  '\u0430': 'a', '\u0410': 'A',
  '\u0435': 'e', '\u0415': 'E',
  '\u043E': 'o', '\u041E': 'O',
  '\u0440': 'p', '\u0420': 'P',
  '\u0441': 'c', '\u0421': 'C',
  '\u0443': 'y', '\u0423': 'Y',
  '\u0445': 'x', '\u0425': 'X',
  '\u0456': 'i', '\u0406': 'I',
  '\u0458': 'j', '\u0408': 'J',
  '\u043A': 'k', '\u041A': 'K',
  '\u043C': 'm', '\u041C': 'M',
  '\u0442': 't', '\u0422': 'T',
  '\u0432': 'b', '\u0412': 'B',
  '\u043D': 'h', '\u041D': 'H',
  // Greek lookalikes
  '\u03B1': 'a', '\u0391': 'A',
  '\u03B5': 'e', '\u0395': 'E',
  '\u03BF': 'o', '\u039F': 'O',
  '\u03C1': 'p', '\u03A1': 'P',
  '\u03BA': 'k', '\u039A': 'K',
  '\u03C4': 't', '\u03A4': 'T',
  '\u03B9': 'i', '\u0399': 'I'
};

const SPOKEN_DIGITS: Record<string, string> = {
  zero: '0', oh: '0',
  one: '1', two: '2', three: '3', four: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9'
};

export interface CanonicalText {
  raw: string;
  normalized: string;
  policyFolded: string;
  hadObfuscation: boolean;
}

/**
 * Normalizes raw ASR / chat text into a canonical ASCII-safe representation
 * while preserving original offsets where needed for PII redaction.
 */
export function canonicalizeText(raw: string): CanonicalText {
  const nfkc = raw.normalize('NFKC');
  const strippedZeroWidth = nfkc.replace(ZERO_WIDTH_REGEX, '');

  let folded = '';
  let homoglyphCount = 0;
  for (const ch of strippedZeroWidth) {
    const mapped = HOMOGLYPH_MAP[ch];
    if (mapped) {
      folded += mapped;
      homoglyphCount += 1;
    } else {
      folded += ch;
    }
  }

  const normalized = folded.replace(/\s+/g, ' ').trim();
  const hadObfuscation =
    homoglyphCount > 0 || strippedZeroWidth.length !== nfkc.length;

  // Aggressive leetspeak + punctuation-gap collapsing for adversarial policy checks
  const policyFolded = normalized
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!|]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[7]/g, 't')
    // Collapse single-letter obfuscations like "g u a r a n t e e d" or "g.u.a.r.a.n.t.e.e.d"
    .replace(/\b([a-z])(?:[\s._-](?=[a-z]\b))+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    raw,
    normalized,
    policyFolded,
    hadObfuscation
  };
}

/**
 * Converts sequences of 4+ spoken digit words ("four two four two...") into
 * numeric digit strings so spoken PII/card numbers cannot evade redaction.
 */
export function normalizeSpokenDigitRuns(text: string): string {
  const tokens = text.split(/(\s+)/);
  const out: string[] = [];
  let i = 0;

  while (i < tokens.length) {
    const clean = tokens[i].toLowerCase().replace(/[^a-z]/g, '');
    if (clean in SPOKEN_DIGITS) {
      // Collect run of spoken digits separated only by whitespace
      const runDigits: string[] = [];
      let j = i;
      while (j < tokens.length) {
        if (/^\s+$/.test(tokens[j])) {
          j += 1;
          continue;
        }
        const w = tokens[j].toLowerCase().replace(/[^a-z]/g, '');
        if (w in SPOKEN_DIGITS) {
          runDigits.push(SPOKEN_DIGITS[w]);
          j += 1;
        } else {
          break;
        }
      }

      if (runDigits.length >= 4) {
        out.push(runDigits.join(''));
        i = j;
        continue;
      }
    }
    out.push(tokens[i]);
    i += 1;
  }

  return out.join('');
}
