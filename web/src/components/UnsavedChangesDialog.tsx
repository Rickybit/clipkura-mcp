import { useEffect, useRef } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { useGrowFrom } from '../hooks/useGrowFrom';
import { useScrollLock } from '../hooks/useScrollLock';

interface UnsavedChangesDialogProps {
  /** The project whose edits are not saved yet. */
  name: string;
  /** What the answers say leaving is: 戻る (to the list) or 移動 (to another tab). */
  leaveWord: string;
  /** The button that was pressed to leave: the dialog grows out of it and goes back into it. */
  from: Element | null;
  /** Going back into `from`; still on the page for that long (useLingering). */
  closing: boolean;
  saving: boolean;
  error: string;
  onSave: () => void;
  onDiscard: () => void;
  /** Back to the edits: the scrim, Escape and its own button. */
  onStay: () => void;
}

/** Asked when the user leaves a project's page with edits that are not saved: save them, drop them, or stay. */
export function UnsavedChangesDialog({
  name,
  leaveWord,
  from,
  closing,
  saving,
  error,
  onSave,
  onDiscard,
  onStay,
}: UnsavedChangesDialogProps) {
  const scrimRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  useGrowFrom(closing, { box: () => cardRef.current, scrim: () => scrimRef.current, origin: () => from });
  useScrollLock(!closing);

  useEffect(() => {
    if (!closing) saveRef.current?.focus();
  }, [closing]);

  useEffect(() => {
    if (closing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onStay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closing, saving, onStay]);

  return (
    <div className="modal-backdrop" ref={scrimRef} inert={closing} onClick={saving ? undefined : onStay}>
      <div
        ref={cardRef}
        className="modal-card confirm-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-title"
        aria-describedby="unsaved-text"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="unsaved-title" style={{ margin: 0, fontSize: 18 }}>
          変更を保存しますか？
        </h3>
        <p id="unsaved-text" style={{ margin: 0, fontSize: 'var(--text-body)', color: 'var(--ink-subtle)', lineHeight: 1.65 }}>
          「{name}」で編集した内容はまだ保存されていません。
        </p>
        {error && <div className="alert alert-err">{error}</div>}
        <div className="confirm-actions">
          <button type="button" className="btn" disabled={saving} onClick={onDiscard}>
            保存せずに{leaveWord}
          </button>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" disabled={saving} onClick={onStay}>
              編集を続ける
            </button>
            <button ref={saveRef} type="button" className="btn btn-save" disabled={saving} onClick={onSave}>
              {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />} 保存して{leaveWord}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
