import { useCallback, useRef, useState } from 'react';
import { CaptureModal } from './components/CaptureModal';
import { ExploreView } from './components/ExploreView';
import { HomeView, type ItemFilter } from './components/HomeView';
import { ItemDetailDrawer } from './components/ItemDetailDrawer';
import { MobileDock } from './components/MobileDock';
import { MobileHeader } from './components/MobileHeader';
import { ProjectsView, type LeaveGuard, type ProjectsTab } from './components/ProjectsView';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { useDisplayMode } from './hooks/useDisplayMode';
import { useAiSearchStatus } from './hooks/useAiSearchStatus';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { useItemSearch } from './hooks/useItemSearch';
import { useLingering } from './hooks/useLingering';
import { useSidebar } from './hooks/useSidebar';
import { useStartView } from './hooks/useStartView';
import { useTheme } from './hooks/useTheme';
import { useVaultMeta } from './hooks/useVaultMeta';
import { MOBILE_TAB_LABELS, type TabView } from './labels';
import { LEAVE_MS } from './motion';

export function App() {
  const { startView, changeStartView } = useStartView();
  const [view, setView] = useState<TabView>(startView);
  const { themePref, cycleTheme } = useTheme();
  const { displayMode, setDisplayMode } = useDisplayMode();
  const { sidebarOpen, toggleSidebar, shellRef } = useSidebar();
  const [error, setError] = useState('');
  const [activeItemId, setActiveItemId] = useState<number | null>(null);
  /** The item in the drawer, which is still there for a moment after it was closed. */
  const drawerItemId = useLingering(activeItemId, LEAVE_MS);
  /** The open capture dialog, with the button it grows out of. */
  const [capture, setCapture] = useState<{ id: number; from: Element | null } | null>(null);
  const captureOnPage = useLingering(capture, LEAVE_MS);
  /** The capture button of the top bar and the one of the dock; only one of them is on screen. */
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const dockAddRef = useRef<HTMLButtonElement | null>(null);
  const openCapture = (from: Element | null) => setCapture((open) => open ?? { id: Date.now(), from });
  /** Project the projects tab opens with, when it is reached from the home tab. */
  const [projectToOpen, setProjectToOpen] = useState<string | null>(null);
  /** The list the projects tab shows: the one used last, or the one a tile on the home tab asks for. */
  const [projectsTab, setProjectsTab] = useState<ProjectsTab>('mine');
  /** Goes up whenever the vault changed, so the home tab reloads its own lists. */
  const [revision, setRevision] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  /** Set by the projects tab while its edit form has edits not saved. */
  const leaveGuard = useRef<LeaveGuard | null>(null);
  const setLeaveGuard = useCallback((guard: LeaveGuard | null) => {
    leaveGuard.current = guard;
  }, []);
  /** Runs `go`, which leaves the tab on screen, once the projects tab has asked about edits not saved. */
  const leaveTab = (go: () => void, from: Element | null = null, onStay?: () => void) => {
    const guard = leaveGuard.current;
    if (guard) guard(go, { from, onStay });
    else go();
  };

  useGlobalShortcuts({
    focusSearch: (select) => {
      const go = () => {
        setView('explore');
        searchInputRef.current?.focus();
        if (select) searchInputRef.current?.select();
      };
      if (view === 'explore') go();
      else leaveTab(go, searchInputRef.current);
    },
    openCapture: () => openCapture(addButtonRef.current?.offsetWidth ? addButtonRef.current : dockAddRef.current),
  });

  const meta = useVaultMeta(setError);
  const aiSearch = useAiSearchStatus();
  const search = useItemSearch(setError, aiSearch?.enabled ?? false);
  const { stats, tags, projects } = meta;

  const changeView = (next: TabView, from?: Element) => {
    const go = () => {
      setProjectToOpen(null);
      setView(next);
    };
    // The projects tab again is no way out of an edit.
    if (next === view) go();
    else leaveTab(go, from);
  };

  const openProject = (slug: string) => {
    setProjectToOpen(slug);
    setView('projects');
  };

  const showProjects = (tab: ProjectsTab = 'mine') => {
    setProjectsTab(tab);
    changeView('projects');
  };

  /** Show the vault with only this filter on. */
  const showItems = ({ kind, status }: ItemFilter) => {
    search.clearFilters();
    if (kind) search.setKind(kind);
    if (status) search.setStatusFilter(status);
    setView('explore');
  };

  const toggleTag = (tag: string, from?: Element) => {
    leaveTab(() => {
      setView('explore');
      search.toggleTag(tag);
    }, from);
  };

  const toggleProject = (slug: string, from?: Element) => {
    leaveTab(() => {
      setView('explore');
      search.setSelectedProject((cur) => (cur === slug ? '' : slug));
    }, from);
  };

  const refreshAll = () => {
    void meta.reload();
    search.reload();
    setRevision((n) => n + 1);
  };

  return (
    <div className={`app-shell ${sidebarOpen ? '' : 'sidebar-closed'}`} ref={shellRef}>
      <Sidebar
        open={sidebarOpen}
        onToggle={toggleSidebar}
        view={view}
        onChangeView={changeView}
        projects={projects}
        selectedProject={search.selectedProject}
        onToggleProject={toggleProject}
        tags={tags}
        selectedTags={search.selectedTags}
        onToggleTag={toggleTag}
      />

      {/* Main Content */}
      <div className="main-area">
        <MobileHeader title={MOBILE_TAB_LABELS[view]} themePref={themePref} onCycleTheme={cycleTheme} />

        <Topbar
          searchInputRef={searchInputRef}
          query={search.query}
          onChangeQuery={(q) => {
            // The box keeps what is typed (an input method needs that); staying with the edits puts it back.
            const before = search.query;
            search.setQuery(q);
            if (view !== 'explore') {
              leaveTab(() => setView('explore'), searchInputRef.current, () => search.setQuery(before));
            }
          }}
          onClearQuery={() => search.setQuery('')}
          searchMode={search.mode}
          onChangeSearchMode={aiSearch?.enabled ? search.setMode : undefined}
          onComposingChange={search.setComposing}
          themePref={themePref}
          onCycleTheme={cycleTheme}
          addButtonRef={addButtonRef}
          onOpenCapture={openCapture}
        />

        <main className="content-body">
          {error && (
            <div className="alert alert-err" style={{ marginBottom: 14 }}>
              通信エラー: {error}（サーバー側でトークン認証を有効にしている場合は「MCP・設定」からトークンを入力してください）
            </div>
          )}

          {/* A new element for every view, so each one comes up when it is switched to. */}
          <div className="view" key={view}>
            {/* Without the stats there is nothing to show but the error above. */}
            {view === 'home' && (stats || !error) && (
              <HomeView
                stats={stats}
                projects={projects}
                revision={revision}
                onOpenItem={setActiveItemId}
                onOpenProject={openProject}
                onShowItems={showItems}
                onShowProjects={showProjects}
                onOpenCapture={openCapture}
                onChanged={refreshAll}
              />
            )}

            {view === 'explore' && (
              <ExploreView
                search={search}
                stats={stats}
                tags={tags}
                projects={projects}
                displayMode={displayMode}
                onChangeDisplayMode={setDisplayMode}
                onToggleTag={toggleTag}
                onOpenItem={setActiveItemId}
                onRecommendationSaved={refreshAll}
                picksOnHome={startView === 'home'}
              />
            )}

            {view === 'projects' && (
              <ProjectsView
                projects={projects}
                initialTab={projectsTab}
                onTabChange={setProjectsTab}
                onLeaveGuardChange={setLeaveGuard}
                initialSlug={projectToOpen}
                onRefreshProjects={refreshAll}
                onSelectItem={(id) => setActiveItemId(id)}
              />
            )}

            {view === 'settings' && (
              <SettingsView onImported={refreshAll} startView={startView} onChangeStartView={changeStartView} />
            )}
          </div>
        </main>
      </div>

      <MobileDock view={view} onChangeView={changeView} addButtonRef={dockAddRef} onOpenCapture={openCapture} />

      {drawerItemId !== null && (
        <ItemDetailDrawer
          itemId={drawerItemId}
          closing={activeItemId === null}
          projects={projects}
          isTopLayer={!capture}
          onClose={() => setActiveItemId(null)}
          onSelectItem={(id) => setActiveItemId(id)}
          onChanged={refreshAll}
        />
      )}

      {captureOnPage && (
        <CaptureModal
          key={captureOnPage.id}
          from={captureOnPage.from}
          closing={capture === null}
          projects={projects}
          onClose={() => setCapture(null)}
          onSaved={(newId) => {
            setCapture(null);
            refreshAll();
            setActiveItemId(newId);
          }}
        />
      )}
    </div>
  );
}
