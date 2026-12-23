/** Rules about saved media that the server, the MCP tools and the tests share. */
import type { FetchedVideo } from '../fetchers/types.js';

/** The saved copy is for looking something up, not for watching: at about 1 Mbit/s a minute is some 7 MB. */
const COPY_MAX_BITRATE = 1_000_000;

/** The best file that is still small, or the smallest when all are larger. files are in ascending order of bitrate. */
export function smallVideoFile(files: FetchedVideo['files']): string | null {
  return (files.filter((f) => f.bitrate <= COPY_MAX_BITRATE).at(-1) ?? files[0])?.url ?? null;
}
