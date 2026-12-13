import { converter, formatHex, formatHex8, parse } from 'culori';

const rgb = converter('rgb');
const hsl = converter('hsl');
const oklch = converter('oklch');
const round = (n: number, places = 2) => Number(n.toFixed(places));

export function formats(input: string) {
  const text = input.trim();
  if (!text || text.length > 200) return [];
  const color = parse(text);
  if (!color) return [];
  const { r, g, b, alpha = 1 } = rgb(color);
  const hs = hsl(color);
  const ok = oklch(color);
  if (![r, g, b, alpha, hs.s, hs.l, ok.l, ok.c].every(Number.isFinite)) return [];
  const slash = alpha < 1 ? ` / ${round(alpha, 3)}` : '';
  const channels = [r, g, b].map((n) => round(Math.max(0, Math.min(n, 1)) * 255, 0));
  return [
    { name: 'HEX', value: alpha < 1 ? formatHex8(color) : formatHex(color) },
    { name: 'RGB', value: `rgb(${channels.join(' ')}${slash})` },
    { name: 'HSL', value: `hsl(${round(hs.h ?? 0)} ${round(hs.s * 100)}% ${round(hs.l * 100)}%${slash})` },
    { name: 'OKLCH', value: `oklch(${round(ok.l * 100)}% ${round(ok.c, 4)} ${round(ok.h ?? 0)}${slash})` },
  ];
}
