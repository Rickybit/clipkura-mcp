import { House } from 'lucide-react';
import { START_VIEWS, type StartView } from '../hooks/useStartView';
import { TAB_LABELS } from '../labels';
import { SlidingThumb } from './SlidingThumb';

/** Settings section: which tab the app opens with. */
export function StartViewSettings({ value, onChange }: { value: StartView; onChange: (view: StartView) => void }) {
  return (
    <div className="info-panel">
      <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
        <House size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        8. 最初に開く画面
      </h3>
      <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
        ClipKura を開いたときに最初に出す画面を選べます。変更は次に開いたときから反映され、このブラウザにだけ保存されます。
      </div>
      <div className="seg-group" role="group" aria-label="最初に開く画面" style={{ alignSelf: 'flex-start' }}>
        <SlidingThumb />
        {START_VIEWS.map((view) => (
          <button
            key={view}
            type="button"
            className={`seg-btn ${value === view ? 'active' : ''}`}
            aria-pressed={value === view}
            onClick={() => onChange(view)}
          >
            {TAB_LABELS[view]}
          </button>
        ))}
      </div>
    </div>
  );
}
