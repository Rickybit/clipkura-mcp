import { Timer } from 'lucide-react';
import { CAPTURE_AUTOSAVE_CHOICES, useCaptureAutoSave } from '../hooks/useCaptureAutoSave';
import { SlidingThumb } from './SlidingThumb';

/** Settings section: how long a fetched URL waits in the capture dialog before it saves itself. */
export function CaptureAutoSaveSettings() {
  const { autoSaveMs, changeAutoSaveMs } = useCaptureAutoSave();
  return (
    <div className="info-panel">
      <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
        <Timer size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        9. 追加するときの自動保存
      </h3>
      <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
        {'「追加 / URL取得」に URL を貼ると、内容をすぐに取得します。取得できたら、ここで選んだ時間のあいだ手を止めていると、保管庫へ保存します。' +
          '入力やスクロールをするたびに数え直します。スマホやタブレットでは、キーボードが出ている間は数えず、閉じてから数えます。' +
          '「止める」を押すと、自動では保存しません。保存済みの URL も自動では保存しません。' +
          '設定はこのブラウザにだけ保存されます。'}
      </div>
      <div className="seg-group" role="group" aria-label="自動保存までの時間" style={{ alignSelf: 'flex-start' }}>
        <SlidingThumb />
        {CAPTURE_AUTOSAVE_CHOICES.map((ms) => (
          <button
            key={ms}
            type="button"
            className={`seg-btn ${autoSaveMs === ms ? 'active' : ''}`}
            aria-pressed={autoSaveMs === ms}
            onClick={() => changeAutoSaveMs(ms)}
          >
            {ms === 0 ? 'しない' : `${ms / 1000} 秒`}
          </button>
        ))}
      </div>
    </div>
  );
}
