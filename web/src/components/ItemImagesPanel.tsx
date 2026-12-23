import { useCallback, useEffect, useRef, useState } from 'react';
import { ImageIcon, Loader2, RefreshCw } from 'lucide-react';
import { api, mediaSrc, type ItemImagesState } from '../api';
import { useLingering } from '../hooks/useLingering';
import { LEAVE_MS } from '../motion';
import { ImageDescriptionPanel } from './ImageDescriptionPanel';
import { ImageViewer } from './ImageViewer';
import { VaultImage } from './VaultImage';
import { VaultVideo, VideoBadge } from './VaultVideo';

const POLL_MS = 4000;

const NOT_SAVED = {
  off: 'このサーバーでは動画を保存していないため、サムネイルだけを表示しています',
  long: '長い動画なので、サムネイルだけを保存しています',
  failed: '動画を取得できなかったため、サムネイルだけを表示しています',
};

/** One wide image, two side by side (or 2x2 for four), otherwise three across. */
function galleryColumns(count: number): 1 | 2 | 3 {
  if (count === 1) return 1;
  return count === 2 || count === 4 ? 2 : 3;
}

/**
 * The images saved with an item (photos of a post, a page's representative
 * image). Shows progress while they are being downloaded and lets the user
 * fetch them again. Hidden for items that have no URL and no images.
 */
export function ItemImagesPanel({
  itemId,
  hasUrl,
  title,
  onDescriptionDirtyChange,
}: {
  itemId: number;
  hasUrl: boolean;
  title: string;
  onDescriptionDirtyChange: (dirty: boolean) => void;
}) {
  const [data, setData] = useState<ItemImagesState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seqRef = useRef(0);
  /** The photo in the viewer, which is still there for a moment after it was closed. */
  const [viewing, setViewing] = useState<number | null>(null);
  const photoOnPage = useLingering(viewing, LEAVE_MS);
  const thumbs = useRef<Array<HTMLButtonElement | null>>([]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++seqRef.current;
      try {
        const next = await api.getItemImages(itemId, signal);
        if (seq === seqRef.current) setData(next);
      } catch (err) {
        if (signal?.aborted || seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [itemId]
  );

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const inProgress = Boolean(data?.enabled) && (data?.status === 'pending' || data?.status === 'running');
  useEffect(() => {
    if (!inProgress) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [inProgress, load]);

  const refetch = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setData(await api.refetchItemImages(itemId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  /** The thumbnail of the photo on show is where it goes back to, so keep it in sight. */
  const show = (index: number) => {
    thumbs.current[index]?.scrollIntoView({ block: 'nearest' });
    setViewing(index);
  };

  const openTab = async (path: string) => {
    // A new tab from a click keeps the popup blocker quiet; the blob URL is filled in once it resolves.
    const tab = window.open('', '_blank');
    setError('');
    try {
      const url = await mediaSrc(path);
      if (tab) tab.location.href = url;
    } catch (err) {
      tab?.close();
      // mediaSrc throws a bare "HTTP 404" or the browser's "Failed to fetch"; say what failed, like the fetch status does.
      setError(`画像を開けませんでした（${err instanceof Error ? err.message : String(err)}）`);
    }
  };

  if (!data) return null;
  const images = data.images;
  if (images.length === 0 && (!hasUrl || !data.enabled) && !inProgress) return null;

  const notSaved = [...new Set(images.flatMap((img) => img.video?.notSaved ?? []))];
  const hasVideo = images.some((img) => img.video);
  const statusText = inProgress
    ? '画像を取得しています…'
    : data.status === 'failed'
      ? `画像を取得できませんでした${data.error ? `（${data.error}）` : ''}`
      : images.length === 0 && data.status === 'done'
        ? 'このページ・投稿には画像がありません'
        : images.length === 0
          ? 'まだ画像を取得していません'
          : '';

  return (
    <div className="detail-section">
      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
        <h4 className="row" style={{ gap: 6 }}>
          <ImageIcon size={12} /> {hasVideo ? '画像と動画' : '画像'}{images.length > 0 ? ` (${images.length})` : ''}
        </h4>
        {data.enabled && hasUrl && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || inProgress}
            onClick={() => void refetch()}
            title="URL から画像を取り直します"
          >
            {busy || inProgress ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            取り直す
          </button>
        )}
      </div>
      {statusText && <div className="ai-note">{statusText}</div>}
      {error && <div className="alert alert-err">{error}</div>}
      {images.length > 0 && (
        <div className={`image-gallery image-gallery-${galleryColumns(images.length)}`}>
          {images.map((img, i) =>
            img.video?.url ? (
              <VaultVideo key={img.url} image={img} src={img.video.url} title={`${title} の動画 ${i + 1}`} onError={setError} />
            ) : (
              <button
                type="button"
                key={img.url}
                className={`image-gallery-item ${i === photoOnPage ? 'is-out' : ''}`}
                ref={(el) => void (thumbs.current[i] = el)}
                onClick={() => show(i)}
                title="大きく表示"
              >
                <VaultImage src={img.url} alt={`${title} の画像 ${i + 1}`} width={img.width} height={img.height} />
                {img.video && <VideoBadge video={img.video} />}
              </button>
            )
          )}
        </div>
      )}
      {notSaved.map((why) => (
        <div className="ai-note" key={why}>
          {NOT_SAVED[why]}
        </div>
      ))}
      {images.length > 0 && (
        // The key is the first file, which is new after fetching again: the description is then read again too.
        <ImageDescriptionPanel key={images[0].url} itemId={itemId} onDirtyChange={onDescriptionDirtyChange} />
      )}
      {photoOnPage !== null && images[photoOnPage] && (
        <ImageViewer
          images={images}
          index={photoOnPage}
          title={title}
          closing={viewing === null}
          thumbOf={(i) => thumbs.current[i]}
          onShow={show}
          onOpenTab={(i) => void openTab(images[i].url)}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}
