import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Globe,
  Lightbulb,
  Link2,
  Loader2,
  RotateCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { ItemKind, Project, ProjectItemRole, XFetchSource, XFetchStatus } from '../../../src/types';
import { api } from '../api';
import { readCaptureAutoSaveMs } from '../hooks/useCaptureAutoSave';
import { useGrowFrom } from '../hooks/useGrowFrom';
import { useScrollLock } from '../hooks/useScrollLock';
import { KIND_LABELS, KIND_ORDER, ROLE_LABELS, ROLE_SELECT_ORDER } from '../labels';
import { findHttpUrl, isCompleteHttpUrl } from '../utils';

/** How the dialog names the way an X post was read. */
const X_SOURCE_LABELS: Record<XFetchSource, string> = {
  x_api: 'X API',
  fxtwitter: 'fxtwitter',
  oembed: 'oEmbed・本文のみ',
};

/** A typed URL is fetched once typing has paused this long; a pasted one at once. */
const TYPED_URL_FETCH_DELAY_MS = 700;

const NO_KEYBOARD_INPUT_TYPES = ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'];

/**
 * A field of the form that brings up the on-screen keyboard (or a picker) on
 * a touch screen, where it may cover the countdown. Not the URL field: right
 * after pasting, the save is what the user is waiting for.
 */
function bringsUpKeyboard(el: Element | null, form: HTMLFormElement | null): boolean {
  if (!el || !form?.contains(el)) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  return el instanceof HTMLInputElement && !NO_KEYBOARD_INPUT_TYPES.includes(el.type);
}

interface CaptureModalProps {
  /** The button it grows out of and goes back into. */
  from: Element | null;
  /** Already closed, only on its way back: it takes no more input. */
  closing: boolean;
  projects: Project[];
  onClose: () => void;
  onSaved: (itemId: number) => void;
}

export function CaptureModal({ from, closing, projects, onClose, onSaved }: CaptureModalProps) {
  const scrimRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  useGrowFrom(closing, { box: () => cardRef.current, scrim: () => scrimRef.current, origin: () => from });
  useScrollLock(!closing);

  const [tab, setTab] = useState<'url' | 'idea'>('url');
  const [urlInput, setUrlInput] = useState('');
  // null: the server's ALLOW_FXTWITTER_FALLBACK decides; true/false: chosen in this dialog.
  const [fxtwitterChoice, setFxtwitterChoice] = useState<boolean | null>(null);
  const [xFetchStatus, setXFetchStatus] = useState<XFetchStatus | null>(null);
  const fxtwitterChecked = fxtwitterChoice ?? xFetchStatus?.fxtwitter ?? false;
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState('');
  const [fetchInfo, setFetchInfo] = useState<{
    source: string;
    /** Which way an X post was read; absent for web pages. */
    xSource?: XFetchSource;
    duplicate?: { id: number; title: string } | null;
    linkedExisting?: Array<{ id: number; title: string }>;
    notes?: string[];
  } | null>(null);
  // rawMetadata from the last fetch; saved only while the URL field still holds the fetched URL.
  const [fetchedCapture, setFetchedCapture] = useState<{
    url: string;
    rawMetadata: Record<string, unknown>;
  } | null>(null);

  const [kind, setKind] = useState<ItemKind>('tweet');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [author, setAuthor] = useState('');
  const [sourceDate, setSourceDate] = useState('');
  const [memo, setMemo] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [projectSlug, setProjectSlug] = useState('');
  const [projectRole, setProjectRole] = useState<ProjectItemRole>('reference');

  const [createPairedIdea, setCreatePairedIdea] = useState(false);
  const [ideaTitle, setIdeaTitle] = useState('');
  const [ideaBody, setIdeaBody] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const savingRef = useRef(false);

  // After a fetch, the item saves itself once the dialog has been left alone for a while.
  const [autoSaveMs] = useState(readCaptureAutoSaveMs);
  const [autoSave, setAutoSave] = useState<
    | { status: 'waiting'; key: number }
    | { status: 'held'; reason: 'composing' | 'keyboard' }
    | { status: 'saving' }
    | { status: 'failed'; message: string }
    | null
  >(null);
  /** On after a fetch; off after 止める, the idea tab, a close attempt, another URL or a save. */
  const armed = useRef(false);
  /** An IME conversion is open: its text is not final, so the wait holds until it is. */
  const composing = useRef(false);
  const waitSeq = useRef(0);
  /** Fingers, not a mouse: the on-screen keyboard is up while a field of the form has the focus. */
  const touchScreen = useRef(window.matchMedia('(pointer: coarse)').matches);
  const formRef = useRef<HTMLFormElement>(null);
  /** The last fetch: the URL asked for, the URL it settled on, and whether it worked. */
  const lastFetch = useRef<{ target: string; canonical: string | null; ok: boolean } | null>(null);
  const fetchSeq = useRef(0);
  const fetchAbort = useRef<AbortController | null>(null);
  const urlFieldRef = useRef<HTMLInputElement>(null);

  // With a mouse, ready to paste at once (N, then ⌘V). Phones keep their keyboard down until the field is tapped.
  // In an effect, after useGrowFrom has noted where the focus goes back to.
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) urlFieldRef.current?.focus({ preventScroll: true });
  }, []);

  // Which ways of reading X the server has, for the fxtwitter checkbox. Until it answers, the server's setting applies.
  useEffect(() => {
    const controller = new AbortController();
    api
      .getXFetchStatus(controller.signal)
      .then(setXFetchStatus)
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const isLastFetched = (target: string) =>
    lastFetch.current !== null && (target === lastFetch.current.target || target === lastFetch.current.canonical);

  /**
   * Any touch of the dialog starts the wait again from the beginning. It holds
   * during an IME conversion, and on a touch screen while the keyboard is up
   * for a field of the form: the countdown may be behind it, so the wait
   * starts when the keyboard closes.
   */
  const restartAutoSave = useCallback(() => {
    if (!armed.current) return;
    if (composing.current) {
      setAutoSave({ status: 'held', reason: 'composing' });
    } else if (touchScreen.current && bringsUpKeyboard(document.activeElement, formRef.current)) {
      setAutoSave({ status: 'held', reason: 'keyboard' });
    } else {
      setAutoSave({ status: 'waiting', key: ++waitSeq.current });
    }
  }, []);

  const disarmAutoSave = useCallback(() => {
    armed.current = false;
    setAutoSave((s) => (s?.status === 'waiting' || s?.status === 'held' ? null : s));
  }, []);

  const isDirty = Boolean(
    urlInput.trim() ||
      title.trim() ||
      body.trim() ||
      author.trim() ||
      memo.trim() ||
      tagsText.trim() ||
      ideaTitle.trim() ||
      ideaBody.trim()
  );

  const requestClose = useCallback(() => {
    disarmAutoSave();
    if (isDirty && !confirm('入力中の内容が破棄されます。閉じますか？')) {
      return;
    }
    onClose();
  }, [isDirty, onClose, disarmAutoSave]);

  useEffect(() => {
    if (closing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closing, requestClose]);

  /** Fetches the URL into the form; an older fetch still on its way is dropped. */
  const runFetch = async (target: string, fallback: boolean | undefined = fxtwitterChoice ?? undefined) => {
    if (!target) return;
    const seq = ++fetchSeq.current;
    fetchAbort.current?.abort();
    const controller = new AbortController();
    fetchAbort.current = controller;
    lastFetch.current = { target, canonical: null, ok: false };
    armed.current = false;
    setAutoSave(null);
    setFetching(true);
    setFetchError('');
    setFetchInfo(null);
    setFetchedCapture(null);
    try {
      const res = await api.fetchUrl(target, 'thread', fallback, controller.signal);
      if (seq !== fetchSeq.current) return;
      const draft = res.data.suggestedDraft;
      const canonical = draft.url || (res.type === 'x_thread' ? res.data.canonicalUrl : '') || target;
      lastFetch.current = { target, canonical: canonical.trim(), ok: true };
      if (canonical) setUrlInput(canonical);
      if (res.rawMetadata) setFetchedCapture({ url: canonical.trim(), rawMetadata: res.rawMetadata });
      setKind(draft.kind);
      setTitle(draft.title || '');
      setBody(draft.body || '');
      setAuthor(draft.author || '');
      setSourceDate(draft.sourceDate || '');
      setTagsText((draft.tags || []).join(', '));
      setFetchInfo({
        source: res.type === 'x_thread' ? `X（${X_SOURCE_LABELS[res.data.source]}）` : `Web (${res.data.source})`,
        xSource: res.type === 'x_thread' ? res.data.source : undefined,
        duplicate: res.existingItem ? { id: res.existingItem.id, title: res.existingItem.title } : null,
        linkedExisting: (res.existingLinkedItems || []).map((i) => ({ id: i.id, title: i.title })),
        notes: res.type === 'x_thread' ? res.data.notes : [],
      });
      // Not for a URL that is already in the vault: the warning above says so instead.
      if (autoSaveMs > 0 && !res.existingItem) {
        armed.current = true;
        restartAutoSave();
      }
    } catch (err) {
      if (seq !== fetchSeq.current) return;
      setFetchError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === fetchSeq.current) {
        fetchAbort.current = null;
        setFetching(false);
      }
    }
  };
  const runFetchRef = useRef(runFetch);
  runFetchRef.current = runFetch;

  /** Drops the fetch on its way, when the URL it was for is no longer in the field. */
  const cancelFetch = () => {
    fetchSeq.current += 1;
    fetchAbort.current?.abort();
    fetchAbort.current = null;
    // It brought nothing, so the same URL is fetched again when it comes back.
    lastFetch.current = null;
    setFetching(false);
  };

  const changeUrl = (value: string) => {
    setUrlInput(value);
    if (isLastFetched(value.trim())) return;
    if (fetchAbort.current) cancelFetch();
    disarmAutoSave();
  };

  // A typed URL is fetched once typing pauses; a pasted one is fetched by pasteUrl at once.
  useEffect(() => {
    if (tab !== 'url' || closing) return;
    const target = urlInput.trim();
    if (!isCompleteHttpUrl(target) || isLastFetched(target)) return;
    const timer = setTimeout(() => void runFetchRef.current(target), TYPED_URL_FETCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [urlInput, tab, closing]);

  /** Pasting into an empty (or fully selected) field: take the URL out of the text and fetch it. */
  const pasteUrl = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const field = e.currentTarget;
    const replacesAll =
      !field.value.trim() || (field.selectionStart === 0 && field.selectionEnd === field.value.length);
    if (!replacesAll) return;
    const url = findHttpUrl(e.clipboardData.getData('text'));
    if (!url) return;
    e.preventDefault();
    if (isLastFetched(url) && (lastFetch.current?.ok || fetchAbort.current)) {
      setUrlInput(url);
      return;
    }
    changeUrl(url);
    void runFetch(url);
  };

  /** Enter: fetch now, unless this URL is already fetched or on its way. */
  const fetchTypedUrl = () => {
    const target = urlInput.trim();
    if (!target || (isLastFetched(target) && (lastFetch.current?.ok || fetchAbort.current))) return;
    void runFetch(target);
  };

  const save = async (origin: 'button' | 'auto') => {
    if (savingRef.current) return;
    if (!title.trim()) {
      setSaveError('タイトルを入力してください');
      return;
    }
    savingRef.current = true;
    armed.current = false;
    setSaving(true);
    setSaveError('');
    setAutoSave(origin === 'auto' ? { status: 'saving' } : null);
    try {
      const tags = tagsText
        .split(/[,、\n]/)
        .map((t) => t.trim())
        .filter(Boolean);
      const effectiveKind: ItemKind = tab === 'idea' ? 'idea' : kind;
      const rawMetadata =
        tab === 'url' && fetchedCapture && fetchedCapture.url === urlInput.trim() ? fetchedCapture.rawMetadata : undefined;
      if (effectiveKind === 'idea' && !tags.includes('アイデア')) {
        tags.unshift('アイデア');
      }

      const res = await api.createItem({
        kind: effectiveKind,
        title: title.trim(),
        body,
        url: tab === 'idea' ? null : urlInput.trim() || null,
        author: tab === 'idea' ? null : author.trim() || null,
        memo: memo.trim() || null,
        sourceDate: tab === 'idea' ? null : sourceDate.trim() || null,
        tags,
        rawMetadata,
        projectSlugs: projectSlug
          ? [{ slug: projectSlug, role: effectiveKind === 'idea' ? 'idea' : projectRole, note: memo.trim() || null }]
          : undefined,
        pairedIdea:
          tab === 'url' && createPairedIdea && ideaTitle.trim()
            ? {
                title: ideaTitle.trim(),
                body:
                  ideaBody.trim() ||
                  `保存した「${title.trim()}」（${urlInput.trim()}）をもとにしたアイデア。`,
                tags,
              }
            : undefined,
      });
      onSaved(res.item.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setSaveError(message);
      if (origin === 'auto') setAutoSave({ status: 'failed', message });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    void save('button');
  };

  const titleMissing = !title.trim();
  /** Whole seconds left of the wait that is counting now (key: which wait). */
  const [secondsLeft, setSecondsLeft] = useState<{ key: number; left: number } | null>(null);
  useEffect(() => {
    if (autoSave?.status !== 'waiting' || closing || titleMissing) return;
    const { key } = autoSave;
    const deadline = Date.now() + autoSaveMs;
    const tick = window.setInterval(() => {
      setSecondsLeft({ key, left: Math.max(1, Math.ceil((deadline - Date.now()) / 1000)) });
    }, 200);
    const timer = window.setTimeout(() => void saveRef.current('auto'), autoSaveMs);
    return () => {
      clearInterval(tick);
      clearTimeout(timer);
    };
  }, [autoSave, autoSaveMs, closing, titleMissing]);
  const waitSeconds = autoSaveMs / 1000;
  const shownSecondsLeft =
    autoSave?.status === 'waiting' && secondsLeft?.key === autoSave.key ? secondsLeft.left : waitSeconds;

  const endComposition = () => {
    composing.current = false;
    restartAutoSave();
  };

  const refetch = fetchInfo !== null && isLastFetched(urlInput.trim());

  return (
    <div className="modal-backdrop" ref={scrimRef} inert={closing} onClick={requestClose}>
      <div
        ref={cardRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="ナレッジを追加"
        onClick={(e) => e.stopPropagation()}
        // Hands on the dialog: the auto-save waits until they have been still for the whole wait.
        onPointerDown={restartAutoSave}
        onKeyDown={restartAutoSave}
        onFocus={restartAutoSave}
        onChange={restartAutoSave}
        onScroll={restartAutoSave}
        onWheel={restartAutoSave}
        onCompositionStart={() => {
          composing.current = true;
          restartAutoSave();
        }}
        onCompositionEnd={endComposition}
        // The keyboard closes with the field's blur; the focus has moved on by the next task.
        onBlur={touchScreen.current ? () => window.setTimeout(restartAutoSave, 0) : undefined}
      >
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 18 }}>ナレッジを追加</h3>
          <button
            className="btn btn-sm"
            onClick={requestClose}
            type="button"
            aria-label="閉じる"
          >
            <X size={15} />
          </button>
        </div>

        <div className="seg-group seg-fill" style={{ alignSelf: 'flex-start' }}>
          <button
            type="button"
            className={`seg-btn ${tab === 'url' ? 'active' : ''}`}
            onClick={() => setTab('url')}
          >
            <Globe size={13} />
            URLから取得
            <span className="desktop-only">（X / GitHub / Web）</span>
          </button>
          <button
            type="button"
            className={`seg-btn ${tab === 'idea' ? 'active' : ''}`}
            onClick={() => {
              disarmAutoSave();
              // A fetch landing now would overwrite the idea being written.
              if (fetchAbort.current) cancelFetch();
              setTab('idea');
              setKind('idea');
            }}
          >
            <Lightbulb size={13} />
            アイデアをメモ
          </button>
        </div>

        {tab === 'url' && (
          <div className="field">
            <label htmlFor="capture-url">URL（Xポスト / スレッド / GitHub / Hugging Face / ブログ等）</label>
            <div className="row">
              <input
                className="input"
                style={{ flex: 1, minWidth: 180 }}
                placeholder="https://x.com/... または https://github.com/..."
                ref={urlFieldRef}
                id="capture-url"
                inputMode="url"
                value={urlInput}
                onChange={(e) => changeUrl(e.target.value)}
                onPaste={pasteUrl}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    fetchTypedUrl();
                  }
                }}
              />
              <button
                type="button"
                className="btn"
                onClick={() => void runFetch(urlInput.trim())}
                disabled={fetching || !urlInput.trim()}
              >
                {fetching ? (
                  <Loader2 size={14} className="spin" />
                ) : refetch ? (
                  <RotateCw size={14} />
                ) : (
                  <Sparkles size={14} />
                )}
                {fetching ? '取得中...' : refetch ? '取り直す' : '取得'}
              </button>
            </div>
            <label
              className="row"
              style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)', cursor: 'pointer', gap: 6, marginTop: 4 }}
            >
              <input
                type="checkbox"
                checked={fxtwitterChecked}
                onChange={(e) => {
                  setFxtwitterChoice(e.target.checked);
                  // Just failed, or read as text only: try again at once through fxtwitter.
                  const retry = Boolean(fetchError) || fetchInfo?.xSource === 'oembed';
                  if (e.target.checked && retry && isCompleteHttpUrl(urlInput)) {
                    void runFetch(urlInput.trim(), true);
                  }
                }}
              />
              {xFetchStatus?.xApi ? 'X API で読めないときは fxtwitter を使う' : '写真とスレッドも取る（fxtwitter を使う）'}
            </label>
          </div>
        )}

        {fetchError && <div className="alert alert-err">取得エラー: {fetchError}</div>}

        {fetchInfo && (
          <div className={`alert ${fetchInfo.duplicate ? 'alert-warn' : 'alert-ok'}`}>
            <div>取得元: {fetchInfo.source}</div>
            {fetchInfo.duplicate && (
              <div className="row" style={{ marginTop: 4, fontWeight: 600, gap: 6 }}>
                <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                <span>
                  このURLは既に #{fetchInfo.duplicate.id}「{fetchInfo.duplicate.title}」として保存済みです。
                </span>
              </div>
            )}
            {fetchInfo.linkedExisting && fetchInfo.linkedExisting.length > 0 && (
              <div className="row" style={{ marginTop: 4, gap: 6 }}>
                <Link2 size={14} style={{ flexShrink: 0 }} />
                <span>
                  関連URLが保管庫にあります:{' '}
                  {fetchInfo.linkedExisting.map((l) => `#${l.id} ${l.title}`).join(' / ')}
                </span>
              </div>
            )}
            {fetchInfo.notes && fetchInfo.notes.length > 0 && (
              <div style={{ marginTop: 4, fontSize: 'var(--text-caption)' }}>注意: {fetchInfo.notes.join(' ')}</div>
            )}
          </div>
        )}

        <form ref={formRef} onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {tab === 'url' && (
            <div className="row">
              <div className="field field-fixed" style={{ width: 150 }}>
                <label>種別</label>
                <select
                  className="select-input"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as ItemKind)}
                >
                  {KIND_ORDER.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ flex: 1, minWidth: 160 }}>
                <label>著者 / @ハンドル</label>
                <input
                  className="input"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  placeholder="@handle またはサイト名"
                />
              </div>
              <div className="field field-fixed" style={{ width: 150 }}>
                <label>元の日付</label>
                <input
                  className="input"
                  value={sourceDate}
                  onChange={(e) => setSourceDate(e.target.value)}
                  placeholder="YYYY-MM-DD"
                />
              </div>
            </div>
          )}

          <div className="field">
            <label>タイトル *</label>
            <input
              className="input"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tab === 'idea' ? '例：自作キーボードにレイヤー表示のLEDを付ける' : '分かりやすいタイトル'}
            />
          </div>

          <div className="field">
            <label>本文・要約・技術メモ</label>
            <textarea
              className="textarea"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="要点、スペック、URL、気づきなど"
            />
          </div>

          <div className="row">
            <div className="field" style={{ flex: 1, minWidth: 180 }}>
              <label>一言メモ（用途・アクション）</label>
              <input
                className="input"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="例：自作キーボードの参考に / 家庭菜園で使う / 後でやる"
              />
            </div>
            <div className="field" style={{ flex: 1, minWidth: 180 }}>
              <label>タグ（カンマ区切り）</label>
              <input
                className="input"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="自作キーボード, ローカルLLM, 献立"
              />
            </div>
          </div>

          <div className="row">
            <div className="field" style={{ flex: 1, minWidth: 180 }}>
              <label>プロジェクトへ紐付け（任意）</label>
              <select
                className="select-input"
                value={projectSlug}
                onChange={(e) => setProjectSlug(e.target.value)}
              >
                <option value="">指定なし</option>
                {/* The AI puts what is saved into its own projects; this offers the user's. */}
                {projects.filter((p) => p.origin !== 'ai').map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.name} ({p.slug})
                  </option>
                ))}
              </select>
            </div>
            {projectSlug && tab === 'url' && (
              <div className="field field-fixed" style={{ width: 180 }}>
                <label>プロジェクト内の役割</label>
                <select
                  className="select-input"
                  value={projectRole}
                  onChange={(e) => setProjectRole(e.target.value as ProjectItemRole)}
                >
                  {ROLE_SELECT_ORDER.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {tab === 'url' && (
            <div className="sub-panel">
              <label className="row" style={{ cursor: 'pointer', fontSize: 'var(--text-small)', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={createPairedIdea}
                  onChange={(e) => {
                    setCreatePairedIdea(e.target.checked);
                    if (e.target.checked && !ideaTitle && memo) {
                      setIdeaTitle(`${memo}`);
                    }
                  }}
                />
                この情報から「アイデア」アイテムも同時作成して紐付ける
              </label>
              {createPairedIdea && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <input
                    className="input"
                    placeholder="アイデアのタイトル（例：〇〇を家庭菜園ログで使ってみる）"
                    value={ideaTitle}
                    onChange={(e) => setIdeaTitle(e.target.value)}
                  />
                  <textarea
                    className="textarea"
                    style={{ minHeight: 70 }}
                    placeholder="どう活かすか（空欄なら元URLへの参照文を自動入力）"
                    value={ideaBody}
                    onChange={(e) => setIdeaBody(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          {/* Stays at the lower edge while the form scrolls, so the wait is in sight while editing. */}
          <div className="capture-footer">
            {autoSave && (
              <div className="capture-autosave" role="status">
                {autoSave.status === 'waiting' || autoSave.status === 'held' ? (
                  <>
                    {titleMissing ? (
                      <span>タイトルを入れると、保管庫へ保存します</span>
                    ) : autoSave.status === 'held' ? (
                      <span>
                        {autoSave.reason === 'keyboard'
                          ? `キーボードを閉じて ${waitSeconds} 秒たつと、保管庫へ保存します`
                          : `手を止めて ${waitSeconds} 秒たつと、保管庫へ保存します`}
                      </span>
                    ) : (
                      <>
                        {/* Counts down on screen; a screen reader hears it once, not every second. */}
                        <span aria-hidden="true">あと {shownSecondsLeft} 秒で保管庫へ保存します</span>
                        <span className="sr-only">{waitSeconds} 秒後に保管庫へ保存します</span>
                      </>
                    )}
                    <button type="button" className="btn btn-sm" onClick={disarmAutoSave}>
                      止める
                    </button>
                    {autoSave.status === 'waiting' && !titleMissing && (
                      <span
                        key={autoSave.key}
                        className="deck-countdown"
                        style={{ animationDuration: `${autoSaveMs}ms` }}
                        aria-hidden="true"
                      />
                    )}
                  </>
                ) : autoSave.status === 'saving' ? (
                  <span className="working-text">保存しています…</span>
                ) : (
                  <span className="deck-failed">自動で保存できませんでした: {autoSave.message}</span>
                )}
              </div>
            )}
            {saveError && autoSave?.status !== 'failed' && <div className="alert alert-err">{saveError}</div>}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={requestClose}>
                キャンセル
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? '保存中...' : '保管庫へ保存'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
