import { useEffect, useState } from 'react';
import { mediaSrc } from '../api';

/** An image served from /media/, which works with or without an API token. */
export function VaultImage({
  src,
  alt,
  className,
  width,
  height,
}: {
  src: string;
  alt: string;
  className?: string;
  width?: number | null;
  height?: number | null;
}) {
  const [resolved, setResolved] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setResolved(null);
    setFailed(false);
    mediaSrc(src).then(
      (url) => alive && setResolved(url),
      () => alive && setFailed(true)
    );
    return () => {
      alive = false;
    };
  }, [src]);

  if (failed) return <div className={`${className ?? ''} vault-image-missing`} aria-label={alt} />;
  if (!resolved) return <div className={`${className ?? ''} vault-image-loading`} aria-hidden="true" />;
  return (
    <img
      className={className}
      src={resolved}
      alt={alt}
      loading="lazy"
      decoding="async"
      width={width ?? undefined}
      height={height ?? undefined}
      onError={() => setFailed(true)}
    />
  );
}
