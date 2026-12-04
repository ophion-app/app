type Rgb = { red: number; green: number; blue: number };

const parseHex = (hex: string): Rgb => {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.replace(/./g, (digit) => digit + digit) : value;
  return {
    red: Number.parseInt(full.slice(0, 2), 16),
    green: Number.parseInt(full.slice(2, 4), 16),
    blue: Number.parseInt(full.slice(4, 6), 16),
  };
};

const toHex = (channel: number) =>
  Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0');

const mixWith = (a: string, b: string, amount: number) => {
  const from = parseHex(a);
  const to = parseHex(b);
  return `#${toHex(from.red + (to.red - from.red) * amount)}${toHex(
    from.green + (to.green - from.green) * amount,
  )}${toHex(from.blue + (to.blue - from.blue) * amount)}`;
};

export const withAlpha = (hex: string, alpha: number) => {
  const { red, green, blue } = parseHex(hex);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
};

type SurfaceSource = { foreground: string; background: string; surface0: string };

export type SurfaceStates = {
  surfaceHover: string;
  surfaceSelected: string;
  surfacePressed: string;
};

export const deriveSurfaceStates = (source: SurfaceSource): SurfaceStates => ({
  surfaceHover: mixWith(source.surface0, source.foreground, 0.04),
  surfaceSelected: mixWith(source.surface0, source.foreground, 0.08),
  surfacePressed: mixWith(source.surface0, source.foreground, 0.12),
});
