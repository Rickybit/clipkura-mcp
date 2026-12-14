import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, Check, Compass, Undo2, X } from 'lucide-react';
import type { Project, Recommendation, RecommendationsState } from '../../../src/types';
import {
  UNDO_MS,
  useRecommendationDecisions,
  type RecommendationAction,
  type RecommendationDecision,
} from '../hooks/useRecommendationDecisions';
import { useGlidingPlaces } from '../hooks/useGlidingPlaces';
import { useSwipe } from '../hooks/useSwipe';
import { glideHeight } from '../motion';
import { RecommendationCard } from './RecommendationsStrip';

/** Picks listed under the deck; the vault tab shows every pick. */
const MAX_LISTED = 4;
/** A leaving card is dropped once its transition (--dur-leave) is over. */
const DROP_MS = 260;

interface RecommendationDeckProps {
  items: Recommendation[];
  projects: Project[];
  /** Shown once no pick is left. */
  emptyText: string;
  onOpenItem: (id: number) => void;
  onState: (state: RecommendationsState) => void;
  onSaved: () => void;
}

/**
 * Today's picks as a stack of cards: swipe right to save, left to dismiss (or
 * use the buttons on the card). The last decision can be undone for a moment.
 */
export function RecommendationDeck({ items, projects, emptyText, onOpenItem, onState, onSaved }: RecommendationDeckProps) {
  const { undoable, decided, outcome, decide, undo } = useRecommendationDecisions({ onState, onSaved });
  /** Picks put on top by hand (chosen from the list, brought back), the latest first. */
  const [lifted, setLifted] = useState<number[]>([]);
  const [leaving, setLeaving] = useState<RecommendationDecision[]>([]);
  /** How the front card came up, if by hand: undo brings it back from the side it left to. */
  const [arrival, setArrival] = useState<{ id: number; from: RecommendationAction | 'list' } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const stageHeight = useRef(0);
  const resize = useRef<Animation | null>(null);
  /** The button a decision was made with: the next card's one gets the focus. */
  const refocus = useRef<RecommendationAction | null>(null);
  const list = useGlidingPlaces<HTMLUListElement>();

  const depth = (r: Recommendation) => (lifted.includes(r.id) ? lifted.indexOf(r.id) : lifted.length);
  const waiting = items
    .filter((r) => r.status === 'pending' && !decided.has(r.id))
    .sort((a, b) => depth(a) - depth(b));
  const front = waiting.at(0);
  const rest = waiting.slice(1);
  const next = rest.at(0);

  /** Remember how things are before the front card changes, to glide from there. */
  const mark = () => {
    stageHeight.current = stage.current!.offsetHeight;
    list.mark();
  };

  const putOnTop = (id: number, from: RecommendationAction | 'list') => {
    mark();
    setLifted((prev) => [id, ...prev.filter((other) => other !== id)]);
    setArrival({ id, from });
  };

  const act = (decision: RecommendationDecision) => {
    const isSame = (d: RecommendationDecision) => d.rec.id === decision.rec.id;
    mark();
    setArrival(null);
    setLeaving((prev) => [...prev.filter((d) => !isSame(d)), decision]);
    window.setTimeout(() => setLeaving((prev) => prev.filter((d) => !isSame(d))), DROP_MS);
    decide(decision);
  };

  const takeBack = () => {
    const decision = undo();
    if (decision) putOnTop(decision.rec.id, decision.action);
  };

  // Cards differ in height: glide to the new one instead of making what is below jump.
  useLayoutEffect(() => {
    const el = stage.current!;
    resize.current?.cancel();
    const before = stageHeight.current;
    stageHeight.current = el.offsetHeight;
    if (before) resize.current = glideHeight(el, before);
    if (refocus.current) {
      const selector = `.is-front [data-decide="${refocus.current}"]`;
      const target = el.querySelector<HTMLElement>(selector) ?? el.parentElement!.querySelector<HTMLElement>('.deck-undo');
      target?.focus({ preventScroll: true });
      refocus.current = null;
    }
  }, [front?.id]);

  const cards: Array<{ rec: Recommendation; place: 'next' | 'front' | 'leaving'; action?: RecommendationAction }> = [
    ...(next ? [{ rec: next, place: 'next' as const }] : []),
    ...(front ? [{ rec: front, place: 'front' as const }] : []),
    ...leaving
      .filter((d) => d.rec.id !== front?.id && d.rec.id !== next?.id)
      .map((d) => ({ rec: d.rec, place: 'leaving' as const, action: d.action })),
  ];

  return (
    <div className="deck">
      <div className="deck-stage" ref={stage}>
        {!front && (
          <p className="deck-empty">
            <Check size={16} aria-hidden="true" /> {emptyText}
          </p>
        )}
        {cards.map(({ rec, place, action }) => (
          <DeckCard
            key={rec.id}
            rec={rec}
            place={place}
            action={action}
            arrivedFrom={place === 'front' && arrival?.id === rec.id ? arrival.from : undefined}
            projects={projects}
            onOpenItem={onOpenItem}
            onDecide={(decision, withButton) => {
              if (withButton) refocus.current = decision.action;
              act(decision);
            }}
          />
        ))}
      </div>

      <div className="deck-status" role="status">
        {undoable ? (
          <>
            <span>{undoable.action === 'save' ? '保存します' : '見送りました'}</span>
            <button type="button" className="btn btn-sm deck-undo" onClick={takeBack}>
              <Undo2 size={13} aria-hidden="true" /> 元に戻す
            </button>
            <span
              key={undoable.rec.id}
              className="deck-countdown"
              style={{ animationDuration: `${UNDO_MS}ms` }}
              aria-hidden="true"
            />
          </>
        ) : outcome?.status === 'saving' ? (
          <span className="working-text">保存しています…</span>
        ) : outcome?.status === 'saved' ? (
          <>
            <span className="rec-saved-label" title={outcome.fetchError ?? undefined}>
              {outcome.fetchError ? '保存しました（スレッドは取得できず、本文のみ）' : '保存しました'}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => onOpenItem(outcome.itemId)}>
              開く
            </button>
          </>
        ) : outcome?.status === 'failed' ? (
          <span className="deck-failed">{outcome.message}</span>
        ) : (
          front && (
            <>
              <span className="deck-hint">
                <ArrowLeft size={12} aria-hidden="true" /> 左にスワイプで見送る
              </span>
              <span className="deck-hint">
                右にスワイプで保存 <ArrowRight size={12} aria-hidden="true" />
              </span>
            </>
          )
        )}
      </div>

      {rest.length > 0 && (
        <ul className="home-list" ref={list.ref} aria-label="ほかのおすすめ">
          {rest.slice(0, MAX_LISTED).map((r) => (
            <li key={r.id}>
              <button type="button" className="home-pick" onClick={() => putOnTop(r.id, 'list')}>
                <span className="home-pick-author">
                  {r.slot === 'explore' && <Compass size={11} aria-label="意外枠" />}@{r.author}
                </span>
                <span className="home-pick-text">{r.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface DeckCardProps {
  rec: Recommendation;
  /** front takes the swipe, next waits behind it, leaving is on its way out. */
  place: 'next' | 'front' | 'leaving';
  action?: RecommendationAction;
  arrivedFrom?: RecommendationAction | 'list';
  projects: Project[];
  onOpenItem: (id: number) => void;
  onDecide: (decision: RecommendationDecision, withButton: boolean) => void;
}

function DeckCard({ rec, place, action, arrivedFrom, projects, onOpenItem, onDecide }: DeckCardProps) {
  const [projectSlug, setProjectSlug] = useState('');
  const decide = (a: RecommendationAction, withButton: boolean) =>
    onDecide({ rec, action: a, projectSlug: projectSlug || null }, withButton);
  const swipe = useSwipe((direction) => decide(direction === 'right' ? 'save' : 'dismiss', false));

  const away = (a: RecommendationAction) => (a === 'save' ? '110%' : '-110%');
  const style: CSSProperties | undefined =
    place === 'leaving' && action
      ? { transform: `translateX(${away(action)}) rotate(${action === 'save' ? 6 : -6}deg)` }
      : arrivedFrom && arrivedFrom !== 'list'
        ? ({ '--from': away(arrivedFrom) } as CSSProperties)
        : undefined;

  const arrived = arrivedFrom ? (arrivedFrom === 'list' ? 'is-chosen' : 'is-returned') : '';

  return (
    <div
      className={`deck-card is-${place} ${arrived}`}
      data-action={action}
      style={style}
      inert={place !== 'front'}
      {...(place === 'front' ? swipe : {})}
    >
      <RecommendationCard
        rec={rec}
        projects={projects}
        onOpenItem={onOpenItem}
        deck={{ projectSlug, onProjectSlug: setProjectSlug, onDecide: (a) => decide(a, true) }}
      />
      <span className="deck-stamp deck-stamp-save" aria-hidden="true">
        <Check size={15} /> 保存
      </span>
      <span className="deck-stamp deck-stamp-dismiss" aria-hidden="true">
        <X size={15} /> 見送る
      </span>
    </div>
  );
}
