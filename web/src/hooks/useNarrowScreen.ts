import { useSyncExternalStore } from 'react';

/** Where the dock takes the place of the sidebar: the same width as in styles.css. */
const narrow = window.matchMedia('(max-width: 880px)');

const subscribe = (onChange: () => void) => {
  narrow.addEventListener('change', onChange);
  return () => narrow.removeEventListener('change', onChange);
};

/** For what a style sheet cannot change, like the text of a placeholder. */
export const useNarrowScreen = () => useSyncExternalStore(subscribe, () => narrow.matches);
