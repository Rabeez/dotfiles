export function nextLevel(operation: 'increase' | 'decrease' | 'toggle', current: number, last?: number) {
  if (operation === 'toggle') return current > 0 ? 0 : last && last > 0 && last <= 1 ? last : 1;
  return Math.max(0, Math.min(1, Math.round((current + (operation === 'increase' ? 0.1 : -0.1)) * 1e8) / 1e8));
}
