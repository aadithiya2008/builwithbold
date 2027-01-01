import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  buildLocalFallbackBrief,
  buildQuestionsFromPoints,
  clearProjectStorage,
  createSampleDraft,
  createVersion,
  deleteVersion,
  diffDrafts,
  formatBriefMarkdown,
  getProgressCounts,
  hasTextChanged,
  hydrateExtractedPoints,
  loadDraft,
  loadVersions,
  MAX_CLIENT_CHARS,
  MAX_QUESTIONS,
  preparePayloadForApi,
  processQuestionReply,
  saveDraft,
  splitBriefBuckets,
  UNKNOWN_VALUE,
  validateExtractedJson,
  verifyBriefPoints,
  type BriefDraft,
  type BriefPoint,
  type BriefVersion,
  type DiffEntry,
  type PointDecision,
  type PointStatus,
  type QuestionGroup,
  type QuestionState,
} from './logic';

type TopTabId = 'workspace' | 'details';
type StatusFilter = 'all' | PointStatus;

const TOP_TABS: { id: TopTabId; label: string }[] = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'details', label: 'Details' },
];

const GROUP_LABELS: Record<QuestionGroup, string> = {
  scope: 'Scope',
  deadline_budget: 'Deadline & Budget',
  design: 'Design',
};

function StatusIcon({ status }: { status: PointStatus }) {
  if (status === 'confirmed') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M5.2 8.2L7.1 10.1L10.9 6.1"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (status === 'unclear') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 4.8V8.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="8" cy="11" r="0.85" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.3 8H10.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function StatusBadge({ status, count }: { status: PointStatus; count?: number }) {
  const label =
    status === 'confirmed' ? 'Confirmed' : status === 'unclear' ? 'Unclear' : 'Missing';
  return (
    <span className={`status-badge status-badge--${status}`}>
      <StatusIcon status={status} />
      <span>{count !== undefined ? `${count} ${label}` : label}</span>
    </span>
  );
}

function LockIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M5.2 7V5.2C5.2 3.65 6.45 2.4 8 2.4C9.55 2.4 10.8 3.65 10.8 5.2V7"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  );
}

const COLUMN_RATIOS_KEY = 'briefready:column-ratios:v1';
const DEFAULT_COLUMN_RATIOS: [number, number, number] = [1, 2, 1];
const MIN_COL_WIDTHS: [number, number, number] = [220, 360, 220];

function loadColumnRatios(): [number, number, number] {
  try {
    const raw = window.localStorage.getItem(COLUMN_RATIOS_KEY);
    if (!raw) return DEFAULT_COLUMN_RATIOS;
    const parsed = JSON.parse(raw) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.length === 3 &&
      parsed.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0.1)
    ) {
      return [parsed[0], parsed[1], parsed[2]];
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_COLUMN_RATIOS;
}

function saveColumnRatios(ratios: [number, number, number]): string | null {
  try {
    window.localStorage.setItem(COLUMN_RATIOS_KEY, JSON.stringify(ratios));
    return null;
  } catch (err) {
    return err instanceof Error
      ? `Could not save column layout to localStorage: ${err.message}`
      : 'Could not save column layout to localStorage.';
  }
}

export default function App() {
  const [draft, setDraft] = useState<BriefDraft>(() => loadDraft() ?? createSampleDraft());
  const [versions, setVersions] = useState<BriefVersion[]>(() => loadVersions());
  const [columnRatios, setColumnRatios] = useState<[number, number, number]>(() =>
    loadColumnRatios()
  );
  const [topTab, setTopTab] = useState<TopTabId>('workspace');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [briefFilter, setBriefFilter] = useState<StatusFilter>('all');
  const [isEditingSource, setIsEditingSource] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [replyNotice, setReplyNotice] = useState<string | null>(null);
  const [activePointId, setActivePointId] = useState<string | null>(null);
  const [editingPointId, setEditingPointId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editQuote, setEditQuote] = useState('');
  const [editStatus, setEditStatus] = useState<PointStatus>('unclear');
  const [editDecision, setEditDecision] = useState<PointDecision>('active');
  const [newQuestion, setNewQuestion] = useState('');
  const [versionLabel, setVersionLabel] = useState('');
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [confirmDeleteProject, setConfirmDeleteProject] = useState(false);
  const [compareOlderId, setCompareOlderId] = useState<string>('');
  const [compareNewerId, setCompareNewerId] = useState<string>('');

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const briefPointRefs = useRef<Record<string, HTMLElement | null>>({});
  const quoteRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const colRefs = useRef<[HTMLElement | null, HTMLElement | null, HTMLElement | null]>([
    null,
    null,
    null,
  ]);

  const prepared = preparePayloadForApi(draft.rawText, draft.hideNames);
  const hasResult = draft.points.length > 0;
  const counts = getProgressCounts(draft.points);
  const buckets = splitBriefBuckets(draft.points);
  const generatedBrief = formatBriefMarkdown(draft);
  const briefEditorValue = draft.customBriefText ?? generatedBrief;
  const textChanged = hasTextChanged(draft.rawText, draft.lastAnalyzedText);
  const showChangedWarning = textChanged && draft.lastAnalyzedText.trim().length > 0;
  const isOverLimit = prepared.maskedText.length > MAX_CLIENT_CHARS;

  function persistRatios(next: [number, number, number]) {
    setColumnRatios(next);
    const err = saveColumnRatios(next);
    if (err) setErrorMessage(err);
  }

  function startColumnResize(dividerIndex: 0 | 1, startX: number) {
    const leftEl = colRefs.current[dividerIndex];
    const rightEl = colRefs.current[dividerIndex + 1];
    if (!leftEl || !rightEl) return;

    const startLeftW = leftEl.getBoundingClientRect().width;
    const startRightW = rightEl.getBoundingClientRect().width;
    const totalW = startLeftW + startRightW;
    const minLeft = MIN_COL_WIDTHS[dividerIndex];
    const minRight = MIN_COL_WIDTHS[dividerIndex + 1];
    if (totalW < minLeft + minRight) return;

    const startRatios: [number, number, number] = [...columnRatios];
    const pairSum = startRatios[dividerIndex] + startRatios[dividerIndex + 1];
    let latestRatios: [number, number, number] = [...startRatios];

    const onMove = (e: PointerEvent) => {
      const delta = e.clientX - startX;
      const clampedLeft = Math.min(totalW - minRight, Math.max(minLeft, startLeftW + delta));
      const newLeftRatio = (clampedLeft / totalW) * pairSum;
      const newRightRatio = pairSum - newLeftRatio;

      latestRatios = [...startRatios];
      latestRatios[dividerIndex] = newLeftRatio;
      latestRatios[dividerIndex + 1] = newRightRatio;
      setColumnRatios(latestRatios);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      persistRatios(latestRatios);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function handleResizerKeyDown(dividerIndex: 0 | 1, event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();

    const leftEl = colRefs.current[dividerIndex];
    const rightEl = colRefs.current[dividerIndex + 1];
    if (!leftEl || !rightEl) return;

    const startLeftW = leftEl.getBoundingClientRect().width;
    const startRightW = rightEl.getBoundingClientRect().width;
    const totalW = startLeftW + startRightW;
    const minLeft = MIN_COL_WIDTHS[dividerIndex];
    const minRight = MIN_COL_WIDTHS[dividerIndex + 1];
    if (totalW < minLeft + minRight) return;

    const step = event.key === 'ArrowRight' ? 24 : -24;
    const clampedLeft = Math.min(totalW - minRight, Math.max(minLeft, startLeftW + step));
    const pairSum = columnRatios[dividerIndex] + columnRatios[dividerIndex + 1];
    const newLeftRatio = (clampedLeft / totalW) * pairSum;
    const next: [number, number, number] = [...columnRatios];
    next[dividerIndex] = newLeftRatio;
    next[dividerIndex + 1] = pairSum - newLeftRatio;
    persistRatios(next);
  }

  function handleResizerReset() {
    persistRatios([...DEFAULT_COLUMN_RATIOS]);
  }

  useEffect(() => {
    const res = saveDraft(draft);
    if (!res.ok && res.error) {
      setErrorMessage(res.error);
    }
  }, [draft]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TOP_TABS.length;
    else if (event.key === 'ArrowLeft')
      nextIndex = (index - 1 + TOP_TABS.length) % TOP_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = TOP_TABS.length - 1;
    else return;

    event.preventDefault();
    const nextTab = TOP_TABS[nextIndex];
    setTopTab(nextTab.id);
    tabRefs.current[nextIndex]?.focus();
  }

  function focusPointFromSource(pointId: string) {
    setActivePointId(pointId);
    briefPointRefs.current[pointId]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function focusQuoteFromCard(pointId: string) {
    setActivePointId(pointId);
    if (isEditingSource) {
      setIsEditingSource(false);
    }
    window.setTimeout(() => {
      quoteRefs.current[pointId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 0);
  }

  async function handleAnalyzeBrief() {
    setErrorMessage(null);
    if (!prepared.maskedText.trim()) {
      setErrorMessage('Paste a client message before analyzing.');
      return;
    }
    if (isOverLimit) {
      setErrorMessage(
        `Client message exceeds the ${MAX_CLIENT_CHARS.toLocaleString()} character limit.`
      );
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maskedText: prepared.maskedText }),
      });

      let rawJson: unknown = null;
      try {
        rawJson = await response.json();
      } catch {
        rawJson = null;
      }

      const validated = validateExtractedJson(rawJson);
      if (!response.ok || !validated) {
        const apiErr =
          rawJson && typeof rawJson === 'object' && 'error' in rawJson
            ? String((rawJson as { error?: unknown }).error)
            : `AI returned invalid response (${response.status}).`;
        throw new Error(apiErr);
      }

      const verified = hydrateExtractedPoints(
        prepared.clientText,
        prepared.maskedText,
        prepared.segments,
        validated,
        prepared.tokens
      );
      const nextDraft: BriefDraft = {
        ...draft,
        lastAnalyzedText: draft.rawText,
        customBriefText: undefined,
        points: verified,
        questions: buildQuestionsFromPoints(verified),
      };
      setDraft(nextDraft);
      setIsEditingSource(false);
      setBriefFilter('all');
      const verRes = createVersion(nextDraft, `Client update ${versions.length + 1}`);
      if (verRes.data) {
        setVersions((prev) => [verRes.data!, ...prev]);
      }
      if (!verRes.ok && verRes.error) {
        setErrorMessage(verRes.error);
      }
    } catch (err) {
      const fallbackPoints = buildLocalFallbackBrief(prepared.clientText);
      const nextDraft: BriefDraft = {
        ...draft,
        lastAnalyzedText: draft.rawText,
        customBriefText: undefined,
        points: fallbackPoints,
        questions: buildQuestionsFromPoints(fallbackPoints),
      };
      setDraft(nextDraft);
      setIsEditingSource(false);
      setBriefFilter('all');
      const verRes = createVersion(nextDraft, `Client update ${versions.length + 1} (local)`);
      if (verRes.data) {
        setVersions((prev) => [verRes.data!, ...prev]);
      }
      const reason = err instanceof Error ? err.message : 'AI request failed or timed out.';
      setErrorMessage(
        `${reason} Showing the 8-item local checklist and vague-word flags instead.`
      );
    } finally {
      setIsLoading(false);
    }
  }

  function handleLoadSample() {
    setErrorMessage(null);
    setReplyNotice(null);
    setEditingPointId(null);
    setActivePointId(null);
    setIsEditingSource(false);
    setBriefFilter('all');
    setDraft(createSampleDraft());
  }

  function handleClearWorkspace() {
    setErrorMessage(null);
    setReplyNotice(null);
    setEditingPointId(null);
    setActivePointId(null);
    setIsEditingSource(true);
    setBriefFilter('all');
    setDraft({
      rawText: '',
      lastAnalyzedText: '',
      hideNames: '',
      myNotes: '',
      points: [],
      questions: [],
    });
  }

  function startEditingPoint(point: BriefPoint) {
    setEditingPointId(point.id);
    setEditValue(point.value === UNKNOWN_VALUE ? '' : point.value);
    setEditQuote(point.quote);
    setEditStatus(point.status);
    setEditDecision(point.decision ?? 'active');
  }

  function saveEditedPoint(point: BriefPoint) {
    const trimmedVal = editValue.trim();
    const trimmedQuote = editQuote.trim();
    const statusWasOverridden = editStatus !== point.status;
    const isManual = Boolean(point.isManualOverride || statusWasOverridden);

    const updatedPoint: BriefPoint = {
      ...point,
      value: editStatus === 'missing' ? UNKNOWN_VALUE : trimmedVal || UNKNOWN_VALUE,
      quote: editStatus === 'missing' ? '' : trimmedQuote,
      secondaryQuote: undefined,
      spans: [],
      status: editStatus,
      decision: editDecision,
      isManualOverride: isManual,
      reason: isManual ? 'Status or wording manually overridden by reviewer.' : point.reason,
    };

    const nextPoints = draft.points.map((p) => (p.id === point.id ? updatedPoint : p));
    setDraft((prev) => ({
      ...prev,
      customBriefText: undefined,
      points: verifyBriefPoints(prepared.clientText, nextPoints, prev.questions),
    }));
    setEditingPointId(null);
  }

  function handleQuickDecision(pointId: string, decision: PointDecision) {
    setDraft((prev) => ({
      ...prev,
      customBriefText: undefined,
      points: prev.points.map((p) => (p.id === pointId ? { ...p, decision } : p)),
    }));
  }

  function handleQuestionStateChange(id: string, state: QuestionState) {
    setDraft((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => (q.id === id ? { ...q, state } : q)),
    }));
  }

  function handleAnswerChange(id: string, answer: string) {
    setDraft((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => (q.id === id ? { ...q, answer } : q)),
    }));
  }

  function handleVerifyReply(id: string) {
    const target = draft.questions.find((q) => q.id === id);
    if (!target) return;
    const { updatedDraft, maskedReply, addedCount } = processQuestionReply(
      draft,
      id,
      target.answer
    );
    setDraft({ ...updatedDraft, customBriefText: undefined });
    setReplyNotice(
      addedCount > 0
        ? `Reply masked (${maskedReply}) and checked. Added ${addedCount} new ${
            addedCount === 1 ? 'item' : 'items'
          } to Details.`
        : `Reply masked (${maskedReply}) and re-checked against verification rules.`
    );
  }

  function handleAddQuestion() {
    const text = newQuestion.trim();
    if (!text || draft.questions.length >= MAX_QUESTIONS) return;
    setDraft((prev) => ({
      ...prev,
      questions: [
        ...prev.questions,
        {
          id: `q-${Date.now()}`,
          pointId: 'custom',
          group: 'scope',
          question: text,
          state: 'not_asked',
          answer: '',
        },
      ],
    }));
    setNewQuestion('');
  }

  function handleSaveVersion() {
    if (!draft.rawText.trim() && draft.points.length === 0) {
      setErrorMessage('Cannot save an empty brief version.');
      return;
    }
    setErrorMessage(null);
    const res = createVersion(draft, versionLabel);
    if (res.data) {
      setVersions((prev) => [res.data!, ...prev]);
    }
    if (!res.ok && res.error) {
      setErrorMessage(res.error);
    }
    setVersionLabel('');
  }

  function handleRestoreVersion(version: BriefVersion) {
    setErrorMessage(null);
    const { clientText } = preparePayloadForApi(version.draft.rawText, version.draft.hideNames);
    setDraft({
      ...version.draft,
      points: verifyBriefPoints(clientText, version.draft.points, version.draft.questions),
    });
    setTopTab('workspace');
  }

  function handleDeleteVersion(id: string) {
    const res = deleteVersion(id);
    if (res.data) {
      setVersions(res.data);
    }
    if (!res.ok && res.error) {
      setErrorMessage(res.error);
    }
  }

  function handleConfirmDeleteProject() {
    const res = clearProjectStorage();
    if (!res.ok && res.error) {
      setErrorMessage(res.error);
      setConfirmDeleteProject(false);
      return;
    }
    setVersions([]);
    setConfirmDeleteProject(false);
    setCompareOlderId('');
    setCompareNewerId('');
    handleClearWorkspace();
  }

  async function handleCopyBrief() {
    try {
      await navigator.clipboard.writeText(briefEditorValue);
      setCopiedBrief(true);
      window.setTimeout(() => setCopiedBrief(false), 1800);
    } catch {
      setErrorMessage('Clipboard access was blocked by the browser.');
    }
  }

  function handleDownloadPdf() {
    const prevTitle = document.title;
    document.title = 'BriefReady-brief';
    const restore = () => {
      document.title = prevTitle;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    window.setTimeout(restore, 1000);
  }

  function renderInlineBold(text: string): ReactNode {
    const parts = text.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return <strong key={idx}>{part.slice(2, -2)}</strong>;
      }
      return part;
    });
  }

  function renderPrintableBrief(markdown: string): ReactNode {
    const lines = markdown.split(/\r?\n/);
    const nodes: ReactNode[] = [];
    let listItems: ReactNode[] = [];

    const flushList = (keyPrefix: string) => {
      if (listItems.length > 0) {
        nodes.push(
          <ul key={`ul-${keyPrefix}`} className="print-ul">
            {listItems}
          </ul>
        );
        listItems = [];
      }
    };

    lines.forEach((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line) {
        flushList(String(idx));
        return;
      }
      if (line.startsWith('# ')) {
        flushList(String(idx));
        return;
      }
      if (line.startsWith('## ') || line.startsWith('### ')) {
        flushList(String(idx));
        const headingText = line.replace(/^#{2,3}\s+/, '');
        nodes.push(
          <h2 key={`h-${idx}`} className="print-h2">
            {renderInlineBold(headingText)}
          </h2>
        );
        return;
      }
      if (line.startsWith('- ') || line.startsWith('* ')) {
        listItems.push(
          <li key={`li-${idx}`} className="print-li">
            {renderInlineBold(line.slice(2))}
          </li>
        );
        return;
      }
      flushList(String(idx));
      const cleanLine = line.startsWith('> ') ? line.slice(2) : line;
      nodes.push(
        <p key={`p-${idx}`} className="print-p">
          {renderInlineBold(cleanLine)}
        </p>
      );
    });

    flushList('end');
    return nodes;
  }

  function renderHighlightedSource(): ReactNode {
    const text = prepared.clientText;
    if (!text) return 'No client text to highlight.';

    const allSpans = draft.points
      .flatMap((p) =>
        p.spans.map((s) => ({
          start: s.start,
          end: s.end,
          pointId: p.id,
          status: p.status,
          label: p.label,
        }))
      )
      .sort((a, b) => a.start - b.start);

    if (allSpans.length === 0) return text;

    const nodes: ReactNode[] = [];
    let cursor = 0;

    allSpans.forEach((span, idx) => {
      if (span.start < cursor) return;
      if (span.start > cursor) {
        nodes.push(text.slice(cursor, span.start));
      }
      const isActive = activePointId === span.pointId;
      const toneClass =
        span.status === 'confirmed'
          ? 'highlight-mark--confirmed'
          : 'highlight-mark--unclear';
      nodes.push(
        <button
          key={`${span.pointId}-${idx}`}
          ref={(el) => {
            if (el) quoteRefs.current[span.pointId] = el;
          }}
          type="button"
          className={`highlight-mark ${toneClass} ${isActive ? 'highlight-mark--active' : ''}`}
          aria-label={`Highlight for ${span.label}`}
          onMouseEnter={() => setActivePointId(span.pointId)}
          onMouseLeave={() => setActivePointId(null)}
          onFocus={() => setActivePointId(span.pointId)}
          onBlur={() => setActivePointId(null)}
          onClick={() => focusPointFromSource(span.pointId)}
        >
          {text.slice(span.start, span.end)}
        </button>
      );
      cursor = span.end;
    });

    if (cursor < text.length) {
      nodes.push(text.slice(cursor));
    }
    return nodes;
  }

  const visiblePoints =
    statusFilter === 'all'
      ? draft.points
      : draft.points.filter((p) => p.status === statusFilter);

  const unansweredCount = draft.questions.filter((q) => q.state !== 'answered').length;

  const olderVer =
    versions.find((v) => v.id === compareOlderId) ??
    (versions.length >= 2 ? versions[1] : undefined);
  const newerVer =
    versions.find((v) => v.id === compareNewerId) ??
    (versions.length >= 1 ? versions[0] : undefined);
  const diff =
    olderVer && newerVer && olderVer.id !== newerVer.id
      ? diffDrafts(olderVer.draft, newerVer.draft)
      : null;

  const renderDiffGroup = (title: string, entries: DiffEntry[]) =>
    entries.length > 0 && (
      <div className="diff-section">
        <h4 className="diff-section-title">
          {title} ({entries.length})
        </h4>
        {entries.map((entry) => (
          <div key={`${entry.kind}-${entry.key}`} className="diff-grid">
            <div>
              <p className="diff-col-label">Earlier ({olderVer?.label})</p>
              <p className="point-value" style={{ marginBottom: 4 }}>
                <strong>{entry.label}:</strong>{' '}
                {entry.before ? entry.before.value : 'Not present'}
              </p>
              {entry.before && <StatusBadge status={entry.before.status} />}
            </div>
            <div>
              <p className="diff-col-label">Newer ({newerVer?.label})</p>
              <p className="point-value" style={{ marginBottom: 4 }}>
                <strong>{entry.label}:</strong> {entry.after ? entry.after.value : 'Removed'}
              </p>
              {entry.after && <StatusBadge status={entry.after.status} />}
            </div>
          </div>
        ))}
      </div>
    );

  return (
    <>
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-row">
          <div className="brand-group">
            <div className="brand-title-row">
              <h1 className="brand-title">BriefReady</h1>
            </div>
            <p className="brand-tagline">Built By HACK WINNERS</p>
          </div>

          <div className="topbar-meta">
            <span className="privacy-badge">
              <LockIcon />
              <span>Saved locally in browser · Never logged on server</span>
            </span>
          </div>
        </div>

        <nav className="top-tabs" role="tablist" aria-label="Main views">
          {TOP_TABS.map((tab, index) => {
            const count =
              tab.id === 'workspace'
                ? `${counts.confirmed}/${counts.total}`
                : versions.length + buckets.blocked.length + buckets.rejected.length;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                id={`top-tab-${tab.id}`}
                role="tab"
                type="button"
                className="tab"
                aria-selected={topTab === tab.id}
                aria-controls={`top-panel-${tab.id}`}
                tabIndex={topTab === tab.id ? 0 : -1}
                onClick={() => setTopTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
              >
                <span>{tab.label}</span>
                {hasResult && <span className="tab-count">{count}</span>}
              </button>
            );
          })}
        </nav>
      </header>

      {topTab === 'workspace' ? (
        <main
          id="top-panel-workspace"
          role="tabpanel"
          aria-labelledby="top-tab-workspace"
          className="workspace-grid"
          style={{
            gridTemplateColumns: `minmax(220px, ${columnRatios[0]}fr) 12px minmax(360px, ${columnRatios[1]}fr) 12px minmax(220px, ${columnRatios[2]}fr)`,
          }}
        >
          {/* Column 1: Client message, paste box, Hide these names, send preview, AI label, Analyze */}
          <section
            ref={(el) => {
              colRefs.current[0] = el;
            }}
            className="workspace-col workspace-col--narrow workspace-col--left"
            aria-label="Client message and masking"
          >
            <div className="workspace-col-body">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">Client&apos;s Original Message</h2>
                  <p className="panel-subtitle">
                    Paste an email or chat. Personal details are hidden before AI analysis.
                  </p>
                </div>
              </div>

              {showChangedWarning && (
                <div className="warning-banner" role="status">
                  <StatusIcon status="unclear" />
                  <span>
                    Original message changed after analysis. Re-analyze to update quotes and
                    statuses.
                  </span>
                </div>
              )}

              <div className="field-header-row">
                <label htmlFor="client-message" className="field-label" style={{ marginBottom: 0 }}>
                  {hasResult && !isEditingSource
                    ? 'Original message (quotes highlighted)'
                    : 'Pasted request or chat transcript'}
                </label>
                {hasResult &&
                  (!isEditingSource ? (
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => setIsEditingSource(true)}
                    >
                      Edit
                    </button>
                  ) : (
                    !showChangedWarning && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => setIsEditingSource(false)}
                      >
                        Done
                      </button>
                    )
                  ))}
              </div>

              {hasResult && !isEditingSource && !showChangedWarning ? (
                <div
                  className="readonly-message-box"
                  aria-label="Original client message with verified quote highlights"
                >
                  {renderHighlightedSource()}
                </div>
              ) : (
                <textarea
                  id="client-message"
                  className="textarea textarea--message"
                  value={draft.rawText}
                  onChange={(e) => setDraft((prev) => ({ ...prev, rawText: e.target.value }))}
                  placeholder="Paste the client's email or chat transcript (e.g. Client: ... / Freelancer: ...)..."
                />
              )}

              <div className="mask-box">
                <label htmlFor="hide-names" className="field-label">
                  Hide these names (comma or line separated)
                </label>
                <input
                  id="hide-names"
                  className="input"
                  value={draft.hideNames}
                  onChange={(e) => setDraft((prev) => ({ ...prev, hideNames: e.target.value }))}
                  placeholder="e.g. Alder & Stone, Maya"
                />
              </div>

              {prepared.hasChatLabels && (
                <div className="freelancer-note">
                  Separated {prepared.freelancerLines.length} freelancer{' '}
                  {prepared.freelancerLines.length === 1 ? 'line' : 'lines'} from client text. Only
                  client lines are sent and verified.
                </div>
              )}

              <div
                className={`preview-box ${!prepared.maskedText.trim() ? 'preview-box--empty' : ''}`}
                aria-live="polite"
              >
                <div className="preview-header">
                  <span className="preview-label">
                    Preview sent to third-party AI (My notes excluded)
                  </span>
                  {prepared.maskedText.trim() ? (
                    <span className="preview-counts">
                      {prepared.counts.emails} email · {prepared.counts.phones} phone ·{' '}
                      {prepared.counts.names} name masked
                    </span>
                  ) : (
                    <span className="preview-empty-note">Nothing to send yet.</span>
                  )}
                </div>
                {prepared.maskedText.trim() && (
                  <pre className="preview-text">{prepared.maskedText}</pre>
                )}
              </div>
            </div>

            <div className="panel-actions panel-actions--pinned">
              <div className="btn-group">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={handleAnalyzeBrief}
                  disabled={
                    isLoading ||
                    !prepared.maskedText.trim() ||
                    isOverLimit ||
                    (!textChanged && draft.points.length > 0)
                  }
                >
                  {isLoading ? 'Analyzing...' : 'Analyze & Verify'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={handleClearWorkspace}
                >
                  Clear
                </button>
              </div>
              <span className="helper-note">
                {isOverLimit
                  ? `Exceeds ${MAX_CLIENT_CHARS.toLocaleString()} char limit`
                  : textChanged
                    ? 'Text changed — ready to analyze'
                    : `${prepared.maskedText.length.toLocaleString()} / ${MAX_CLIENT_CHARS.toLocaleString()} chars`}
              </span>
            </div>
          </section>

          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize client message and brief columns"
            aria-valuemin={MIN_COL_WIDTHS[0]}
            aria-valuemax={1000}
            aria-valuenow={Math.round(columnRatios[0] * 100)}
            className="col-resizer"
            onPointerDown={(e) => {
              e.preventDefault();
              startColumnResize(0, e.clientX);
            }}
            onKeyDown={(e) => handleResizerKeyDown(0, e)}
            onDoubleClick={handleResizerReset}
          />

          {/* Column 2: The brief, with each point's status shown and two-way quote highlighting */}
          <section
            ref={(el) => {
              colRefs.current[1] = el;
            }}
            className="workspace-col workspace-col--wide"
            aria-label="Verified brief"
          >
            <div className="brief-doc-header">
              <div>
                <h2 className="panel-title">Verified Project Brief</h2>
                <p className="panel-subtitle">
                  Confirmed points only; everything else shows &ldquo;{UNKNOWN_VALUE}&rdquo;.
                </p>
              </div>
              <div className="btn-group">
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={handleCopyBrief}
                  disabled={!hasResult}
                >
                  {copiedBrief ? 'Copied Brief' : 'Copy Brief'}
                </button>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={handleDownloadPdf}
                  disabled={!hasResult}
                >
                  Download PDF
                </button>
              </div>
            </div>

            {errorMessage && (
              <div className="alert" role="alert">
                <div className="alert-content">
                  <StatusIcon status="missing" />
                  <span>{errorMessage}</span>
                </div>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => setErrorMessage(null)}
                >
                  Dismiss
                </button>
              </div>
            )}

            {isLoading ? (
              <div className="loading-state" role="status" aria-live="polite" aria-busy="true">
                <h3>Drafting and verifying brief</h3>
                <p>
                  Sending masked client text to the third-party AI and checking every quote for an
                  exact match.
                </p>
                <div className="skeleton-list" aria-hidden="true">
                  <div className="skeleton-card" />
                  <div className="skeleton-card" />
                  <div className="skeleton-card" />
                </div>
              </div>
            ) : !hasResult ? (
              <div className="empty-state">
                <h3>No client request loaded</h3>
                <p>
                  Paste a client&apos;s message on the left and click Analyze &amp; Verify, or load
                  the sample request to see how BriefReady works.
                </p>
                <button type="button" className="btn btn--primary" onClick={handleLoadSample}>
                  Load sample
                </button>
              </div>
            ) : (
              <>
                <div
                  className="segmented-status-bar"
                  role="group"
                  aria-label="Requirement status"
                >
                  <span className="segmented-status-label">Requirement status</span>
                  <button
                    type="button"
                    className="segment-btn segment-btn--all"
                    aria-pressed={briefFilter === 'all'}
                    onClick={() => setBriefFilter('all')}
                  >
                    <span>
                      Show all ({buckets.safeToStart.length + buckets.waitingOnAnswer.length})
                    </span>
                  </button>
                  {(
                    [
                      ['confirmed', 'Confirmed', counts.confirmed],
                      ['unclear', 'Unclear', counts.unclear],
                      ['missing', 'Missing', counts.missing],
                    ] as const
                  ).map(([statusKey, label, count]) => (
                    <button
                      key={statusKey}
                      type="button"
                      className={`segment-btn segment-btn--${statusKey}`}
                      aria-pressed={briefFilter === statusKey}
                      disabled={count === 0}
                      onClick={() =>
                        setBriefFilter((prev) => (prev === statusKey ? 'all' : statusKey))
                      }
                    >
                      <StatusIcon status={statusKey} />
                      <span>
                        {label} ({count})
                      </span>
                    </button>
                  ))}
                </div>

                {(() => {
                  const filteredSafe =
                    briefFilter === 'all' || briefFilter === 'confirmed'
                      ? buckets.safeToStart
                      : [];
                  const filteredWaiting =
                    briefFilter === 'all'
                      ? buckets.waitingOnAnswer
                      : buckets.waitingOnAnswer.filter((p) => p.status === briefFilter);

                  return (
                    <>
                      {(briefFilter === 'all' || briefFilter === 'confirmed') && (
                        <div className="brief-bucket">
                          <h3 className="brief-bucket-title">
                            Safe to start ({filteredSafe.length})
                          </h3>
                          {filteredSafe.length === 0 ? (
                            <p className="point-value point-value--missing">{UNKNOWN_VALUE}</p>
                          ) : (
                            <div className="point-list">
                              {filteredSafe.map((point) => {
                                const isActive = activePointId === point.id;
                                const hasQuote = Boolean(point.quote || point.secondaryQuote);
                                return (
                                  <article
                                    key={point.id}
                                    ref={(el) => {
                                      briefPointRefs.current[point.id] = el;
                                    }}
                                    tabIndex={0}
                                    className={`point-card point-card--${point.status} ${isActive ? 'point-card--active' : ''}`}
                                    onMouseEnter={() => setActivePointId(point.id)}
                                    onMouseLeave={() => setActivePointId(null)}
                                    onFocus={() => setActivePointId(point.id)}
                                    onBlur={() => setActivePointId(null)}
                                    onClick={() => {
                                      if (!point.fromReply) {
                                        focusQuoteFromCard(point.id);
                                      } else {
                                        setActivePointId(point.id);
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (!point.fromReply) {
                                          focusQuoteFromCard(point.id);
                                        } else {
                                          setActivePointId(point.id);
                                        }
                                      }
                                    }}
                                  >
                                    <div className="point-card-top">
                                      <span className="point-label">{point.label}</span>
                                      <div className="btn-group">
                                        {point.isManualOverride && (
                                          <span className="manual-pill">Manual</span>
                                        )}
                                        <StatusBadge status={point.status} />
                                      </div>
                                    </div>
                                    <p className="point-value">{point.value}</p>
                                    {hasQuote ? (
                                      <blockquote className="quote-box">
                                        {point.fromReply && (
                                          <span className="diff-col-label" style={{ display: 'block' }}>
                                            From client reply
                                          </span>
                                        )}
                                        &ldquo;{point.quote}&rdquo;
                                      </blockquote>
                                    ) : (
                                      <p className="no-quote-note">No quote in message</p>
                                    )}
                                  </article>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {(briefFilter === 'all' || briefFilter === 'confirmed') &&
                        buckets.later.length > 0 && (
                          <div className="brief-bucket">
                            <h3 className="brief-bucket-title">
                              Later ({buckets.later.length})
                            </h3>
                            <div className="point-list">
                              {buckets.later.map((point) => (
                                <article
                                  key={point.id}
                                  className={`point-card point-card--${point.status}`}
                                >
                                  <div className="point-card-top">
                                    <span className="point-label">{point.label}</span>
                                    <div className="btn-group">
                                      <span className="manual-pill">Later</span>
                                      <StatusBadge status={point.status} />
                                    </div>
                                  </div>
                                  <p className="point-value">{point.value}</p>
                                  {point.quote && (
                                    <blockquote className="quote-box">
                                      {point.fromReply && (
                                        <span className="diff-col-label" style={{ display: 'block' }}>
                                          From client reply
                                        </span>
                                      )}
                                      &ldquo;{point.quote}&rdquo;
                                    </blockquote>
                                  )}
                                </article>
                              ))}
                            </div>
                          </div>
                        )}

                      {briefFilter !== 'confirmed' && (
                        <div className="brief-bucket">
                          <h3 className="brief-bucket-title">
                            Waiting on an answer ({filteredWaiting.length})
                          </h3>
                          {filteredWaiting.length === 0 ? (
                            <p className="helper-note">Nothing waiting on an answer.</p>
                          ) : (
                            <div className="point-list">
                              {filteredWaiting.map((point) => {
                                const isActive = activePointId === point.id;
                                const hasQuote = Boolean(point.quote || point.secondaryQuote);
                                return (
                                  <article
                                    key={point.id}
                                    ref={(el) => {
                                      briefPointRefs.current[point.id] = el;
                                    }}
                                    tabIndex={0}
                                    className={`point-card point-card--${point.status} ${isActive ? 'point-card--active' : ''}`}
                                    onMouseEnter={() => setActivePointId(point.id)}
                                    onMouseLeave={() => setActivePointId(null)}
                                    onFocus={() => setActivePointId(point.id)}
                                    onBlur={() => setActivePointId(null)}
                                    onClick={() => focusQuoteFromCard(point.id)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        focusQuoteFromCard(point.id);
                                      }
                                    }}
                                  >
                                    <div className="point-card-top">
                                      <span className="point-label">{point.label}</span>
                                      <div className="btn-group">
                                        {point.isManualOverride && (
                                          <span className="manual-pill">Manual</span>
                                        )}
                                        <StatusBadge status={point.status} />
                                      </div>
                                    </div>
                                    <p className="point-value point-value--missing">
                                      {UNKNOWN_VALUE}
                                    </p>
                                    {hasQuote ? (
                                      <>
                                        {point.quote && (
                                          <blockquote className="quote-box">
                                            {point.fromReply && (
                                              <span
                                                className="diff-col-label"
                                                style={{ display: 'block' }}
                                              >
                                                From client reply
                                              </span>
                                            )}
                                            &ldquo;{point.quote}&rdquo;
                                          </blockquote>
                                        )}
                                        {point.secondaryQuote && (
                                          <blockquote className="quote-box">
                                            &ldquo;{point.secondaryQuote}&rdquo;
                                          </blockquote>
                                        )}
                                      </>
                                    ) : (
                                      <p className="no-quote-note">No quote in message</p>
                                    )}
                                    {point.reason && (
                                      <p className="reason-note">{point.reason}</p>
                                    )}
                                  </article>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  );
                })()}

                <div className="mask-box">
                  <div className="preview-header">
                    <label htmlFor="editable-brief" className="field-label" style={{ margin: 0 }}>
                      Editable Brief Copy
                    </label>
                    {draft.customBriefText !== undefined && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() =>
                          setDraft((prev) => ({ ...prev, customBriefText: undefined }))
                        }
                      >
                        Reset from verified points
                      </button>
                    )}
                  </div>
                  <textarea
                    id="editable-brief"
                    className="textarea textarea--brief"
                    value={briefEditorValue}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, customBriefText: e.target.value }))
                    }
                  />
                </div>
              </>
            )}
          </section>

          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize brief and questions columns"
            aria-valuemin={MIN_COL_WIDTHS[1]}
            aria-valuemax={1000}
            aria-valuenow={Math.round(columnRatios[1] * 100)}
            className="col-resizer"
            onPointerDown={(e) => {
              e.preventDefault();
              startColumnResize(1, e.clientX);
            }}
            onKeyDown={(e) => handleResizerKeyDown(1, e)}
            onDoubleClick={handleResizerReset}
          />

          {/* Column 3: AI questions, their states and reply boxes */}
          <section
            ref={(el) => {
              colRefs.current[2] = el;
            }}
            className="workspace-col workspace-col--narrow"
            aria-label="AI questions"
          >
            <div className="panel-header">
              <div>
                <h2 className="panel-title">
                  {hasResult ? `Questions (${unansweredCount} open)` : 'Questions'}
                </h2>
                <p className="panel-subtitle">
                  Ordered: scope, deadline &amp; budget, then design.
                </p>
              </div>
            </div>

            {replyNotice && (
              <div className="warning-banner" role="status">
                <StatusIcon status="confirmed" />
                <span>{replyNotice}</span>
              </div>
            )}

            <div className="version-form">
              <label htmlFor="new-question" className="field-label" style={{ display: 'none' }}>
                Add follow-up question
              </label>
              <input
                id="new-question"
                className="input"
                value={newQuestion}
                onChange={(e) => setNewQuestion(e.target.value)}
                placeholder={
                  !hasResult
                    ? 'Analyse a message first...'
                    : draft.questions.length >= MAX_QUESTIONS
                      ? `Max ${MAX_QUESTIONS} questions reached`
                      : 'Add a plain-language question...'
                }
                disabled={!hasResult || draft.questions.length >= MAX_QUESTIONS}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddQuestion();
                }}
              />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={handleAddQuestion}
                disabled={!hasResult || draft.questions.length >= MAX_QUESTIONS}
              >
                Add
              </button>
            </div>

            {!hasResult ? (
              <div className="empty-state">
                <h3>Analyse a message to get questions.</h3>
                <p>Follow-up questions appear here once a client message is analysed.</p>
              </div>
            ) : draft.questions.length === 0 ? (
              <div className="empty-state">
                <h3>No open questions</h3>
                <p>All 8 checklist items are confirmed or marked.</p>
              </div>
            ) : (
              <div className="point-list">
                {draft.questions.map((q) => (
                  <article
                    key={q.id}
                    className={`question-card ${
                      q.state === 'answered' ? 'question-card--resolved' : ''
                    }`}
                  >
                    <div className="question-header">
                      <span className="question-group-pill">{GROUP_LABELS[q.group]}</span>
                      <select
                        aria-label={`State for question: ${q.question}`}
                        className="select-sm"
                        value={q.state}
                        onChange={(e) =>
                          handleQuestionStateChange(q.id, e.target.value as QuestionState)
                        }
                      >
                        <option value="not_asked">Not asked</option>
                        <option value="asked">Asked</option>
                        <option value="answered">Answered</option>
                      </select>
                    </div>

                    <p className="question-text">{q.question}</p>

                    <div className="version-form" style={{ marginBottom: 0 }}>
                      <input
                        className="input"
                        value={q.answer}
                        onChange={(e) => handleAnswerChange(q.id, e.target.value)}
                        placeholder="Paste or type client's reply..."
                        aria-label={`Reply for: ${q.question}`}
                      />
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={() => handleVerifyReply(q.id)}
                        disabled={!q.answer.trim()}
                      >
                        Verify reply
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </main>
      ) : (
        <main
          id="top-panel-details"
          role="tabpanel"
          aria-labelledby="top-tab-details"
          className="details-grid"
        >
          {/* Left column in Details: My Notes + Blocked & Rejected + Versions + Delete project */}
          <div className="left-column">
            <section className="panel" aria-label="My notes">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">My Notes</h2>
                  <p className="panel-subtitle">
                    Private scratchpad stored only in your browser. Never sent to the AI.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => setConfirmDeleteProject(true)}
                >
                  Delete project
                </button>
              </div>

              {confirmDeleteProject && (
                <div className="confirm-bar" role="alertdialog" aria-label="Confirm delete project">
                  <span>
                    Delete this project? This permanently clears the current draft, notes, and all
                    saved versions from localStorage.
                  </span>
                  <div className="btn-group">
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={handleConfirmDeleteProject}
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => setConfirmDeleteProject(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <label htmlFor="my-notes" className="field-label">
                Internal notes
              </label>
              <textarea
                id="my-notes"
                className="textarea textarea--notes"
                value={draft.myNotes}
                onChange={(e) => setDraft((prev) => ({ ...prev, myNotes: e.target.value }))}
                placeholder="Add reminders, scope boundaries, or follow-up thoughts..."
              />
            </section>

            <section className="panel" aria-label="Blocked and rejected items">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">Blocked &amp; Rejected</h2>
                  <p className="panel-subtitle">
                    Items explicitly set as Blocked or Rejected by you.
                  </p>
                </div>
              </div>

              <div className="brief-bucket">
                <h3 className="brief-bucket-title">Blocked ({buckets.blocked.length})</h3>
                {buckets.blocked.length === 0 ? (
                  <p className="helper-note">No blocked items.</p>
                ) : (
                  <div className="brief-section-list">
                    {buckets.blocked.map((point) => (
                      <div key={point.id} className="brief-row">
                        <div className="brief-row-head">
                          <strong>{point.label}</strong>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => handleQuickDecision(point.id, 'active')}
                          >
                            Unblock
                          </button>
                        </div>
                        <p className="point-value">
                          {point.status === 'confirmed' ? point.value : UNKNOWN_VALUE}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="brief-bucket" style={{ marginBottom: 0 }}>
                <h3 className="brief-bucket-title">Rejected ({buckets.rejected.length})</h3>
                {buckets.rejected.length === 0 ? (
                  <p className="helper-note">No rejected items.</p>
                ) : (
                  <div className="brief-section-list">
                    {buckets.rejected.map((point) => (
                      <div key={point.id} className="brief-row">
                        <div className="brief-row-head">
                          <strong>{point.label}</strong>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => handleQuickDecision(point.id, 'active')}
                          >
                            Restore
                          </button>
                        </div>
                        <p className="point-value">
                          {point.status === 'confirmed' ? point.value : UNKNOWN_VALUE}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            <section className="panel" aria-label="Versions">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">Versions ({versions.length})</h2>
                  <p className="panel-subtitle">
                    Immutable snapshots stored in localStorage. Earlier versions are never
                    modified.
                  </p>
                </div>
              </div>

              <div className="version-form">
                <label htmlFor="version-label" className="field-label" style={{ display: 'none' }}>
                  Version label
                </label>
                <input
                  id="version-label"
                  className="input"
                  value={versionLabel}
                  onChange={(e) => setVersionLabel(e.target.value)}
                  placeholder="Snapshot label (e.g. Initial intake review)"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveVersion();
                  }}
                />
                <button type="button" className="btn btn--primary" onClick={handleSaveVersion}>
                  Save snapshot
                </button>
              </div>

              {versions.length >= 2 && (
                <div className="diff-controls">
                  <label htmlFor="compare-older" className="field-label" style={{ margin: 0 }}>
                    Compare:
                  </label>
                  <select
                    id="compare-older"
                    className="select-sm"
                    value={olderVer?.id ?? ''}
                    onChange={(e) => setCompareOlderId(e.target.value)}
                  >
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                  <span className="helper-note">vs</span>
                  <select
                    aria-label="Newer version to compare"
                    className="select-sm"
                    value={newerVer?.id ?? ''}
                    onChange={(e) => setCompareNewerId(e.target.value)}
                  >
                    {versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {diff && diff.criticalChanges.length > 0 && (
                <div className="warning-banner" role="status">
                  <StatusIcon status="unclear" />
                  <span>
                    Warning: Changes detected in <strong>{diff.criticalChanges.join(', ')}</strong>.
                    Review before proceeding.
                  </span>
                </div>
              )}

              {diff && (
                <>
                  {renderDiffGroup('Contradicted', diff.contradicted)}
                  {renderDiffGroup('Added', diff.added)}
                  {renderDiffGroup('Edited', diff.edited)}
                  {renderDiffGroup('Removed', diff.removed)}
                </>
              )}

              {versions.length === 0 ? (
                <div className="empty-state">
                  <h3>No saved versions yet</h3>
                  <p>Save a snapshot or analyze a new client message to create one.</p>
                </div>
              ) : (
                <div className="point-list">
                  {versions.map((ver) => {
                    const verCounts = getProgressCounts(ver.draft.points);
                    return (
                      <article key={ver.id} className="version-card">
                        <div>
                          <p className="version-title">{ver.label}</p>
                          <p className="version-meta">
                            {new Date(ver.createdAt).toLocaleString()} · {verCounts.confirmed}{' '}
                            confirmed, {verCounts.unclear} unclear, {verCounts.missing} missing
                          </p>
                        </div>
                        <div className="btn-group">
                          <button
                            type="button"
                            className="btn btn--sm"
                            onClick={() => handleRestoreVersion(ver)}
                          >
                            Restore
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => handleDeleteVersion(ver.id)}
                          >
                            Delete
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right column in Details: Checklist editing & status overrides */}
          <section className="panel" aria-label="Checklist editing and status overrides">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">Checklist Editing &amp; Status Overrides</h2>
                <p className="panel-subtitle">
                  Edit requirement text, supporting quotes, or override status (labeled as Manual).
                </p>
              </div>
            </div>

            <div className="filter-row">
              <div className="filter-pills" role="group" aria-label="Filter by status">
                {(
                  [
                    ['all', `All (${counts.total})`],
                    ['confirmed', `Confirmed (${counts.confirmed})`],
                    ['unclear', `Unclear (${counts.unclear})`],
                    ['missing', `Missing (${counts.missing})`],
                  ] as const
                ).map(([key, text]) => (
                  <button
                    key={key}
                    type="button"
                    className="filter-pill"
                    aria-pressed={statusFilter === key}
                    onClick={() => setStatusFilter(key)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>

            {visiblePoints.length === 0 ? (
              <div className="empty-state">
                <h3>No items match this filter</h3>
                <p>Switch back to All to review the remaining requirements.</p>
                <button type="button" className="btn" onClick={() => setStatusFilter('all')}>
                  Show all items
                </button>
              </div>
            ) : (
              <div className="point-list">
                {visiblePoints.map((point) => {
                  const isEditing = editingPointId === point.id;
                  const decision = point.decision ?? 'active';
                  return (
                    <article key={point.id} className="point-card">
                      <div className="point-card-top">
                        <div className="point-meta">
                          <span className="point-category">{point.category}</span>
                          <span className="point-label">{point.label}</span>
                        </div>
                        <div className="btn-group">
                          {decision === 'blocked' && <span className="manual-pill">Blocked</span>}
                          {decision === 'rejected' && <span className="manual-pill">Rejected</span>}
                          {point.isManualOverride && <span className="manual-pill">Manual</span>}
                          <StatusBadge status={point.status} />
                        </div>
                      </div>

                      <p
                        className={`point-value ${
                          point.status === 'missing' ? 'point-value--missing' : ''
                        }`}
                      >
                        {point.value}
                      </p>

                      {point.quote && (
                        <blockquote className="quote-box">&ldquo;{point.quote}&rdquo;</blockquote>
                      )}

                      {point.secondaryQuote && (
                        <blockquote className="quote-box">
                          &ldquo;{point.secondaryQuote}&rdquo;
                        </blockquote>
                      )}

                      {point.reason && <p className="reason-note">{point.reason}</p>}

                      {isEditing ? (
                        <div className="point-edit-form">
                          <div>
                            <label htmlFor={`edit-status-${point.id}`} className="field-label">
                              Status override (labeled as Manual)
                            </label>
                            <select
                              id={`edit-status-${point.id}`}
                              className="input"
                              value={editStatus}
                              onChange={(e) => setEditStatus(e.target.value as PointStatus)}
                            >
                              <option value="confirmed">Confirmed</option>
                              <option value="unclear">Unclear</option>
                              <option value="missing">Missing</option>
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`edit-decision-${point.id}`} className="field-label">
                              Work decision
                            </label>
                            <select
                              id={`edit-decision-${point.id}`}
                              className="input"
                              value={editDecision}
                              onChange={(e) => setEditDecision(e.target.value as PointDecision)}
                            >
                              <option value="active">Active</option>
                              <option value="later">Later</option>
                              <option value="blocked">Blocked</option>
                              <option value="rejected">Rejected</option>
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`edit-val-${point.id}`} className="field-label">
                              Requirement summary (leave blank for &ldquo;{UNKNOWN_VALUE}&rdquo;)
                            </label>
                            <input
                              id={`edit-val-${point.id}`}
                              className="input"
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                            />
                          </div>
                          <div>
                            <label htmlFor={`edit-quote-${point.id}`} className="field-label">
                              Exact supporting quote from client message
                            </label>
                            <input
                              id={`edit-quote-${point.id}`}
                              className="input"
                              value={editQuote}
                              onChange={(e) => setEditQuote(e.target.value)}
                              placeholder="Paste an exact substring to confirm"
                            />
                          </div>
                          <div className="btn-group">
                            <button
                              type="button"
                              className="btn btn--primary btn--sm"
                              onClick={() => saveEditedPoint(point)}
                            >
                              Save decision
                            </button>
                            <button
                              type="button"
                              className="btn btn--sm"
                              onClick={() => setEditingPointId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="btn-group">
                          <button
                            type="button"
                            className="btn btn--sm"
                            onClick={() => startEditingPoint(point)}
                          >
                            Edit decision
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() =>
                              handleQuickDecision(
                                point.id,
                                decision === 'blocked' ? 'active' : 'blocked'
                              )
                            }
                          >
                            {decision === 'blocked' ? 'Unblock' : 'Mark Blocked'}
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() =>
                              handleQuickDecision(
                                point.id,
                                decision === 'rejected' ? 'active' : 'rejected'
                              )
                            }
                          >
                            {decision === 'rejected' ? 'Restore' : 'Reject'}
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      )}
    </div>
    <article className="print-brief" aria-hidden="true">
      <header className="print-brief-header">
        <h1 className="print-brief-title">Project Brief</h1>
        <p className="print-brief-meta">
          {new Date().toLocaleDateString()} · Built By HACK WINNERS
        </p>
      </header>
      <div>{renderPrintableBrief(briefEditorValue)}</div>
    </article>
  </>
  );
}
