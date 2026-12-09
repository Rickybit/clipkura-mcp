/**
 * Everything the X fetcher does to the outside world: HTTP, the media
 * directory, and time. fetchXThread takes these as an optional argument, so
 * tests can run every fetch path against fakes with no network or disk.
 */
import fs from 'node:fs';
import { safeFetch, type SafeFetchOptions, type SafeFetchResponse } from '../ssrf.js';

/** Outbound HTTP. The default is safeFetch (SSRF guard, timeout, size cap). */
export type HttpPort = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResponse>;

/** The file operations media download needs. */
export interface FsPort {
  /** Size in bytes, or null when nothing exists at the path. */
  fileSize(filePath: string): number | null;
  /** Creates the directory and its parents. */
  mkdirp(dirPath: string): void;
  writeFile(filePath: string, data: Buffer): void;
}

export interface ClockPort {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface XThreadPorts {
  http: HttpPort;
  fs: FsPort;
  clock: ClockPort;
}

export const nodeFs: FsPort = {
  fileSize: (filePath) => (fs.existsSync(filePath) ? fs.statSync(filePath).size : null),
  mkdirp: (dirPath) => {
    fs.mkdirSync(dirPath, { recursive: true });
  },
  writeFile: (filePath, data) => fs.writeFileSync(filePath, data),
};

export const systemClock: ClockPort = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const DEFAULT_PORTS: XThreadPorts = { http: safeFetch, fs: nodeFs, clock: systemClock };
