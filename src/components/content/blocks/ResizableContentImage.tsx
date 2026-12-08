import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

const MIN_W = 140;
const DEFAULT_W = 360;
const MAX_W_CAP = 960;
const STORAGE_PREFIX = "tutorial-img-w:";
const HOVER_ARM_MS = 180;

type Props = {
  src: string;
  alt?: string;
  caption?: string;
  className?: string;
  /** Stable key for remembering width (defaults to src). */
  persistKey?: string;
  /** Initial width before user resize (clamped to parent). */
  defaultWidth?: number;
  /** Extra attrs for the underlying <img> (e.g. loading). */
  imgProps?: React.ImgHTMLAttributes<HTMLImageElement>;
};

function readStoredWidth(src: string): number | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + src);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= MIN_W ? n : null;
  } catch {
    return null;
  }
}

function writeStoredWidth(src: string, width: number) {
  try {
    sessionStorage.setItem(STORAGE_PREFIX + src, String(Math.round(width)));
  } catch {
    /* ignore quota */
  }
}

/**
 * Tutorial figure with a bottom-right drag handle so readers can stretch size.
 * Width persists in sessionStorage per src for the tab session.
 */
export function ResizableContentImage({
  src,
  alt,
  caption,
  className,
  persistKey,
  defaultWidth = DEFAULT_W,
  imgProps,
}: Props) {
  const storageKey = persistKey || src;
  const baseWidth = Math.max(MIN_W, Math.min(MAX_W_CAP, defaultWidth || DEFAULT_W));
  const shellRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>(
    () => readStoredWidth(storageKey) ?? baseWidth,
  );
  const [dragging, setDragging] = useState(false);
  const [wheelArmed, setWheelArmed] = useState(false);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const labelId = useId();

  useEffect(() => {
    const stored = readStoredWidth(storageKey);
    setWidth(stored ?? baseWidth);
  }, [storageKey, baseWidth]);

  const clampWidth = useCallback((next: number) => {
    const parentW = shellRef.current?.parentElement?.clientWidth ?? MAX_W_CAP;
    const maxW = Math.max(MIN_W, Math.min(MAX_W_CAP, parentW));
    return Math.max(MIN_W, Math.min(maxW, next));
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = { startX: e.clientX, startW: width };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return;
    const delta = e.clientX - dragRef.current.startX;
    setWidth(clampWidth(dragRef.current.startW + delta));
  };

  const applyWheelDelta = useCallback(
    (deltaY: number) => {
      // Wheel up -> larger, wheel down -> smaller.
      const step = deltaY < 0 ? 24 : -24;
      setWidth((w) => {
        const next = clampWidth(w + step);
        writeStoredWidth(storageKey, next);
        return next;
      });
    },
    [clampWidth, storageKey],
  );

  useEffect(() => {
    const node = shellRef.current;
    if (!node) return;
    const onWheel = (evt: WheelEvent) => {
      if (!wheelArmed) return;
      if (evt.cancelable) evt.preventDefault();
      evt.stopPropagation();
      applyWheelDelta(evt.deltaY);
    };
    // Non-passive wheel listener is required to truly block page scrolling.
    node.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => {
      node.removeEventListener("wheel", onWheel, { capture: true } as EventListenerOptions);
    };
  }, [applyWheelDelta, wheelArmed]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
    };
  }, []);

  const endDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    setWidth((w) => {
      const next = clampWidth(w);
      writeStoredWidth(storageKey, next);
      return next;
    });
  };

  const resetSize = () => {
    setWidth(baseWidth);
    writeStoredWidth(storageKey, baseWidth);
  };

  const armWheelZoom = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    hoverTimerRef.current = window.setTimeout(() => {
      setWheelArmed(true);
      hoverTimerRef.current = null;
    }, HOVER_ARM_MS);
  };

  const disarmWheelZoom = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setWheelArmed(false);
  };

  return (
    <figure className="my-3 max-w-full">
      <div
        ref={shellRef}
        className="mx-auto max-w-full"
        style={{ width, maxWidth: "100%" }}
      >
        <div
          className={`relative inline-block w-full max-w-full select-none ${
            dragging ? "cursor-ew-resize" : ""
          }`}
          style={{ overscrollBehavior: "contain" }}
          onMouseEnter={armWheelZoom}
          onMouseLeave={disarmWheelZoom}
        >
          <img
            src={src}
            alt={alt || caption || "教材插图"}
            className={
              className ||
              "block h-auto w-full rounded-md border border-gray-200 object-contain shadow-sm"
            }
            style={{ aspectRatio: "auto", objectFit: "contain" }}
            draggable={false}
            {...imgProps}
          />
          <button
            type="button"
            aria-labelledby={labelId}
            title="拖拽或滚轮调整图片大小；双击恢复默认"
            className="absolute bottom-1 right-1 z-10 flex h-6 w-6 items-center justify-center rounded-md border border-gray-300/90 bg-white/90 text-gray-600 shadow-sm backdrop-blur-sm hover:bg-white hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E4B8C]/40"
            style={{ cursor: "nwse-resize", touchAction: "none" }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={(ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              resetSize();
            }}
          >
            <span id={labelId} className="sr-only">
              拖拽调整图片大小
            </span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              aria-hidden
              className="opacity-80"
            >
              <path
                d="M3 9h6M5 7h4M7 5h2"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
          </button>
        </div>
      </div>
      {caption ? (
        <figcaption className="mt-1.5 text-center text-xs text-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** Loading / empty shell with the same default width. */
export function ResizableImageSkeleton({
  caption,
  label,
}: {
  caption?: string;
  label?: string;
}): ReactNode {
  return (
    <figure className="my-3">
      <div
        className="mx-auto rounded-md border border-gray-200 bg-muted/40"
        style={{ width: DEFAULT_W, minHeight: 96, maxWidth: "100%" }}
        aria-busy="true"
        aria-label={label || caption || "加载教材插图"}
      />
      {caption ? (
        <figcaption className="mt-1.5 text-center text-xs text-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}
