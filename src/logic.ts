export type PointStatus = 'confirmed' | 'unclear' | 'missing';
export type PointDecision = 'active' | 'later' | 'blocked' | 'rejected';
export type QuestionState = 'not_asked' | 'asked' | 'answered';
export type QuestionGroup = 'scope' | 'deadline_budget' | 'design';

export const CHECKLIST_CATEGORIES = [
  'pages',
  'features',
  'content',
  'deadline',
  'budget',
  'hosting',
  'revisions',
  'definition of done',
] as const;

export type ChecklistCategory = (typeof CHECKLIST_CATEGORIES)[number];

export interface TextSpan {
  start: number;
  end: number;
  quote: string;
}

export interface BriefPoint {
  id: string;
  category: ChecklistCategory;
  label: string;
  value: string;
  quote: string;
  secondaryQuote?: string;
  spans: TextSpan[];
  status: PointStatus;
  decision?: PointDecision;
  fromReply?: boolean;
  reason?: string;
  isManualOverride?: boolean;
}

export interface ExtractedPoint {
  id: string;
  category: ChecklistCategory;
  text: string;
  status: PointStatus;
  quote: string;
}

export interface ClientQuestion {
  id: string;
  pointId: string;
  group: QuestionGroup;
  question: string;
  state: QuestionState;
  answer: string;
}

export interface BriefDraft {
  rawText: string;
  lastAnalyzedText: string;
  hideNames: string;
  myNotes: string;
  customBriefText?: string;
  points: BriefPoint[];
  questions: ClientQuestion[];
}

export interface BriefVersion {
  id: string;
  createdAt: string;
  label: string;
  draft: BriefDraft;
}

export interface ProgressCounts {
  confirmed: number;
  unclear: number;
  missing: number;
  total: number;
}

export interface MaskSegment {
  origStart: number;
  origEnd: number;
  maskedStart: number;
  maskedEnd: number;
  original: string;
  masked: string;
}

export interface MaskResult {
  masked: string;
  tokens: Record<string, string>;
  segments: MaskSegment[];
  counts: {
    phones: number;
    emails: number;
    names: number;
  };
}

export interface ChatSeparationResult {
  clientText: string;
  freelancerLines: string[];
  hasChatLabels: boolean;
}

export interface PreparedPayload {
  clientText: string;
  freelancerLines: string[];
  hasChatLabels: boolean;
  maskedText: string;
  tokens: Record<string, string>;
  segments: MaskSegment[];
  counts: {
    phones: number;
    emails: number;
    names: number;
  };
}

export interface BriefBuckets {
  safeToStart: BriefPoint[];
  later: BriefPoint[];
  waitingOnAnswer: BriefPoint[];
  blocked: BriefPoint[];
  rejected: BriefPoint[];
}

export interface StorageResult<T = void> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface DiffEntry {
  key: string;
  label: string;
  category: ChecklistCategory;
  before?: BriefPoint;
  after?: BriefPoint;
  kind: 'added' | 'edited' | 'removed' | 'contradicted';
}

export interface VersionDiff {
  added: DiffEntry[];
  edited: DiffEntry[];
  removed: DiffEntry[];
  contradicted: DiffEntry[];
  criticalChanges: ChecklistCategory[];
}

const DRAFT_STORAGE_KEY = 'briefready:draft:v1';
const VERSIONS_STORAGE_KEY = 'briefready:versions:v1';

export const UNKNOWN_VALUE = 'To be confirmed';
export const MAX_CLIENT_CHARS = 12000;
export const MAX_QUESTIONS = 7;
export const VAGUE_WORDS = ['modern', 'simple', 'ASAP', 'quickly'] as const;

const CATEGORY_LABELS: Record<ChecklistCategory, string> = {
  pages: 'Pages',
  features: 'Features',
  content: 'Content',
  deadline: 'Deadline',
  budget: 'Budget',
  hosting: 'Hosting',
  revisions: 'Revisions',
  'definition of done': 'Definition of done',
};

export const SAMPLE_CLIENT_MESSAGE = `Hi! We're a small architecture & interior studio in Portland (Alder & Stone) and our current site feels stuck in 2018. We need a modern, fresh website before our autumn exhibition opens on October 12.

Mainly we want prospective residential clients to see our recent renovations and book an initial 30-minute consultation. A clean portfolio with before-and-after photos is a must, plus a simple About page and a Contact page with a short inquiry form.

Someone on our team mentioned maybe having a client portal or blog later, not sure if that's needed right away. We have a logo and some project photos, though half the copy still needs writing. Reach me at maya@alderstone.example or 503-555-0194. Let us know what you think!`;

const SPEAKER_LABEL_RE =
  /\b(client|customer|prospect|lead|buyer|freelancer|dev|developer|designer|agency|studio|me|you)\s*:\s*/gi;
const CLIENT_SPEAKERS = new Set(['client', 'customer', 'prospect', 'lead', 'buyer']);

/**
 * Separates client lines from freelancer/dev lines in pasted chat transcripts,
 * including when speaker labels appear mid-line.
 */
export function separateChatLines(rawText: string): ChatSeparationResult {
  const matches = Array.from(rawText.matchAll(SPEAKER_LABEL_RE));
  if (matches.length === 0) {
    return {
      clientText: rawText,
      freelancerLines: [],
      hasChatLabels: false,
    };
  }

  const clientSegments: string[] = [];
  const freelancerLines: string[] = [];

  const leading = rawText.slice(0, matches[0].index ?? 0).trim();
  if (leading) {
    clientSegments.push(leading);
  }

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const speaker = m[1].toLowerCase();
    const contentStart = (m.index ?? 0) + m[0].length;
    const contentEnd = i + 1 < matches.length ? (matches[i + 1].index ?? rawText.length) : rawText.length;
    const segment = rawText.slice(contentStart, contentEnd).trim();
    if (!segment) continue;

    if (CLIENT_SPEAKERS.has(speaker)) {
      clientSegments.push(segment);
    } else {
      freelancerLines.push(segment);
    }
  }

  return {
    clientText: clientSegments.join('\n'),
    freelancerLines,
    hasChatLabels: true,
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Parses comma- or newline-separated names from the "Hide these names" box.
 */
export function parseHiddenNames(input: string): string[] {
  return Array.from(
    new Set(
      input
        .split(/[,\n]+/)
        .map((name) => name.trim())
        .filter((name) => name.length > 0)
    )
  ).sort((a, b) => b.length - a.length);
}

/**
 * Masks emails, phone numbers, and user-specified names while tracking exact
 * character position mappings between original and masked text.
 */
export function maskSensitiveText(
  text: string,
  namesToHide: string[] = []
): MaskResult {
  interface Replacement {
    start: number;
    end: number;
    original: string;
    token: string;
  }

  const replacements: Replacement[] = [];
  const tokens: Record<string, string> = {};
  let emailCount = 0;
  let phoneCount = 0;
  let nameCount = 0;

  const overlaps = (start: number, end: number) =>
    replacements.some((r) => start < r.end && end > r.start);

  const emailRe = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  for (const match of text.matchAll(emailRe)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (!overlaps(start, end)) {
      emailCount += 1;
      const token = `[EMAIL_${emailCount}]`;
      tokens[token] = match[0];
      replacements.push({ start, end, original: match[0], token });
    }
  }

  const fullPhoneRe =
    /(?<![\d$€£.,-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)[\s.-]?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?![\d,-]|\.\d)/g;
  const shortPhoneRe = /(?<![\d$€£.,-])\d{3}[\s.-]\d{4}(?![\d,-]|\.\d)/g;

  for (const re of [fullPhoneRe, shortPhoneRe]) {
    for (const match of text.matchAll(re)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (!overlaps(start, end)) {
        phoneCount += 1;
        const token = `[PHONE_${phoneCount}]`;
        tokens[token] = match[0];
        replacements.push({ start, end, original: match[0], token });
      }
    }
  }

  for (const name of namesToHide) {
    const nameRe = new RegExp(`\\b${escapeRegex(name)}\\b`, 'gi');
    let tokenForName: string | null = null;
    for (const match of text.matchAll(nameRe)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (!overlaps(start, end)) {
        if (!tokenForName) {
          nameCount += 1;
          tokenForName = `[NAME_${nameCount}]`;
          tokens[tokenForName] = match[0];
        }
        replacements.push({ start, end, original: match[0], token: tokenForName });
      }
    }
  }

  replacements.sort((a, b) => a.start - b.start);

  let masked = '';
  let origCursor = 0;
  let maskedCursor = 0;
  const segments: MaskSegment[] = [];

  for (const rep of replacements) {
    if (rep.start > origCursor) {
      const plain = text.slice(origCursor, rep.start);
      segments.push({
        origStart: origCursor,
        origEnd: rep.start,
        maskedStart: maskedCursor,
        maskedEnd: maskedCursor + plain.length,
        original: plain,
        masked: plain,
      });
      masked += plain;
      maskedCursor += plain.length;
    }

    segments.push({
      origStart: rep.start,
      origEnd: rep.end,
      maskedStart: maskedCursor,
      maskedEnd: maskedCursor + rep.token.length,
      original: rep.original,
      masked: rep.token,
    });
    masked += rep.token;
    maskedCursor += rep.token.length;
    origCursor = rep.end;
  }

  if (origCursor < text.length) {
    const tail = text.slice(origCursor);
    segments.push({
      origStart: origCursor,
      origEnd: text.length,
      maskedStart: maskedCursor,
      maskedEnd: maskedCursor + tail.length,
      original: tail,
      masked: tail,
    });
    masked += tail;
  }

  return {
    masked,
    tokens,
    segments,
    counts: {
      phones: phoneCount,
      emails: emailCount,
      names: nameCount,
    },
  };
}

/**
 * Restores masked placeholders back to original values locally.
 */
export function unmaskText(text: string, tokens: Record<string, string>): string {
  let result = text;
  for (const [token, original] of Object.entries(tokens)) {
    result = result.split(token).join(original);
  }
  return result;
}

/**
 * Verifies a quote as an exact substring of maskedText and maps its character
 * range back to the original clientText.
 */
export function mapMaskedQuoteToOriginal(
  maskedText: string,
  segments: MaskSegment[],
  clientText: string,
  maskedQuote: string
): TextSpan | null {
  if (!maskedQuote.trim()) return null;
  const maskedStart = maskedText.indexOf(maskedQuote);
  if (maskedStart === -1) return null;
  const maskedEnd = maskedStart + maskedQuote.length;

  let origStart: number | null = null;
  let origEnd: number | null = null;

  for (const seg of segments) {
    if (seg.maskedEnd <= maskedStart || seg.maskedStart >= maskedEnd) {
      continue;
    }
    const isToken = seg.original !== seg.masked;
    const localStart = isToken
      ? seg.origStart
      : seg.origStart + Math.max(0, maskedStart - seg.maskedStart);
    const localEnd = isToken
      ? seg.origEnd
      : seg.origStart + Math.min(seg.masked.length, maskedEnd - seg.maskedStart);

    if (origStart === null || localStart < origStart) origStart = localStart;
    if (origEnd === null || localEnd > origEnd) origEnd = localEnd;
  }

  if (origStart === null || origEnd === null || origEnd <= origStart) {
    return null;
  }

  return {
    start: origStart,
    end: origEnd,
    quote: clientText.slice(origStart, origEnd),
  };
}

/**
 * Builds the exact masked client-only payload for preview and API submission.
 */
export function preparePayloadForApi(rawText: string, hideNames: string): PreparedPayload {
  const { clientText, freelancerLines, hasChatLabels } = separateChatLines(rawText);
  const names = parseHiddenNames(hideNames);
  const { masked, tokens, segments, counts } = maskSensitiveText(clientText, names);

  return {
    clientText,
    freelancerLines,
    hasChatLabels,
    maskedText: masked,
    tokens,
    segments,
    counts,
  };
}

/**
 * Validates raw JSON from the LLM against the strict schema before rendering.
 */
export function validateExtractedJson(data: unknown): ExtractedPoint[] | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as { points?: unknown };
  if (!Array.isArray(obj.points)) return null;

  const validPoints: ExtractedPoint[] = [];
  for (const item of obj.points) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.id !== 'string' ||
      typeof rec.category !== 'string' ||
      typeof rec.text !== 'string' ||
      typeof rec.quote !== 'string' ||
      (rec.status !== 'confirmed' && rec.status !== 'unclear' && rec.status !== 'missing')
    ) {
      return null;
    }

    const normalizedCat = rec.category.toLowerCase() as ChecklistCategory;
    if (!CHECKLIST_CATEGORIES.includes(normalizedCat)) {
      return null;
    }

    validPoints.push({
      id: rec.id,
      category: normalizedCat,
      text: rec.text,
      status: rec.status,
      quote: rec.quote,
    });
  }

  return validPoints;
}

const PARTIAL_OR_PENDING_RE =
  /\b(?:mostly\s+(?:ready|done|finished|complete|written)|still\s+(?:designing|writing|working|deciding|figuring|waiting|building|unfinished|pending|in\s+progress|needs)|(?:half|partly|partially)\s+(?:ready|done|finished|complete|written)|work\s+in\s+progress|in\s+progress|not\s+ready\s+yet|not\s+yet\s+ready|pending|tbd|to\s+be\s+decided|to\s+be\s+delivered|needs\s+writing|not\s+finalized|not\s+confirmed)\b/i;

const MASK_TOKEN_RE = /^\[(?:PHONE|EMAIL|NAME)_\d+\]$/;
const BRACKET_PLACEHOLDER_RE = /\[[^\[\]\n]{1,40}\]/g;

/**
 * Detects unfilled bracket placeholders like [number] or [date],
 * ignoring browser-masking tokens ([PHONE_1], [EMAIL_1], [NAME_1]).
 */
export function findUnfilledPlaceholder(text: string): string | null {
  for (const match of text.matchAll(BRACKET_PLACEHOLDER_RE)) {
    if (!MASK_TOKEN_RE.test(match[0])) {
      return match[0];
    }
  }
  return null;
}

/**
 * Detects partial or pending status phrases (e.g. "mostly ready", "still designing", "to be delivered").
 */
export function findPartialOrPendingPhrase(text: string): string | null {
  const match = text.match(PARTIAL_OR_PENDING_RE);
  return match ? match[0] : null;
}

/**
 * Detects vague words (modern, simple, ASAP, quickly) in a text snippet.
 */
export function findVagueWords(text: string): string[] {
  const found: string[] = [];
  for (const word of VAGUE_WORDS) {
    const re = new RegExp(`\\b${escapeRegex(word)}\\b`, 'i');
    if (re.test(text)) {
      found.push(word);
    }
  }
  return found;
}

interface ContradictionMatch {
  category: ChecklistCategory;
  phraseA: string;
  phraseB: string;
  reason: string;
}

const CONTRADICTION_RULES: Array<{
  category: ChecklistCategory;
  patternA: RegExp;
  patternB: RegExp;
  reason: string;
}> = [
  {
    category: 'features',
    patternA: /\bno\s+(?:blog|portal|login|e-?commerce|cms)\b[^.!?\n]*/i,
    patternB: /\b(?:maybe|also|with|need|want)\s+(?:a\s+)?(?:client\s+portal|blog|login|e-?commerce|cms)\b[^.!?\n]*/i,
    reason: 'Contradictory feature statements found in the client message.',
  },
  {
    category: 'deadline',
    patternA: /\b(?:asap|urgent|immediately|this week)\b[^.!?\n]*/i,
    patternB: /\b(?:no rush|whenever|next year|flexible timeline)\b[^.!?\n]*/i,
    reason: 'Contradictory timeline cues found in the client message.',
  },
  {
    category: 'budget',
    patternA: /\b(?:no budget|budget is tight|free|low cost)\b[^.!?\n]*/i,
    patternB: /\b(?:\$\d[\d,]*|custom\s+platform|full\s+rebuild)\b[^.!?\n]*/i,
    reason: 'Contradictory budget expectations found in the client message.',
  },
  {
    category: 'pages',
    patternA: /\b(?:one[- ]page|single[- ]page|just one page)\b[^.!?\n]*/i,
    patternB: /\b(?:multiple pages|about page|contact page|portfolio|blog)\b[^.!?\n]*/i,
    reason: 'Contradictory page count statements found in the client message.',
  },
];

/**
 * Detects contradictions in clientText and returns both quoted phrases.
 */
export function detectContradictions(clientText: string): ContradictionMatch[] {
  const matches: ContradictionMatch[] = [];
  for (const rule of CONTRADICTION_RULES) {
    const mA = clientText.match(rule.patternA);
    const mB = clientText.match(rule.patternB);
    if (mA && mB && mA[0] !== mB[0]) {
      matches.push({
        category: rule.category,
        phraseA: mA[0].trim(),
        phraseB: mB[0].trim(),
        reason: rule.reason,
      });
    }
  }
  return matches;
}

function findSpanInText(text: string, quote: string): TextSpan | null {
  if (!quote.trim()) return null;
  const start = text.indexOf(quote);
  if (start === -1) return null;
  return { start, end: start + quote.length, quote };
}

/**
 * Verifies a single brief point against clientText, enforcing exact-substring
 * verification, vague-word flagging, and contradiction checks.
 */
export function verifyBriefPoint(
  clientText: string,
  point: BriefPoint,
  contradictions: ContradictionMatch[] = detectContradictions(clientText),
  questions: ClientQuestion[] = []
): BriefPoint {
  const decision: PointDecision = point.decision ?? 'active';

  if (point.fromReply) {
    const replyPool = questions.map((q) => q.answer).join('\n');
    const sourceText = replyPool.trim() ? replyPool : point.quote;
    const span = findSpanInText(sourceText, point.quote);
    if (!span) {
      return {
        ...point,
        decision,
        spans: [],
        status: point.status === 'missing' ? 'missing' : 'unclear',
      };
    }
    const vagueInQuote = findVagueWords(span.quote);
    const partialMatch = findPartialOrPendingPhrase(`${span.quote} ${point.value}`);
    const placeholderMatch = findUnfilledPlaceholder(`${span.quote} ${point.value}`);
    const isUnclear =
      vagueInQuote.length > 0 || partialMatch !== null || placeholderMatch !== null;
    return {
      ...point,
      decision,
      spans: [],
      status: isUnclear ? 'unclear' : point.status === 'confirmed' ? 'confirmed' : 'unclear',
    };
  }

  if (point.isManualOverride) {
    const spans: TextSpan[] = [];
    const primary = findSpanInText(clientText, point.quote);
    if (primary) spans.push(primary);
    if (point.secondaryQuote) {
      const sec = findSpanInText(clientText, point.secondaryQuote);
      if (sec) spans.push(sec);
    }
    return { ...point, decision, spans };
  }

  const trimmedValue = point.value.trim();
  const contradiction = contradictions.find((c) => c.category === point.category);

  if (contradiction) {
    const spans: TextSpan[] = [];
    const sA = findSpanInText(clientText, contradiction.phraseA);
    const sB = findSpanInText(clientText, contradiction.phraseB);
    if (sA) spans.push(sA);
    if (sB) spans.push(sB);
    return {
      ...point,
      decision,
      quote: contradiction.phraseA,
      secondaryQuote: contradiction.phraseB,
      spans,
      status: 'unclear',
      reason: contradiction.reason,
    };
  }

  if (!trimmedValue || trimmedValue === UNKNOWN_VALUE || point.status === 'missing') {
    return {
      ...point,
      decision,
      value: UNKNOWN_VALUE,
      quote: '',
      secondaryQuote: undefined,
      spans: [],
      status: 'missing',
    };
  }

  const span = findSpanInText(clientText, point.quote);
  if (!span) {
    return {
      ...point,
      decision,
      quote: '',
      secondaryQuote: undefined,
      spans: [],
      status: 'unclear',
      reason:
        point.reason ||
        'Quote could not be verified as an exact substring of the client message.',
    };
  }

  const vagueInQuote = findVagueWords(span.quote);
  if (vagueInQuote.length > 0) {
    return {
      ...point,
      decision,
      spans: [span],
      status: 'unclear',
      reason: `Contains vague wording (${vagueInQuote.join(', ')}) that needs concrete criteria.`,
    };
  }

  const partialMatch = findPartialOrPendingPhrase(`${span.quote} ${point.value}`);
  if (partialMatch) {
    return {
      ...point,
      decision,
      spans: [span],
      status: 'unclear',
      reason: `Indicates partial or pending work ("${partialMatch}") that needs confirmation.`,
    };
  }

  const placeholderMatch = findUnfilledPlaceholder(`${span.quote} ${point.value}`);
  if (placeholderMatch) {
    return {
      ...point,
      decision,
      spans: [span],
      status: 'unclear',
      reason: `Contains unfilled placeholder ${placeholderMatch} that needs a concrete value.`,
    };
  }

  return {
    ...point,
    decision,
    spans: [span],
    status: point.status === 'confirmed' ? 'confirmed' : 'unclear',
  };
}

/**
 * Ensures all 8 checklist items exist (plus any extra user/reply-added items)
 * and verifies each against clientText.
 */
export function verifyBriefPoints(
  clientText: string,
  points: BriefPoint[],
  questions: ClientQuestion[] = []
): BriefPoint[] {
  const contradictions = detectContradictions(clientText);
  const byCategory = new Map<ChecklistCategory, BriefPoint[]>();

  for (const p of points) {
    const list = byCategory.get(p.category) ?? [];
    list.push(p);
    byCategory.set(p.category, list);
  }

  const ordered: BriefPoint[] = [];
  for (const category of CHECKLIST_CATEGORIES) {
    const existingList = byCategory.get(category);
    if (existingList && existingList.length > 0) {
      for (const item of existingList) {
        ordered.push(verifyBriefPoint(clientText, item, contradictions, questions));
      }
    } else {
      ordered.push(
        verifyBriefPoint(
          clientText,
          {
            id: `pt-${category.replace(/\s+/g, '-')}`,
            category,
            label: CATEGORY_LABELS[category],
            value: UNKNOWN_VALUE,
            quote: '',
            spans: [],
            status: 'missing',
            decision: 'active',
            reason: `No ${CATEGORY_LABELS[category].toLowerCase()} details were mentioned.`,
          },
          contradictions,
          questions
        )
      );
    }
  }

  return ordered;
}

/**
 * Verifies LLM-extracted points against maskedText first, maps positions back
 * to original clientText, unmasks text, and enforces all 8 checklist items.
 */
export function hydrateExtractedPoints(
  clientText: string,
  maskedText: string,
  segments: MaskSegment[],
  extracted: ExtractedPoint[],
  tokens: Record<string, string>
): BriefPoint[] {
  const mapped: BriefPoint[] = extracted.map((item, idx) => {
    const span = mapMaskedQuoteToOriginal(maskedText, segments, clientText, item.quote);
    const unmaskedValue = unmaskText(item.text || UNKNOWN_VALUE, tokens);
    const isVerified = span !== null;

    return {
      id: item.id || `pt-${idx + 1}`,
      category: item.category,
      label: CATEGORY_LABELS[item.category],
      value: unmaskedValue,
      quote: span ? span.quote : '',
      spans: span ? [span] : [],
      decision: 'active',
      status:
        item.status === 'missing'
          ? 'missing'
          : isVerified && item.status === 'confirmed'
            ? 'confirmed'
            : 'unclear',
      reason:
        item.status === 'confirmed' && !isVerified
          ? 'Quote could not be verified in the masked client message.'
          : undefined,
    };
  });

  return verifyBriefPoints(clientText, mapped);
}

const LOCAL_CATEGORY_PATTERNS: Record<ChecklistCategory, RegExp> = {
  pages: /(?:\b\d+[- ]page\s+site\b|\b(?:about|contact|home|landing|pricing)\s+page\b|\bportfolio\b|\bpages?\b)[^.!?\n]*/i,
  features: /\b(?:form|booking|consultation|portal|blog|search|cart|gallery|photos)\b[^.!?\n]*/i,
  content: /\b(?:copy|content|logo|photos|images|text|brand)\b[^.!?\n]*/i,
  deadline: /\b(?:before|by|deadline|launch|october|november|december|january|asap|week|month)\b[^.!?\n]*/i,
  budget: /\b(?:budget|cost|price|spend|\$\d[\d,]*|investment)\b[^.!?\n]*/i,
  hosting: /\b(?:host|hosting|domain|vercel|netlify|wordpress|webflow|cms|server)\b[^.!?\n]*/i,
  revisions: /\b(?:revision|revisions|feedback|rounds|changes|edits)\b[^.!?\n]*/i,
  'definition of done': /\b(?:done|complete|success|goal|deliverable|handover|launch criteria|modern|simple|website)\b[^.!?\n]*/i,
};

/**
 * Local 8-item fallback used when the AI fails, times out, or returns bad JSON.
 */
export function buildLocalFallbackBrief(clientText: string): BriefPoint[] {
  const contradictions = detectContradictions(clientText);

  const rawPoints: BriefPoint[] = CHECKLIST_CATEGORIES.map((category) => {
    const match = clientText.match(LOCAL_CATEGORY_PATTERNS[category]);
    if (!match) {
      return {
        id: `pt-${category.replace(/\s+/g, '-')}`,
        category,
        label: CATEGORY_LABELS[category],
        value: UNKNOWN_VALUE,
        quote: '',
        spans: [],
        decision: 'active',
        status: 'missing',
        reason: `No ${CATEGORY_LABELS[category].toLowerCase()} details detected locally.`,
      };
    }

    const quote = match[0].trim();
    const vague = findVagueWords(quote);
    return {
      id: `pt-${category.replace(/\s+/g, '-')}`,
      category,
      label: CATEGORY_LABELS[category],
      value: quote,
      quote,
      spans: [],
      decision: 'active',
      status: vague.length > 0 ? 'unclear' : 'confirmed',
      reason:
        vague.length > 0
          ? `Flagged by local rules for vague wording (${vague.join(', ')}).`
          : 'Matched locally from client message.',
    };
  });

  return verifyBriefPoints(
    clientText,
    rawPoints.map((p) => verifyBriefPoint(clientText, p, contradictions))
  );
}

function getQuestionGroup(point: BriefPoint): QuestionGroup {
  if (point.category === 'deadline' || point.category === 'budget') {
    return 'deadline_budget';
  }
  if (
    /\b(?:modern|simple|look|feel|style|design|brand|logo|visual)\b/i.test(
      `${point.value} ${point.quote} ${point.reason ?? ''}`
    )
  ) {
    return 'design';
  }
  return 'scope';
}

const GROUP_ORDER: Record<QuestionGroup, number> = {
  scope: 0,
  deadline_budget: 1,
  design: 2,
};

function toPlainQuestion(point: BriefPoint, group: QuestionGroup): string {
  if (group === 'deadline_budget') {
    return point.category === 'budget'
      ? 'What budget range do you have in mind for this project?'
      : 'What target launch date are you aiming for, and is that date fixed?';
  }
  if (group === 'design') {
    return 'Could you share 2 or 3 websites whose look and feel you like, and what you mean by "modern" or "simple"?';
  }
  switch (point.category) {
    case 'pages':
      return 'Which exact pages do we need in version one (for example, Home, About, Portfolio, Contact)?';
    case 'features':
      return 'Which features must be ready at launch versus saved for later?';
    case 'content':
      return 'Who will write the page text and provide the photos, and when will they be ready?';
    case 'hosting':
      return 'Where should the website be hosted, and do you already own the domain name?';
    case 'revisions':
      return 'How many rounds of feedback and edits do you expect before launch?';
    case 'definition of done':
      return 'What needs to be true for you to consider the website finished and ready to launch?';
    default:
      return `Could you clarify what you need for ${point.label.toLowerCase()}?`;
  }
}

/**
 * Drafts up to 7 plain-language questions, ordered:
 * 1) scope, 2) deadline and budget, 3) design.
 */
export function buildQuestionsFromPoints(points: BriefPoint[]): ClientQuestion[] {
  const candidates = points
    .filter(
      (p) =>
        (p.decision ?? 'active') === 'active' &&
        p.status !== 'confirmed'
    )
    .map((point) => {
      const group = getQuestionGroup(point);
      return {
        point,
        group,
        order: GROUP_ORDER[group],
      };
    })
    .sort((a, b) => a.order - b.order)
    .slice(0, MAX_QUESTIONS);

  return candidates.map((item, idx) => ({
    id: `q-${idx + 1}`,
    pointId: item.point.id,
    group: item.group,
    question: toPlainQuestion(item.point, item.group),
    state: 'not_asked',
    answer: '',
  }));
}

/**
 * Splits points into Safe to start, Later, Waiting on an answer, Blocked, and Rejected.
 */
export function splitBriefBuckets(points: BriefPoint[]): BriefBuckets {
  const safeToStart: BriefPoint[] = [];
  const later: BriefPoint[] = [];
  const waitingOnAnswer: BriefPoint[] = [];
  const blocked: BriefPoint[] = [];
  const rejected: BriefPoint[] = [];

  for (const point of points) {
    const decision = point.decision ?? 'active';
    if (decision === 'blocked') {
      blocked.push(point);
    } else if (decision === 'rejected') {
      rejected.push(point);
    } else if (decision === 'later') {
      later.push(point);
    } else if (point.status === 'confirmed') {
      safeToStart.push(point);
    } else {
      waitingOnAnswer.push(point);
    }
  }

  return { safeToStart, later, waitingOnAnswer, blocked, rejected };
}

/**
 * Formats the brief from Confirmed points only; non-confirmed items show "To be confirmed".
 * Splits work into Safe to start and Waiting on an answer, plus Blocked and Rejected sections.
 */
export function formatBriefMarkdown(draft: BriefDraft): string {
  const buckets = splitBriefBuckets(draft.points);
  const lines: string[] = ['# Project Brief', ''];

  lines.push('## Safe to start');
  if (buckets.safeToStart.length === 0) {
    lines.push('- To be confirmed');
  } else {
    for (const point of buckets.safeToStart) {
      const manualTag = point.isManualOverride ? ' (Manual)' : '';
      lines.push(`- **${point.label}${manualTag}**: ${point.value}`);
    }
  }
  lines.push('');

  if (buckets.later.length > 0) {
    lines.push('## Later');
    for (const point of buckets.later) {
      lines.push(`- **${point.label}**: ${point.value}`);
    }
    lines.push('');
  }

  lines.push('## Waiting on an answer');
  if (buckets.waitingOnAnswer.length === 0) {
    lines.push('- None');
  } else {
    for (const point of buckets.waitingOnAnswer) {
      lines.push(`- **${point.label}**: ${UNKNOWN_VALUE}`);
    }
  }
  lines.push('');

  if (buckets.blocked.length > 0) {
    lines.push('## Blocked');
    for (const point of buckets.blocked) {
      lines.push(
        `- **${point.label}**: ${point.status === 'confirmed' ? point.value : UNKNOWN_VALUE}`
      );
    }
    lines.push('');
  }

  if (buckets.rejected.length > 0) {
    lines.push('## Rejected');
    for (const point of buckets.rejected) {
      lines.push(
        `- **${point.label}**: ${point.status === 'confirmed' ? point.value : UNKNOWN_VALUE}`
      );
    }
    lines.push('');
  }

  if (draft.myNotes.trim()) {
    lines.push('## Internal Notes');
    lines.push(draft.myNotes.trim());
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Masks and re-checks a client reply to a question.
 * - Vague replies keep the linked point Unclear.
 * - Concrete replies confirm the linked point with the reply as quote.
 * - New requests detected in the reply become new items in draft.points.
 */
export function processQuestionReply(
  draft: BriefDraft,
  questionId: string,
  replyText: string
): {
  updatedDraft: BriefDraft;
  maskedReply: string;
  addedCount: number;
} {
  const names = parseHiddenNames(draft.hideNames);
  const { masked } = maskSensitiveText(replyText, names);
  const trimmedReply = replyText.trim();

  const updatedQuestions = draft.questions.map((q) =>
    q.id === questionId
      ? {
          ...q,
          answer: replyText,
          state: (trimmedReply ? 'answered' : q.state) as QuestionState,
        }
      : q
  );

  if (!trimmedReply) {
    return {
      updatedDraft: { ...draft, questions: updatedQuestions },
      maskedReply: masked,
      addedCount: 0,
    };
  }

  const targetQuestion = draft.questions.find((q) => q.id === questionId);

  const laterMatch = trimmedReply.match(/(?:^|[;\n.])\s*Later\s*:\s*([^\n]+)/i);
  const laterText = laterMatch ? laterMatch[1].trim() : '';
  const launchPart = laterMatch
    ? trimmedReply.slice(0, laterMatch.index ?? trimmedReply.length).replace(/[;\s]+$/, '').trim()
    : trimmedReply;
  const primaryReply = launchPart || trimmedReply;

  const vagueInReply = findVagueWords(primaryReply);
  const partialInReply = findPartialOrPendingPhrase(primaryReply);
  const placeholderInReply = findUnfilledPlaceholder(primaryReply);
  const isUnclear =
    vagueInReply.length > 0 || partialInReply !== null || placeholderInReply !== null;

  let updatedPoints = draft.points.map((point) => {
    if (!targetQuestion || point.id !== targetQuestion.pointId) {
      return point;
    }
    return {
      ...point,
      value: primaryReply,
      quote: primaryReply,
      spans: [],
      fromReply: true,
      decision: 'active' as PointDecision,
      status: (isUnclear ? 'unclear' : 'confirmed') as PointStatus,
      reason:
        vagueInReply.length > 0
          ? `Reply contains vague wording (${vagueInReply.join(', ')}) and stays Unclear.`
          : partialInReply
            ? `Reply indicates partial or pending work ("${partialInReply}") and stays Unclear.`
            : placeholderInReply
              ? `Reply contains unfilled placeholder ${placeholderInReply} and stays Unclear.`
              : 'Confirmed from client reply.',
    };
  });

  let addedCount = 0;
  if (laterText) {
    addedCount += 1;
    updatedPoints = [
      ...updatedPoints,
      {
        id: `pt-later-${Date.now()}`,
        category: targetQuestion?.pointId === 'pt-pages' ? 'pages' : 'features',
        label: 'Later scope (from reply)',
        value: laterText,
        quote: laterText,
        spans: [],
        fromReply: true,
        decision: 'later',
        status: 'confirmed',
        reason: 'Deferred to Later by client reply.',
      },
    ];
  }

  // Detect new requests in the reply (e.g. "also add...", "we also need...", "plus a...")
  const newRequestPattern =
    /(?:also\s+(?:add|need|want|include)|we\s+also\s+need|plus\s+(?:a|an)?)\s+([^.!?\n]+)/gi;
  for (const match of primaryReply.matchAll(newRequestPattern)) {
    const newPhrase = match[0].trim();
    const newVague = findVagueWords(newPhrase);
    const newPartial = findPartialOrPendingPhrase(newPhrase);
    const newPlaceholder = findUnfilledPlaceholder(newPhrase);
    addedCount += 1;
    updatedPoints = [
      ...updatedPoints,
      {
        id: `pt-reply-${Date.now()}-${addedCount}`,
        category: 'features',
        label: 'Features (from reply)',
        value: newPhrase,
        quote: newPhrase,
        spans: [],
        fromReply: true,
        decision: 'active',
        status:
          newVague.length > 0 || newPartial || newPlaceholder ? 'unclear' : 'confirmed',
        reason:
          newVague.length > 0
            ? `New request from reply contains vague wording (${newVague.join(', ')}).`
            : newPartial
              ? `New request from reply indicates partial or pending work ("${newPartial}").`
              : newPlaceholder
                ? `New request from reply contains unfilled placeholder ${newPlaceholder}.`
                : 'New request added from client reply.',
      },
    ];
  }

  return {
    updatedDraft: {
      ...draft,
      points: updatedPoints,
      questions: updatedQuestions,
    },
    maskedReply: masked,
    addedCount,
  };
}

/**
 * Computes progress counts for the top bar.
 */
export function getProgressCounts(points: BriefPoint[]): ProgressCounts {
  return points.reduce<ProgressCounts>(
    (acc, point) => {
      acc[point.status] += 1;
      acc.total += 1;
      return acc;
    },
    { confirmed: 0, unclear: 0, missing: 0, total: 0 }
  );
}

/**
 * Returns true when the current client text differs from the last analyzed snapshot.
 */
export function hasTextChanged(rawText: string, lastAnalyzedText: string): boolean {
  return rawText.trim() !== lastAnalyzedText.trim();
}

/**
 * Builds the initial sample draft using the 8-item checklist.
 */
export function createSampleDraft(): BriefDraft {
  const rawText = SAMPLE_CLIENT_MESSAGE;
  const { clientText } = separateChatLines(rawText);

  const rawPoints: BriefPoint[] = [
    {
      id: 'pt-pages',
      category: 'pages',
      label: 'Pages',
      value: 'Portfolio (with before-and-after photos), simple About page, and Contact page.',
      quote:
        'clean portfolio with before-and-after photos is a must, plus a simple About page and a Contact page with a short inquiry form',
      spans: [],
      decision: 'active',
      status: 'confirmed',
    },
    {
      id: 'pt-features',
      category: 'features',
      label: 'Features',
      value: '30-minute consultation booking & short inquiry form; client portal/blog undecided.',
      quote: "maybe having a client portal or blog later, not sure if that's needed right away",
      spans: [],
      decision: 'active',
      status: 'unclear',
      reason: 'Client is unsure whether portal or blog belongs in phase 1.',
    },
    {
      id: 'pt-content',
      category: 'content',
      label: 'Content',
      value: 'Logo and some project photos exist; roughly half the copy still needs writing.',
      quote: 'half the copy still needs writing',
      spans: [],
      decision: 'active',
      status: 'unclear',
      reason: 'Unclear who will write the remaining copy and when it will be ready.',
    },
    {
      id: 'pt-deadline',
      category: 'deadline',
      label: 'Deadline',
      value: 'Before the autumn exhibition opens on October 12.',
      quote: 'before our autumn exhibition opens on October 12',
      spans: [],
      decision: 'active',
      status: 'confirmed',
    },
  ];

  const verified = verifyBriefPoints(clientText, rawPoints);

  return {
    rawText,
    lastAnalyzedText: rawText,
    hideNames: 'Alder & Stone, Maya',
    myNotes: 'Check if their October 12 exhibition needs an RSVP banner or press kit PDF.',
    points: verified,
    questions: buildQuestionsFromPoints(verified),
  };
}

const CRITICAL_CATEGORIES: ReadonlySet<ChecklistCategory> = new Set([
  'deadline',
  'budget',
  'features',
]);

function cloneDraft(draft: BriefDraft): BriefDraft {
  return {
    ...draft,
    points: draft.points.map((p) => ({
      ...p,
      spans: p.spans.map((s) => ({ ...s })),
    })),
    questions: draft.questions.map((q) => ({ ...q })),
  };
}

/**
 * Compares two brief versions and returns added, edited, removed, and
 * contradicted items, plus any changes to deadline, budget, or features.
 */
export function diffDrafts(older: BriefDraft, newer: BriefDraft): VersionDiff {
  const olderMap = new Map<string, BriefPoint>();
  const newerMap = new Map<string, BriefPoint>();

  for (const p of older.points) olderMap.set(p.id, p);
  for (const p of newer.points) newerMap.set(p.id, p);

  const added: DiffEntry[] = [];
  const edited: DiffEntry[] = [];
  const removed: DiffEntry[] = [];
  const contradicted: DiffEntry[] = [];
  const criticalSet = new Set<ChecklistCategory>();

  for (const [id, after] of newerMap.entries()) {
    const before = olderMap.get(id);
    const hasContradiction =
      Boolean(after.secondaryQuote) ||
      /contradict/i.test(after.reason ?? '') ||
      (before &&
        before.status === 'confirmed' &&
        after.status === 'confirmed' &&
        before.value !== after.value);

    if (hasContradiction) {
      contradicted.push({
        key: id,
        label: after.label,
        category: after.category,
        before,
        after,
        kind: 'contradicted',
      });
      if (CRITICAL_CATEGORIES.has(after.category)) {
        criticalSet.add(after.category);
      }
      continue;
    }

    if (!before || (before.status === 'missing' && after.status !== 'missing')) {
      if (after.status !== 'missing') {
        added.push({
          key: id,
          label: after.label,
          category: after.category,
          before,
          after,
          kind: 'added',
        });
        if (CRITICAL_CATEGORIES.has(after.category)) {
          criticalSet.add(after.category);
        }
      }
      continue;
    }

    if (before.status !== 'missing' && after.status === 'missing') {
      removed.push({
        key: id,
        label: before.label,
        category: before.category,
        before,
        after,
        kind: 'removed',
      });
      if (CRITICAL_CATEGORIES.has(before.category)) {
        criticalSet.add(before.category);
      }
      continue;
    }

    if (
      before.value !== after.value ||
      before.status !== after.status ||
      (before.decision ?? 'active') !== (after.decision ?? 'active')
    ) {
      edited.push({
        key: id,
        label: after.label,
        category: after.category,
        before,
        after,
        kind: 'edited',
      });
      if (CRITICAL_CATEGORIES.has(after.category)) {
        criticalSet.add(after.category);
      }
    }
  }

  for (const [id, before] of olderMap.entries()) {
    if (!newerMap.has(id) && before.status !== 'missing') {
      removed.push({
        key: id,
        label: before.label,
        category: before.category,
        before,
        kind: 'removed',
      });
      if (CRITICAL_CATEGORIES.has(before.category)) {
        criticalSet.add(before.category);
      }
    }
  }

  return {
    added,
    edited,
    removed,
    contradicted,
    criticalChanges: Array.from(criticalSet),
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadDraft(): BriefDraft | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BriefDraft;
    if (!parsed || typeof parsed.rawText !== 'string' || !Array.isArray(parsed.points)) {
      return null;
    }
    const { clientText } = separateChatLines(parsed.rawText);
    return {
      ...parsed,
      hideNames: typeof parsed.hideNames === 'string' ? parsed.hideNames : '',
      points: verifyBriefPoints(clientText, parsed.points, parsed.questions ?? []),
    };
  } catch {
    return null;
  }
}

export function saveDraft(draft: BriefDraft): StorageResult {
  const storage = getStorage();
  if (!storage) return { ok: true };
  try {
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Could not save draft to localStorage: ${err.message}`
          : 'Could not save draft to localStorage.',
    };
  }
}

export function loadVersions(): BriefVersion[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(VERSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as BriefVersion[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Appends a new immutable version snapshot without modifying earlier ones.
 */
export function createVersion(
  draft: BriefDraft,
  label?: string,
  storageOverride?: Storage
): StorageResult<BriefVersion> {
  const existing = storageOverride
    ? (() => {
        try {
          const raw = storageOverride.getItem(VERSIONS_STORAGE_KEY);
          return raw ? (JSON.parse(raw) as BriefVersion[]) : [];
        } catch {
          return [];
        }
      })()
    : loadVersions();

  const nextNumber = existing.length + 1;
  const { clientText } = separateChatLines(draft.rawText);
  const cloned = cloneDraft(draft);
  cloned.points = verifyBriefPoints(clientText, cloned.points, cloned.questions);

  const version: BriefVersion = {
    id: `ver-${Date.now()}-${nextNumber}`,
    createdAt: new Date().toISOString(),
    label: label?.trim() || `Version ${nextNumber}`,
    draft: cloned,
  };

  const updated = [version, ...existing];
  const storage = storageOverride ?? getStorage();
  if (storage) {
    try {
      storage.setItem(VERSIONS_STORAGE_KEY, JSON.stringify(updated));
    } catch (err) {
      return {
        ok: false,
        data: version,
        error:
          err instanceof Error
            ? `Could not save version to localStorage: ${err.message}`
            : 'Could not save version to localStorage.',
      };
    }
  }
  return { ok: true, data: version };
}

export function deleteVersion(id: string): StorageResult<BriefVersion[]> {
  const updated = loadVersions().filter((v) => v.id !== id);
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(VERSIONS_STORAGE_KEY, JSON.stringify(updated));
    } catch (err) {
      return {
        ok: false,
        data: updated,
        error:
          err instanceof Error
            ? `Could not update versions in localStorage: ${err.message}`
            : 'Could not update versions in localStorage.',
      };
    }
  }
  return { ok: true, data: updated };
}

export function clearProjectStorage(storageOverride?: Storage): StorageResult {
  const storage = storageOverride ?? getStorage();
  if (!storage) return { ok: true };
  try {
    storage.removeItem(DRAFT_STORAGE_KEY);
    storage.removeItem(VERSIONS_STORAGE_KEY);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Could not delete project from localStorage: ${err.message}`
          : 'Could not delete project from localStorage.',
    };
  }
}
