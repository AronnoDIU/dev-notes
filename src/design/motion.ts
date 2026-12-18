// Motion tokens for the Web Animations API, mirroring tokens.css.
export const motion = {
  durationMicro: 120,
  durationStandard: 180,
  durationPanel: 260,
  easeEnter: "cubic-bezier(0.2, 0, 0, 1)",
  easeExit: "cubic-bezier(0.4, 0, 1, 1)",
} as const;

export function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
