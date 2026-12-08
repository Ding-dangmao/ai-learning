type Props = {
  size?: number | string;
  opacity?: number;
  className?: string;
  /** Stronger for jump scare */
  intense?: boolean;
  reducedMotion?: boolean;
};

/**
 * Pure CSS/SVG animated eye — blinks, iris breathes, pupil drifts.
 * No photo asset; edges dissolve via radial mask on the wrapper.
 */
export function ArchiveAnimatedEye({
  size = 180,
  opacity = 1,
  className,
  intense,
  reducedMotion,
}: Props) {
  const dim = typeof size === "number" ? `${size}px` : size;
  const uid = intense ? "eye-intense" : "eye-haunt";

  return (
    <div
      className={className}
      style={{
        width: dim,
        height: dim,
        opacity,
        filter: intense
          ? "contrast(1.15) saturate(1.05)"
          : "sepia(0.35) contrast(1.05) brightness(0.85)",
        WebkitMaskImage:
          "radial-gradient(ellipse 55% 55% at 50% 50%, #000 20%, rgba(0,0,0,0.7) 48%, transparent 72%)",
        maskImage:
          "radial-gradient(ellipse 55% 55% at 50% 50%, #000 20%, rgba(0,0,0,0.7) 48%, transparent 72%)",
      }}
      aria-hidden
    >
      <svg viewBox="0 0 200 200" className="h-full w-full" style={{ overflow: "visible" }}>
        <defs>
          <radialGradient id={`${uid}-iris`} cx="46%" cy="44%" r="55%">
            <stop offset="0%" stopColor="#3a2418" />
            <stop offset="35%" stopColor="#8a5a38" />
            <stop offset="62%" stopColor="#5c3a24" />
            <stop offset="100%" stopColor="#1a100c" />
          </radialGradient>
          <radialGradient id={`${uid}-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#c4a07a" stopOpacity="0.35" />
            <stop offset="55%" stopColor="#6a4a32" stopOpacity="0.12" />
            <stop offset="100%" stopColor="transparent" stopOpacity="0" />
          </radialGradient>
          <clipPath id={`${uid}-lid`}>
            <ellipse cx="100" cy="100" rx="78" ry="42">
              {!reducedMotion ? (
                <animate
                  attributeName="ry"
                  values="42;42;42;4;42;42;42;42;42;3;42"
                  keyTimes="0;0.35;0.42;0.45;0.5;0.7;0.78;0.82;0.9;0.93;1"
                  dur={intense ? "2.8s" : "5.5s"}
                  repeatCount="indefinite"
                />
              ) : null}
            </ellipse>
          </clipPath>
        </defs>

        {/* Soft aura */}
        <circle cx="100" cy="100" r="90" fill={`url(#${uid}-glow)`} />

        <g clipPath={`url(#${uid}-lid)`}>
          {/* Sclera */}
          <ellipse cx="100" cy="100" rx="78" ry="42" fill="#e8dcc8" />
          <ellipse
            cx="100"
            cy="100"
            rx="78"
            ry="42"
            fill="none"
            stroke="#2a1c14"
            strokeWidth="1.2"
            opacity="0.35"
          />

          {/* Iris group — drifts */}
          <g>
            {!reducedMotion ? (
              <animateTransform
                attributeName="transform"
                type="translate"
                values="0 0; 3 -2; -2 1; 2 2; 0 0"
                dur={intense ? "3.2s" : "7s"}
                repeatCount="indefinite"
              />
            ) : null}
            <circle cx="100" cy="100" r="28" fill={`url(#${uid}-iris)`} />
            {/* Iris fibers */}
            {Array.from({ length: 16 }).map((_, i) => {
              const a = (i / 16) * Math.PI * 2;
              return (
                <line
                  key={i}
                  x1={100 + Math.cos(a) * 8}
                  y1={100 + Math.sin(a) * 8}
                  x2={100 + Math.cos(a) * 26}
                  y2={100 + Math.sin(a) * 26}
                  stroke="#c9a882"
                  strokeWidth="0.6"
                  opacity="0.35"
                />
              );
            })}
            {/* Pupil — breathes */}
            <circle cx="100" cy="100" r="11" fill="#050302">
              {!reducedMotion ? (
                <animate
                  attributeName="r"
                  values="11;13;10;14;11"
                  dur={intense ? "2.4s" : "4.5s"}
                  repeatCount="indefinite"
                />
              ) : null}
            </circle>
            {/* Catchlight */}
            <circle cx="92" cy="92" r="3.2" fill="#f5efe6" opacity="0.85" />
            <circle cx="108" cy="106" r="1.4" fill="#f5efe6" opacity="0.4" />
          </g>

          {/* Veins */}
          <path
            d="M40 95 Q55 88 70 98"
            fill="none"
            stroke="#a05048"
            strokeWidth="0.7"
            opacity="0.35"
          />
          <path
            d="M155 108 Q140 100 128 112"
            fill="none"
            stroke="#a05048"
            strokeWidth="0.6"
            opacity="0.28"
          />
        </g>

        {/* Upper / lower lid shade */}
        <path
          d="M24 100 Q100 52 176 100"
          fill="none"
          stroke="#1a120e"
          strokeWidth="3"
          opacity="0.45"
        />
        <path
          d="M28 102 Q100 148 172 102"
          fill="none"
          stroke="#1a120e"
          strokeWidth="2"
          opacity="0.3"
        />
      </svg>
    </div>
  );
}
