import type { Ref } from 'react';
import { Archive, FolderKanban, House, Plus, Settings } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useDockFold } from '../hooks/useDockFold';
import { MOBILE_TAB_LABELS, type TabView } from '../labels';
import { reducedMotion } from '../motion';

const TAB_ICONS: Record<TabView, LucideIcon> = {
  home: House,
  explore: Archive,
  projects: FolderKanban,
  settings: Settings,
};

/**
 * The tabs and the capture button at the lower edge of narrow screens, instead of the sidebar. While reading down it
 * folds to the home icon and the "+"; a little way up brings the tabs back.
 */
export function MobileDock({
  view,
  onChangeView,
  addButtonRef,
  onOpenCapture,
}: {
  view: TabView;
  onChangeView: (view: TabView, from?: Element) => void;
  addButtonRef: Ref<HTMLButtonElement>;
  onOpenCapture: (from: Element) => void;
}) {
  const dockRef = useDockFold(view);
  return (
    <div className="dock" ref={dockRef}>
      <nav aria-label="タブ">
        {(Object.keys(MOBILE_TAB_LABELS) as TabView[]).map((tab) => {
          const Icon = TAB_ICONS[tab];
          return (
            <button
              key={tab}
              type="button"
              aria-current={view === tab ? 'page' : undefined}
              aria-label={MOBILE_TAB_LABELS[tab]}
              onClick={(e) => {
                // The tab on screen again: back to its top.
                if (tab === view) window.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
                onChangeView(tab, e.currentTarget);
              }}
            >
              <Icon size={22} aria-hidden="true" />
              <span className="dock-label">{MOBILE_TAB_LABELS[tab]}</span>
            </button>
          );
        })}
      </nav>
      <button
        type="button"
        className="dock-add"
        ref={addButtonRef}
        aria-label="追加 / URL取得"
        onClick={(e) => onOpenCapture(e.currentTarget)}
      >
        <Plus size={26} aria-hidden="true" />
      </button>
    </div>
  );
}
