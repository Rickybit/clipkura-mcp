/**
 * Serving files from a directory without escaping it: path resolution that
 * rejects traversal, NUL bytes and symlinks pointing outside, plus MIME types.
 * Everything here is async so a large file never blocks the event loop.
 */
import type { Stats } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import path from 'node:path';

export const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

export type SafeFileResult =
  | { status: 'ok'; filePath: string; size: number; stream: ReadableStream<Uint8Array>; part: FilePart }
  | { status: 'forbidden' }
  | { status: 'not_found' };

/** The bytes from start to end, both included. */
export type FilePart = (start: number, end: number) => ReadableStream<Uint8Array>;

const CHUNK_BYTES = 64 * 1024;

function isEscapingRelativePath(rel: string): boolean {
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

async function realpathOrNull(p: string): Promise<string | null> {
  try {
    return await fs.realpath(p);
  } catch {
    return null;
  }
}

/**
 * Resolves a regular file under baseDir and returns a stream of it. Missing
 * files, directories and dangling symlinks are not_found; anything that
 * resolves outside baseDir (.., encoded .., NUL, symlinks) is forbidden.
 */
export async function resolveSafeChildFile(baseDir: string, rawRelPath: string): Promise<SafeFileResult> {
  if (rawRelPath.includes('\0')) {
    return { status: 'forbidden' };
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawRelPath);
  } catch {
    return { status: 'forbidden' };
  }
  if (decoded.includes('\0')) {
    return { status: 'forbidden' };
  }

  const baseAbs = path.resolve(baseDir);
  const baseReal = (await realpathOrNull(baseAbs)) ?? baseAbs;
  const stripped = decoded.replace(/^[/\\]+/, '');
  if (!stripped) {
    return { status: 'not_found' };
  }

  const candidate = path.resolve(baseReal, stripped);
  if (isEscapingRelativePath(path.relative(baseReal, candidate))) {
    return { status: 'forbidden' };
  }

  // Missing files and dangling symlinks alike.
  const targetReal = await realpathOrNull(candidate);
  if (targetReal === null) {
    return { status: 'not_found' };
  }
  if (isEscapingRelativePath(path.relative(baseReal, targetReal))) {
    return { status: 'forbidden' };
  }

  let stat: Stats;
  try {
    stat = await fs.stat(targetReal);
  } catch {
    return { status: 'not_found' };
  }
  if (!stat.isFile()) {
    return { status: 'not_found' };
  }
  const part: FilePart = (start, end) => lazyFileStream(targetReal, stat, start, end + 1);
  return { status: 'ok', filePath: targetReal, size: stat.size, stream: lazyFileStream(targetReal, stat, 0, stat.size), part };
}

/**
 * Reads the file chunk by chunk as the consumer pulls. Nothing is opened until
 * the first read, so a response whose body is dropped (HEAD, or a request that
 * fails later) holds no file handle; cancel and end close it. The opened file
 * must be the one that was checked, and no more than its checked size is sent,
 * so the body always matches the Content-Length taken from that check.
 */
function lazyFileStream(filePath: string, checked: Stats, from: number, until: number): ReadableStream<Uint8Array> {
  let handle: FileHandle | null = null;
  let position = from;
  const close = async () => {
    const h = handle;
    handle = null;
    await h?.close().catch(() => {});
  };
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          if (!handle) {
            handle = await fs.open(filePath, 'r');
            const opened = await handle.stat();
            if (opened.dev !== checked.dev || opened.ino !== checked.ino) {
              throw new Error('File changed while being served');
            }
          }
          const want = Math.min(CHUNK_BYTES, Math.min(until, checked.size) - position);
          const { bytesRead, buffer } =
            want > 0 ? await handle.read(Buffer.allocUnsafe(want), 0, want, position) : { bytesRead: 0, buffer: null };
          if (bytesRead === 0 || !buffer) {
            await close();
            controller.close();
            return;
          }
          position += bytesRead;
          controller.enqueue(new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead));
        } catch (err) {
          await close();
          controller.error(err);
        }
      },
      cancel: close,
    },
    // 0: do not pull (and open the file) before someone reads.
    { highWaterMark: 0 }
  );
}

/**
 * A Range header for one part of a file of this size, which Safari needs to
 * play a video at all. Null: send the whole file (no header, several parts,
 * or something else than bytes).
 */
export function parseByteRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  const last = size - 1;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), last) : last;
  if (m[1] && m[2] && Number(m[2]) < start) return null;
  return start > last ? 'unsatisfiable' : { start, end };
}

/** Content-Type for a served file, by extension. */
export function mimeTypeFor(filePath: string): string {
  return MIME_BY_EXT[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}
