import { useEffect, useState } from "react";
import { loadStoredSession } from "@/integrations/topc-auth/client";
import {
  ResizableContentImage,
  ResizableImageSkeleton,
} from "@/components/content/blocks/ResizableContentImage";

type Props = {
  src: string;
  alt?: string;
  caption?: string;
  className?: string;
  /** Passed through to ResizableContentImage (panel can use a narrower default). */
  defaultWidth?: number;
};

/** Survive Markdown remounts (polling / components identity churn). */
const blobCache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

async function fetchBookgraphBlob(src: string): Promise<string> {
  const hit = blobCache.get(src);
  if (hit) return hit;
  const pending = inflight.get(src);
  if (pending) return pending;

  const job = (async () => {
    const headers: Record<string, string> = { Accept: "image/*,*/*" };
    // Public share image proxy needs no Bearer; private bookgraph URLs do.
    const isPublicShare = /\/study-api\/share\/(articles|tutorials)\//.test(src);
    if (!isPublicShare) {
      const token = loadStoredSession()?.access_token;
      if (!token) throw new Error("no auth token");
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(src, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    blobCache.set(src, url);
    return url;
  })().finally(() => {
    inflight.delete(src);
  });

  inflight.set(src, job);
  return job;
}

/**
 * <img> cannot send Authorization. Fetch BookGraph BFF bytes with Bearer,
 * then display via blob URL (cached so remounts do not flicker).
 * Size is user-resizable (drag handle).
 */
export function BookgraphAuthImage({
  src,
  alt,
  caption,
  className,
  defaultWidth,
}: Props) {
  const [blobUrl, setBlobUrl] = useState<string | null>(
    () => blobCache.get(src) ?? null,
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const cached = blobCache.get(src);
    if (cached) {
      setBlobUrl(cached);
      setFailed(false);
      return;
    }

    setFailed(false);

    void fetchBookgraphBlob(src)
      .then((url) => {
        if (!cancelled) setBlobUrl(url);
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          setBlobUrl(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [src]);

  if (failed) {
    return caption ? (
      <p className="my-3 text-sm text-muted-foreground text-center">{caption}</p>
    ) : null;
  }

  if (!blobUrl) {
    return (
      <ResizableImageSkeleton
        caption={caption}
        label={alt || caption || "加载教材插图"}
      />
    );
  }

  return (
    <ResizableContentImage
      src={blobUrl}
      persistKey={src}
      alt={alt || caption || "教材插图"}
      caption={caption}
      defaultWidth={defaultWidth}
      className={
        className ||
        "block h-auto w-full rounded-md border border-gray-200 object-contain shadow-sm"
      }
      imgProps={{ loading: "lazy" }}
    />
  );
}
