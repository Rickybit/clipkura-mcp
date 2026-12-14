import { heightOf, placesIn, type Place } from './motion';

/**
 * The grids of cards and tiles, whose width decides the number of columns and
 * where text wraps, and what stands above them and can wrap to another height.
 */
const GLIDING =
  '.cards-grid, .project-grid, .home-grid, .home-projects, .rec-grid, .filter-bar, .page-head, .page-head ~ .info-panel';
/** What is above this line of the window is under the top bar. */
const TOP_BAR_PX = 70;

/** Grids with cards on their way, and what puts them back into the layout at once. */
const gliding = new WeakMap<HTMLElement, () => void>();

/** Takes a card out of the layout. Without its grid area, or its place would count from there. */
const LOOSE = { position: 'absolute', 'grid-area': 'auto', overflow: 'clip' };

const boxOf = ({ x, y, width, height }: Place): Keyframe => ({
  left: `${x}px`,
  top: `${y}px`,
  width: `${width}px`,
  height: `${height}px`,
});

/**
 * Cards under `root` glide to their new place and size when the page gets
 * another width, instead of jumping there with the columns and the lines of
 * text. Call this before the change, and what it returns once the new layout is
 * in the document. That measures it and returns the start, which takes the
 * timing of the change itself.
 */
export function markCardGrids(root: HTMLElement) {
  const scroll = window.scrollY;
  const marked = [...root.querySelectorAll<HTMLElement>(GLIDING)].map((grid) => ({
    grid,
    top: grid.getBoundingClientRect().top,
    before: placesIn(grid),
  }));

  return () => {
    for (const { grid } of marked) gliding.get(grid)?.();
    const grids = marked
      .filter(({ grid }) => grid.isConnected)
      .map((m) => ({ ...m, after: placesIn(m.grid), pageTop: m.grid.getBoundingClientRect().top + window.scrollY }));

    // Scrolled past the top of a grid: the first card in sight stays at its height in the window.
    let reading = -1;
    let scrollTo = scroll;
    if (grids.some(({ top }) => top < TOP_BAR_PX)) {
      reading = grids.findIndex(({ top, before, after, pageTop }) => {
        const card = [...before.children].find(([, { y, height }]) => top + y + height > TOP_BAR_PX);
        const to = card && after.children.get(card[0]);
        if (to) scrollTo = Math.max(0, pageTop + to.y - top - card[1].y);
        return to;
      });
    }

    return (change: KeyframeAnimationOptions) => {
      // Held at the end until `stop`, so no frame shows a card that is out of the layout and has no place.
      const timing: KeyframeAnimationOptions = { ...change, fill: 'forwards' };
      const started = grids.map(({ grid, top, before, after, pageTop }, i) => {
        // Out of the layout, whose columns change at once, and each on its own way.
        grid.style.position = 'relative';
        for (const card of after.children.keys()) {
          for (const [property, value] of Object.entries(LOOSE)) (card as HTMLElement).style.setProperty(property, value);
        }
        let height = before.height;
        // Out of sight above: at once, or it would push what is in sight.
        if (i < reading) height = after.height;
        // Its top is already where it will be, its end still where it was.
        if (i === reading) height += top - (pageTop - scrollTo);
        return grid.animate([heightOf(height), heightOf(after.height)], timing);
      });
      window.scrollTo({ top: scrollTo, behavior: 'instant' });

      const shifts = grids.map(({ grid, top }) => top - grid.getBoundingClientRect().top);
      grids.forEach(({ grid, before, after }, i) => {
        const ways = [...after.children].map(([card, to]) => {
          const from = before.children.get(card);
          return card.animate([boxOf(from ? { ...from, y: from.y + shifts[i] } : to), boxOf(to)], timing);
        });
        const stop = () => {
          gliding.delete(grid);
          for (const animation of [started[i], ...ways]) animation.cancel();
          grid.style.removeProperty('position');
          for (const card of after.children.keys()) {
            for (const property of Object.keys(LOOSE)) (card as HTMLElement).style.removeProperty(property);
          }
        };
        started[i].onfinish = stop;
        gliding.set(grid, stop);
      });
    };
  };
}
