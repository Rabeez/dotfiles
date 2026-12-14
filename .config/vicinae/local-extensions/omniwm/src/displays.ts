export type Display = {
  id: string; name: string; isCurrent: boolean;
  frame: { x: number; y: number; width?: number; height?: number };
  activeWorkspace?: { rawName: string };
};

// Cycle from left to right, breaking ties from top to bottom; wrap in either direction.
export function adjacentDisplay(displays: Display[], from: string | undefined, way: 'next' | 'previous') {
  const ordered = [...displays].sort((a, b) => a.frame.x - b.frame.x || a.frame.y - b.frame.y || a.id.localeCompare(b.id));
  const i = ordered.findIndex((display) => display.id === from);
  const current = i >= 0 ? i : ordered.findIndex((display) => display.isCurrent);
  if (current < 0) return undefined;
  return ordered[(current + (way === 'next' ? 1 : -1) + ordered.length) % ordered.length];
}

// OmniWM 0.9.5 can move a workspace only to a directional neighbor. Mirror
// macOS routing so we don't send a workspace to the wrong display on a wrap.
export function monitorDirection(displays: Display[], from: string, to: string) {
  const source = displays.find(({ id }) => id === from);
  if (!source) return undefined;
  const center = ({ frame }: Display) => [frame.x + (frame.width ?? 0) / 2, frame.y + (frame.height ?? 0) / 2];
  const [x, y] = center(source);
  for (const direction of ['left', 'right', 'up', 'down'] as const) {
    const horizontal = direction === 'left' || direction === 'right';
    const sign = direction === 'left' || direction === 'down' ? -1 : 1;
    const neighbors = displays.filter(({ id }) => id !== from).map((display) => {
      const [cx, cy] = center(display);
      return { display, along: sign * (horizontal ? cx - x : cy - y), cross: Math.abs(horizontal ? cy - y : cx - x) };
    }).filter(({ along, cross }) => along > 0 && along >= cross)
      .sort((a, b) => a.along - b.along || a.cross - b.cross);
    const [nearest, second] = neighbors;
    if (nearest?.display.id === to && !(second?.along === nearest.along && second.cross === nearest.cross)) return direction;
  }
  return undefined;
}
