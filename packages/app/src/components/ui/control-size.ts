export type ControlSize = 'sm' | 'md' | 'lg';

export type ControlGeometry = {
  height: number;
  paddingX: number;
  gap: number;
  fontSize: number;
  iconSize: number;
};

export const controlGeometry: Record<ControlSize, ControlGeometry> = {
  sm: { height: 32, paddingX: 10, gap: 6, fontSize: 13, iconSize: 16 },
  md: { height: 40, paddingX: 14, gap: 8, fontSize: 14, iconSize: 18 },
  lg: { height: 48, paddingX: 18, gap: 8, fontSize: 16, iconSize: 20 },
};
