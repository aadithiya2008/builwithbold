import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalFallbackBrief,
  buildQuestionsFromPoints,
  CHECKLIST_CATEGORIES,
  clearProjectStorage,
  createSampleDraft,
  createVersion,
  detectContradictions,
  diffDrafts,
  findUnfilledPlaceholder,
  findVagueWords,
  formatBriefMarkdown,
  getProgressCounts,
  hasTextChanged,
  hydrateExtractedPoints,
  mapMaskedQuoteToOriginal,
  maskSensitiveText,
  MAX_QUESTIONS,
  parseHiddenNames,
  preparePayloadForApi,
  processQuestionReply,
  separateChatLines,
  splitBriefBuckets,
  UNKNOWN_VALUE,
  unmaskText,
  validateExtractedJson,
  verifyBriefPoint,
  verifyBriefPoints,
  type BriefPoint,
  type ExtractedPoint,
} from '../src/logic.ts';
import { fetchLlmWith503Retry } from '../api/extract.ts';

test('validateExtractedJson accepts valid strict schema and rejects bad JSON', () => {
  const valid = validateExtractedJson({
    points: [
      {
        id: '1',
        category: 'pages',
        text: 'Portfolio and Contact page',
        status: 'confirmed',
        quote: 'Portfolio and Contact page',
      },
    ],
  });
  assert.ok(valid);
  assert.equal(valid.length, 1);

  assert.equal(validateExtractedJson(null), null);
  assert.equal(validateExtractedJson({ points: 'not-array' }), null);
  assert.equal(
    validateExtractedJson({
      points: [{ id: '1', category: 'unknown-cat', text: 'x', status: 'confirmed', quote: 'x' }],
    }),
    null
  );
  assert.equal(
    validateExtractedJson({
      points: [{ id: '1', category: 'pages', text: 'x', status: 'invalid', quote: 'x' }],
    }),
    null
  );
});

test('mapMaskedQuoteToOriginal verifies masked substring and maps position back to original', () => {
  const clientText = 'Contact Maya at maya@alderstone.com before October 12.';
  const { masked, segments } = maskSensitiveText(clientText, ['Maya']);

  const span = mapMaskedQuoteToOriginal(
    masked,
    segments,
    clientText,
    'Contact [NAME_1] at [EMAIL_1]'
  );
  assert.ok(span);
  assert.equal(span.start, 0);
  assert.equal(span.quote, 'Contact Maya at maya@alderstone.com');
  assert.equal(clientText.slice(span.start, span.end), span.quote);

  const missingSpan = mapMaskedQuoteToOriginal(masked, segments, clientText, 'not in text');
  assert.equal(missingSpan, null);
});

test('hydrateExtractedPoints never confirms an unverified quote and enforces 8 items', () => {
  const clientText = 'We need a portfolio page before October 12.';
  const { masked, segments, tokens } = maskSensitiveText(clientText, []);
  const extracted: ExtractedPoint[] = [
    {
      id: '1',
      category: 'pages',
      text: 'Portfolio page',
      status: 'confirmed',
      quote: 'portfolio page',
    },
    {
      id: '2',
      category: 'deadline',
      text: 'Before October 15',
      status: 'confirmed',
      quote: 'before October 15', // fabricated quote
    },
  ];

  const points = hydrateExtractedPoints(clientText, masked, segments, extracted, tokens);
  assert.equal(points.length, 8);
  for (const cat of CHECKLIST_CATEGORIES) {
    assert.ok(points.some((p) => p.category === cat));
  }

  const pages = points.find((p) => p.category === 'pages')!;
  const deadline = points.find((p) => p.category === 'deadline')!;
  const budget = points.find((p) => p.category === 'budget')!;

  assert.equal(pages.status, 'confirmed');
  assert.equal(deadline.status, 'unclear');
  assert.equal(deadline.quote, '');
  assert.equal(budget.status, 'missing');
  assert.equal(budget.value, UNKNOWN_VALUE);
});

test('flags vague words (modern, simple, ASAP, quickly) as Unclear', () => {
  const clientText = 'We want a modern, simple site built ASAP and quickly.';
  assert.deepEqual(findVagueWords(clientText), ['modern', 'simple', 'ASAP', 'quickly']);

  const point: BriefPoint = {
    id: 'pt-pages',
    category: 'pages',
    label: 'Pages',
    value: 'Modern simple site',
    quote: 'modern, simple site',
    spans: [],
    status: 'confirmed',
  };

  const verified = verifyBriefPoint(clientText, point);
  assert.equal(verified.status, 'unclear');
  assert.match(verified.reason || '', /modern, simple/);
});

test('flags contradictions as Unclear and quotes both phrases', () => {
  const clientText = 'We want no blog on the site. Actually, maybe a blog later would be nice.';
  const contradictions = detectContradictions(clientText);
  assert.equal(contradictions.length, 1);
  assert.equal(contradictions[0].category, 'features');

  const points = verifyBriefPoints(clientText, [
    {
      id: 'pt-features',
      category: 'features',
      label: 'Features',
      value: 'Blog scope',
      quote: 'no blog',
      spans: [],
      status: 'confirmed',
    },
  ]);

  const features = points.find((p) => p.category === 'features')!;
  assert.equal(features.status, 'unclear');
  assert.ok(features.quote.includes('no blog'));
  assert.ok(features.secondaryQuote?.includes('maybe a blog'));
  assert.equal(features.spans.length, 2);
});

test('buildLocalFallbackBrief returns all 8 items and flags vague words locally', () => {
  const clientText = 'We need a modern portfolio page and a contact form ASAP.';
  const fallback = buildLocalFallbackBrief(clientText);

  assert.equal(fallback.length, 8);
  const pages = fallback.find((p) => p.category === 'pages')!;
  const budget = fallback.find((p) => p.category === 'budget')!;
  const hosting = fallback.find((p) => p.category === 'hosting')!;
  const revisions = fallback.find((p) => p.category === 'revisions')!;
  const dod = fallback.find((p) => p.category === 'definition of done')!;

  assert.equal(pages.status, 'unclear');
  assert.equal(budget.status, 'missing');
  assert.equal(hosting.status, 'missing');
  assert.equal(revisions.status, 'missing');
  assert.equal(dod.status, 'unclear');
});

test('manual overrides preserve status and spans without reverting to missing/unclear', () => {
  const clientText = 'Just a site.';
  const manual: BriefPoint = {
    id: 'pt-budget',
    category: 'budget',
    label: 'Budget',
    value: '$5,000 confirmed on call',
    quote: '',
    spans: [],
    status: 'confirmed',
    isManualOverride: true,
  };

  const verified = verifyBriefPoint(clientText, manual);
  assert.equal(verified.status, 'confirmed');
  assert.equal(verified.isManualOverride, true);
});

test('maskSensitiveText and unmaskText mask phones, emails, and user names', () => {
  const input =
    'Hi, I am Maya at Alder & Stone. Email maya@alderstone.com or call +1 503-555-0194.';
  const names = parseHiddenNames('Maya, Alder & Stone');
  const { masked, tokens, counts } = maskSensitiveText(input, names);

  assert.equal(counts.emails, 1);
  assert.equal(counts.phones, 1);
  assert.equal(counts.names, 2);
  assert.equal(unmaskText(masked, tokens), input);
});

test('separateChatLines excludes freelancer lines and keeps client lines', () => {
  const chat = [
    'Client: We need a 5-page marketing site.',
    'Freelancer: Got it, what is your timeline?',
    'Client: Launch by November 1.',
  ].join('\n');

  const payload = preparePayloadForApi(chat, '');
  assert.equal(payload.hasChatLabels, true);
  assert.equal(payload.freelancerLines.length, 1);
  assert.ok(!payload.maskedText.includes('Got it, what is your timeline?'));
});

test('hasTextChanged detects post-analysis edits', () => {
  const sample = createSampleDraft();
  assert.equal(hasTextChanged(sample.rawText, sample.lastAnalyzedText), false);
  assert.equal(hasTextChanged(`${sample.rawText} Extra edit`, sample.lastAnalyzedText), true);
  assert.equal(getProgressCounts(sample.points).total, 8);
  assert.match(formatBriefMarkdown(sample), /# Project Brief/);
});

test('splitBriefBuckets and formatBriefMarkdown separate Safe to start, Waiting, Blocked, and Rejected', () => {
  const sample = createSampleDraft();
  sample.points[0].decision = 'blocked';
  sample.points[1].decision = 'rejected';

  const buckets = splitBriefBuckets(sample.points);
  assert.equal(buckets.blocked.length, 1);
  assert.equal(buckets.rejected.length, 1);
  assert.ok(buckets.safeToStart.every((p) => p.status === 'confirmed'));
  assert.ok(buckets.waitingOnAnswer.every((p) => p.status !== 'confirmed'));

  const md = formatBriefMarkdown(sample);
  assert.match(md, /## Safe to start/);
  assert.match(md, /## Waiting on an answer/);
  assert.match(md, /## Blocked/);
  assert.match(md, /## Rejected/);
});

test('buildQuestionsFromPoints drafts up to 7 plain-language questions ordered scope -> deadline_budget -> design', () => {
  const clientText = 'We want a modern website.';
  const points = buildLocalFallbackBrief(clientText);
  const questions = buildQuestionsFromPoints(points);

  assert.ok(questions.length <= MAX_QUESTIONS);
  assert.ok(questions.every((q) => q.state === 'not_asked'));

  const orderMap = { scope: 0, deadline_budget: 1, design: 2 } as const;
  for (let i = 1; i < questions.length; i++) {
    assert.ok(orderMap[questions[i - 1].group] <= orderMap[questions[i].group]);
  }
});

test('processQuestionReply masks PII, keeps vague replies Unclear, confirms concrete replies, and adds new requests', () => {
  const sample = createSampleDraft();
  const budgetQ = sample.questions.find((q) => q.pointId === 'pt-budget')!;

  // Vague reply stays Unclear
  const vagueRes = processQuestionReply(sample, budgetQ.id, 'Just keep it simple and ASAP.');
  const vagueBudget = vagueRes.updatedDraft.points.find((p) => p.id === 'pt-budget')!;
  assert.equal(vagueBudget.status, 'unclear');
  assert.equal(
    vagueRes.updatedDraft.questions.find((q) => q.id === budgetQ.id)?.state,
    'answered'
  );

  // Concrete reply with PII + new request masks PII, confirms budget, and adds new item
  const concreteRes = processQuestionReply(
    sample,
    budgetQ.id,
    'Budget is $8,500. Email Maya at maya@alderstone.example. Also add a newsletter signup.'
  );
  assert.ok(concreteRes.maskedReply.includes('[NAME_1]'));
  assert.ok(concreteRes.maskedReply.includes('[EMAIL_1]'));
  assert.equal(concreteRes.addedCount, 1);

  const confirmedBudget = concreteRes.updatedDraft.points.find((p) => p.id === 'pt-budget')!;
  assert.equal(confirmedBudget.status, 'confirmed');
  assert.equal(concreteRes.updatedDraft.points.length, sample.points.length + 1);
});

test('diffDrafts detects added, edited, removed, contradicted, and critical deadline/budget/features changes', () => {
  const older = createSampleDraft();
  const newer = createSampleDraft();

  // Add budget (was missing -> now confirmed)
  const budgetIdx = newer.points.findIndex((p) => p.category === 'budget');
  newer.points[budgetIdx] = {
    ...newer.points[budgetIdx],
    value: '$12,000',
    quote: '$12,000',
    status: 'confirmed',
    isManualOverride: true,
  };

  // Edit deadline (confirmed -> confirmed with different value => contradicted + critical)
  const deadlineIdx = newer.points.findIndex((p) => p.category === 'deadline');
  newer.points[deadlineIdx] = {
    ...newer.points[deadlineIdx],
    value: 'November 20',
    quote: 'November 20',
    status: 'confirmed',
    isManualOverride: true,
  };

  // Edit features
  const featuresIdx = newer.points.findIndex((p) => p.category === 'features');
  newer.points[featuresIdx] = {
    ...newer.points[featuresIdx],
    value: 'Booking form only',
    status: 'confirmed',
    isManualOverride: true,
  };

  // Remove pages (confirmed -> missing)
  const pagesIdx = newer.points.findIndex((p) => p.category === 'pages');
  newer.points[pagesIdx] = {
    ...newer.points[pagesIdx],
    value: UNKNOWN_VALUE,
    quote: '',
    status: 'missing',
  };

  const diff = diffDrafts(older, newer);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].category, 'budget');
  assert.equal(diff.contradicted.length, 1);
  assert.equal(diff.contradicted[0].category, 'deadline');
  assert.equal(diff.edited.length, 1);
  assert.equal(diff.edited[0].category, 'features');
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.removed[0].category, 'pages');

  assert.ok(diff.criticalChanges.includes('budget'));
  assert.ok(diff.criticalChanges.includes('deadline'));
  assert.ok(diff.criticalChanges.includes('features'));
});

test('createVersion creates immutable snapshots and handles storage errors gracefully', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  } as unknown as Storage;

  const draft1 = createSampleDraft();
  const v1 = createVersion(draft1, 'V1', mockStorage);
  assert.equal(v1.ok, true);

  // Mutate draft1 after saving v1
  draft1.rawText = 'Completely different message';
  draft1.points[0].value = 'Changed later';
  const storedList = JSON.parse(store.get('briefready:versions:v1')!);
  assert.notEqual(storedList[0].draft.rawText, 'Completely different message');

  // Failing storage returns ok: false with error message
  const failingStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('SecurityError');
    },
  } as unknown as Storage;

  const failedSave = createVersion(draft1, 'V2', failingStorage);
  assert.equal(failedSave.ok, false);
  assert.match(failedSave.error || '', /QuotaExceededError/);

  const failedClear = clearProjectStorage(failingStorage);
  assert.equal(failedClear.ok, false);
  assert.match(failedClear.error || '', /SecurityError/);
});

test('fetchLlmWith503Retry retries once after 2000ms on 503 and returns 503 if still busy', async () => {
  const controller = new AbortController();
  const delays: number[] = [];
  let calls = 0;

  const mockSleep = async (ms: number) => {
    delays.push(ms);
  };

  // Case 1: 503 -> 200 succeeds on retry
  const mockFetchRecover = (async () => {
    calls += 1;
    return new Response(calls === 1 ? 'busy' : '{"points":[]}', {
      status: calls === 1 ? 503 : 200,
    });
  }) as typeof fetch;

  const recovered = await fetchLlmWith503Retry(
    'https://example.test/v1/chat/completions',
    { method: 'POST' },
    controller.signal,
    mockFetchRecover,
    mockSleep
  );
  assert.equal(calls, 2);
  assert.deepEqual(delays, [2000]);
  assert.equal(recovered.status, 200);

  // Case 2: 503 -> 503 retries only once
  calls = 0;
  delays.length = 0;
  const mockFetchStillBusy = (async () => {
    calls += 1;
    return new Response('busy', { status: 503 });
  }) as typeof fetch;

  const stillBusy = await fetchLlmWith503Retry(
    'https://example.test/v1/chat/completions',
    { method: 'POST' },
    controller.signal,
    mockFetchStillBusy,
    mockSleep
  );
  assert.equal(calls, 2);
  assert.deepEqual(delays, [2000]);
  assert.equal(stillBusy.status, 503);

  // Case 3: 500 does not retry
  calls = 0;
  delays.length = 0;
  const mockFetch500 = (async () => {
    calls += 1;
    return new Response('error', { status: 500 });
  }) as typeof fetch;

  const err500 = await fetchLlmWith503Retry(
    'https://example.test/v1/chat/completions',
    { method: 'POST' },
    controller.signal,
    mockFetch500,
    mockSleep
  );
  assert.equal(calls, 1);
  assert.deepEqual(delays, []);
  assert.equal(err500.status, 500);
});

test('masks short phone numbers like 555-0194 without masking prices, dates, or char counts', () => {
  const input =
    'Call 555-0194. Budget is $5,000 (max 12000 chars) by 2026-12-31 or 12-31-2026.';
  const { masked, counts, tokens } = maskSensitiveText(input, []);

  assert.equal(counts.phones, 1);
  assert.ok(masked.includes('[PHONE_1]'));
  assert.ok(!masked.includes('555-0194'));
  assert.ok(masked.includes('$5,000'));
  assert.ok(masked.includes('12000'));
  assert.ok(masked.includes('2026-12-31'));
  assert.ok(masked.includes('12-31-2026'));
  assert.equal(unmaskText(masked, tokens), input);
});

test('separates mid-line Client: and Dev: labels so freelancer text is never sent or quoted', () => {
  const chat =
    'Client: We need a 4-page site. Dev: Should we add a portal and $10,000 budget? Client: Launch by Nov 10.';
  const payload = preparePayloadForApi(chat, '');

  assert.equal(payload.hasChatLabels, true);
  assert.equal(payload.freelancerLines.length, 1);
  assert.ok(payload.maskedText.includes('We need a 4-page site.'));
  assert.ok(payload.maskedText.includes('Launch by Nov 10.'));
  assert.ok(!payload.maskedText.includes('Should we add a portal'));

  const verifiedFromDev = verifyBriefPoint(payload.clientText, {
    id: 'pt-budget',
    category: 'budget',
    label: 'Budget',
    value: '$10,000 budget',
    quote: '$10,000 budget',
    spans: [],
    status: 'confirmed',
  });
  assert.equal(verifiedFromDev.status, 'unclear');
  assert.equal(verifiedFromDev.quote, '');
});

test('flags partial or pending phrases like mostly ready and still designing as Unclear', () => {
  const clientText = 'Our copy is mostly ready and we are still designing the brand.';
  const copyPoint = verifyBriefPoint(clientText, {
    id: 'pt-content',
    category: 'content',
    label: 'Content',
    value: 'Copy is mostly ready',
    quote: 'copy is mostly ready',
    spans: [],
    status: 'confirmed',
  });
  assert.equal(copyPoint.status, 'unclear');

  const designPoint = verifyBriefPoint(clientText, {
    id: 'pt-dod',
    category: 'definition of done',
    label: 'Definition of done',
    value: 'Brand assets',
    quote: 'still designing the brand',
    spans: [],
    status: 'confirmed',
  });
  assert.equal(designPoint.status, 'unclear');
});

test('flags unfilled placeholders like [number] or [date] as Unclear while ignoring masking tokens', () => {
  assert.equal(findUnfilledPlaceholder('Launch by [date] with [number] pages'), '[date]');
  assert.equal(
    findUnfilledPlaceholder('Contact [NAME_1] at [EMAIL_1] or [PHONE_1]'),
    null
  );

  const clientText =
    'We need [number] pages by [date]. Contact [NAME_1] at [EMAIL_1] or [PHONE_1].';

  const pagesWithPlaceholder = verifyBriefPoint(clientText, {
    id: 'pt-pages',
    category: 'pages',
    label: 'Pages',
    value: '[number] pages',
    quote: '[number] pages',
    spans: [],
    status: 'confirmed',
  });
  assert.equal(pagesWithPlaceholder.status, 'unclear');

  const deadlineWithPlaceholder = verifyBriefPoint(clientText, {
    id: 'pt-deadline',
    category: 'deadline',
    label: 'Deadline',
    value: 'Launch by [date]',
    quote: 'by [date]',
    spans: [],
    status: 'confirmed',
  });
  assert.equal(deadlineWithPlaceholder.status, 'unclear');

  const maskedTokenPoint = verifyBriefPoint(clientText, {
    id: 'pt-features',
    category: 'features',
    label: 'Features',
    value: 'Contact [NAME_1] at [EMAIL_1] or [PHONE_1]',
    quote: 'Contact [NAME_1] at [EMAIL_1] or [PHONE_1]',
    spans: [],
    status: 'confirmed',
  });
  assert.equal(maskedTokenPoint.status, 'confirmed');
});

test('flags content "to be delivered" as Unclear', () => {
  const clientText = 'All page copy and photos are still to be delivered next month.';
  const contentPoint = verifyBriefPoint(clientText, {
    id: 'pt-content',
    category: 'content',
    label: 'Content',
    value: 'Copy and photos to be delivered',
    quote: 'copy and photos are still to be delivered',
    spans: [],
    status: 'confirmed',
  });
  assert.equal(contentPoint.status, 'unclear');
});

test('processQuestionReply sets fromReply, empty spans, preserves status on re-verify, and separates Later items', () => {
  const sample = createSampleDraft();
  const featuresQ = sample.questions.find((q) => q.pointId === 'pt-features')!;
  const reply =
    'Launch: Before-and-after portfolio, 30-minute consultation booking, About page, and short Contact form; Later: client portal, blog, and advanced filtering.';

  const res = processQuestionReply(sample, featuresQ.id, reply);
  const updatedFeatures = res.updatedDraft.points.find((p) => p.id === 'pt-features')!;
  const laterItem = res.updatedDraft.points.find((p) => p.decision === 'later')!;

  assert.equal(updatedFeatures.fromReply, true);
  assert.deepEqual(updatedFeatures.spans, []);
  assert.equal(updatedFeatures.status, 'confirmed');

  assert.ok(laterItem);
  assert.equal(laterItem.fromReply, true);
  assert.deepEqual(laterItem.spans, []);
  assert.match(laterItem.value, /client portal, blog, and advanced filtering/);

  // Re-verification against original message + saved questions preserves status & empty spans
  const reverified = verifyBriefPoints(
    sample.rawText,
    res.updatedDraft.points,
    res.updatedDraft.questions
  );
  const reverifiedFeatures = reverified.find((p) => p.id === 'pt-features')!;
  const reverifiedDeadline = reverified.find((p) => p.id === 'pt-deadline')!;
  assert.equal(reverifiedFeatures.status, 'confirmed');
  assert.deepEqual(reverifiedFeatures.spans, []);
  assert.ok(reverifiedDeadline.spans.length > 0);

  // Later items are excluded from Safe to start and appear under ## Later
  const buckets = splitBriefBuckets(reverified);
  assert.ok(!buckets.safeToStart.some((p) => p.decision === 'later'));
  assert.equal(buckets.later.length, 1);

  const md = formatBriefMarkdown({ ...res.updatedDraft, points: reverified });
  assert.match(md, /## Later/);
  assert.ok(!md.split('## Later')[0].includes('client portal, blog, and advanced filtering'));
});
