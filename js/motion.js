// The page's short movements: one-shot animations of transform and opacity with the browser's own animation engine, so
// restarting one needs no layout. A person who asked their system for less motion gets the fades and no movement.

export const OUT = "cubic-bezier(0.16, 1, 0.3, 1)"; // arriving: fast, then settled, never past the mark
export const IN = "cubic-bezier(0.7, 0, 0.84, 0)"; // leaving
export const HIT = "cubic-bezier(0, 0.9, 0.3, 1)"; // an impact: there at once

const still = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

export function lessMotion() {
  return Boolean(still?.matches);
}

/**
 * Animates an element; returns the Animation, or null when there is nothing to show. With less motion asked for, only
 * the opacity of the frames is kept.
 */
export function animate(node, frames, options) {
  if (!node?.animate) return null;
  let shown = frames;
  if (lessMotion()) {
    if (!frames.some((f) => f.opacity !== undefined)) return null;
    shown = frames.map(({ opacity = 1, offset }) => (offset === undefined ? { opacity } : { opacity, offset }));
  }
  return node.animate(shown, { easing: OUT, ...options });
}
