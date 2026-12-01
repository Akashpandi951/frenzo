export interface LiquidGlassSettings {
  refraction: {
    ior: number;
    shoulderWidthPx: number;
    curvature: number;
  };
  dispersion: {
    enabled: boolean;
    rgbSpread: number;
  };
  thickness: {
    depthPx: number;
    absorption: number;
  };
  lighting: {
    fresnelPower: number;
    fresnelIntensity: number;
    specularIntensity: number;
  };
  transparency: {
    transmission: number;
    tintColor: [number, number, number, number];
  };
  animation: {
    stiffness: number;
    damping: number;
    hoverDistortion: number;
  };
}

export type GlassPresetName = 'obsidian-crystal' | 'navigation-bar' | 'elevated-modal' | 'action-pill';

export const LIQUID_GLASS_PRESETS: Record<GlassPresetName, LiquidGlassSettings> = {
  'obsidian-crystal': {
    refraction: { ior: 1.48, shoulderWidthPx: 20, curvature: 2.1 },
    dispersion: { enabled: true, rgbSpread: 0.026 },
    thickness: { depthPx: 22, absorption: 0.14 },
    lighting: { fresnelPower: 3.8, fresnelIntensity: 0.42, specularIntensity: 0.38 },
    transparency: { transmission: 0.94, tintColor: [0.05, 0.07, 0.12, 0.58] },
    animation: { stiffness: 260, damping: 24, hoverDistortion: 0.28 },
  },
  'navigation-bar': {
    refraction: { ior: 1.45, shoulderWidthPx: 16, curvature: 1.8 },
    dispersion: { enabled: true, rgbSpread: 0.018 },
    thickness: { depthPx: 16, absorption: 0.18 },
    lighting: { fresnelPower: 4.2, fresnelIntensity: 0.36, specularIntensity: 0.28 },
    transparency: { transmission: 0.96, tintColor: [0.04, 0.06, 0.11, 0.72] },
    animation: { stiffness: 280, damping: 26, hoverDistortion: 0.14 },
  },
  'elevated-modal': {
    refraction: { ior: 1.52, shoulderWidthPx: 24, curvature: 2.4 },
    dispersion: { enabled: true, rgbSpread: 0.032 },
    thickness: { depthPx: 28, absorption: 0.22 },
    lighting: { fresnelPower: 3.5, fresnelIntensity: 0.48, specularIntensity: 0.42 },
    transparency: { transmission: 0.97, tintColor: [0.05, 0.06, 0.11, 0.78] },
    animation: { stiffness: 240, damping: 22, hoverDistortion: 0.22 },
  },
  'action-pill': {
    refraction: { ior: 1.46, shoulderWidthPx: 12, curvature: 2.0 },
    dispersion: { enabled: true, rgbSpread: 0.02 },
    thickness: { depthPx: 14, absorption: 0.12 },
    lighting: { fresnelPower: 3.6, fresnelIntensity: 0.45, specularIntensity: 0.48 },
    transparency: { transmission: 0.95, tintColor: [0.12, 0.14, 0.22, 0.48] },
    animation: { stiffness: 320, damping: 22, hoverDistortion: 0.35 },
  },
};
