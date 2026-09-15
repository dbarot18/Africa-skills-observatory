/**
 * The Skills Observatory mark, shown left of the sidebar wordmark.
 *
 * Supplied as an 800x600 scene rather than an icon, so a few things had to
 * change to make it safe to inline:
 *
 * - `xmlns` was `http://w3.org`, which is not the SVG namespace. React sets the
 *   namespace itself for inline JSX so it rendered anyway, but the attribute
 *   would have broken the same markup saved as a standalone .svg (a favicon, an
 *   og:image), so it is corrected rather than carried forward.
 * - Every gradient and filter id is prefixed. These ids are GLOBAL to the
 *   document, not scoped to the element, so a bare `bg` or `poly1` would collide
 *   with any other inlined SVG that used the same name — and the winner of that
 *   collision is whichever mounted last, which makes it an intermittent bug
 *   rather than an obvious one.
 * - `width`/`height` of 100% are dropped so the size comes from the class the
 *   caller passes, and the viewBox drives the scaling.
 *
 * The scene's backdrop is dropped — the page gradient, ambient glow, grid,
 * corner crosshairs and floating particles — leaving the faceted core, its
 * accent vectors and its nodes. A mark in a sidebar has to sit on the sidebar's
 * own ground: the gradient rect painted a dark square that was invisible in the
 * dark theme and an obvious black tile in the light one. The viewBox is tightened
 * onto the core so what remains fills the space instead of floating in the
 * scene's empty margins.
 *
 * The focal node is `currentColor` rather than #ffffff for the same reason —
 * white vanished against the light theme. It now takes the theme's ink.
 */
export function BrandMark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="185 45 430 430"
      className={className}
      role="img"
      aria-label="Skills Observatory"
    >
      <defs>
        <linearGradient id="bm-poly1" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#10b981" stopOpacity="0.8" />
          <stop offset="100%" stopColor="#059669" stopOpacity="0.3" />
        </linearGradient>

        <linearGradient id="bm-poly2" x1="100%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.7" />
          <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.2" />
        </linearGradient>

        <linearGradient id="bm-poly3" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#d97706" stopOpacity="0.1" />
        </linearGradient>

        <linearGradient id="bm-poly4" x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor="#ec4899" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#be185d" stopOpacity="0.1" />
        </linearGradient>

        <filter id="bm-neonGlow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="8" result="blur" />
          <feComposite in="SourceGraphic" in2="blur" operator="over" />
        </filter>
      </defs>

      <g fill="none" strokeLinejoin="round" strokeLinecap="round">
        <polygon
          points="400,80 580,200 520,440 280,440 220,200"
          stroke="#4b5563"
          strokeWidth="1"
          opacity="0.4"
        />
        <polygon
          points="400,140 520,230 480,380 320,380 280,230"
          stroke="#4b5563"
          strokeWidth="1"
          opacity="0.6"
        />

        <polygon points="400,80 580,200 400,260" fill="url(#bm-poly1)" stroke="#10b981" strokeWidth="1.5" />
        <polygon points="580,200 520,440 400,260" fill="url(#bm-poly2)" stroke="#3b82f6" strokeWidth="1.5" />
        <polygon points="520,440 280,440 400,260" fill="url(#bm-poly3)" stroke="#f59e0b" strokeWidth="1.5" />
        <polygon points="280,440 220,200 400,260" fill="url(#bm-poly4)" stroke="#ec4899" strokeWidth="1.5" />
        <polygon points="220,200 400,80 400,260" fill="url(#bm-poly2)" stroke="#3b82f6" strokeWidth="1.5" />

        <path d="M 400,80 L 400,480" stroke="#60a5fa" strokeWidth="2" opacity="0.7" filter="url(#bm-neonGlow)" />
        <path d="M 180,300 L 620,300" stroke="#34d399" strokeWidth="1.5" opacity="0.5" />
      </g>

      <g filter="url(#bm-neonGlow)">
        <circle cx="400" cy="80" r="6" fill="#60a5fa" />
        <circle cx="580" cy="200" r="5" fill="#34d399" />
        <circle cx="520" cy="440" r="5" fill="#fbbf24" />
        <circle cx="280" cy="440" r="5" fill="#f472b6" />
        <circle cx="220" cy="200" r="5" fill="#34d399" />
        <circle cx="400" cy="260" r="8" fill="currentColor" />
      </g>
    </svg>
  );
}
