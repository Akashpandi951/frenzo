/**
 * FRENZO AI Auto-Intelligent Colour Selection Engine
 * Uses OKLCH perceptual colour science, Adobe Leonardo-style WCAG target contrast solving,
 * Radix-inspired stepped surfaces, and live brand/logo image colour extraction.
 */

export type PaletteMood =
  | 'luxury-obsidian'
  | 'futuristic-neon'
  | 'minimalist-slate'
  | 'vibrant-arcade'
  | 'pastel-aurora'
  | 'dark-velvet'
  | 'crystal-glass';

export interface OklchColor {
  l: number; // 0..1
  c: number; // 0..0.37
  h: number; // 0..360
}

export interface GeneratedThemePalette {
  id: string;
  mood: PaletteMood;
  label: string;
  mode: 'dark' | 'light';
  harmonyRule: string;
  wcagScore: {
    bodyContrast: number;
    accentContrast: number;
    passesAA: boolean;
    passesAAA: boolean;
  };
  colors: {
    bg: string;
    bgElevated: string;
    surface: string;
    surfaceStrong: string;
    primary: string;
    primaryInk: string;
    secondary: string;
    accent: string;
    text: string;
    textMuted: string;
    border: string;
    success: string;
    danger: string;
    warning: string;
  };
  shaderRgb: {
    bg: [number, number, number];
    primary: [number, number, number];
    secondary: [number, number, number];
    accent: [number, number, number];
    glassTint: [number, number, number, number];
  };
}

// Convert OKLCH -> linear sRGB -> clamped [0..255] sRGB
export function oklchToSrgb(ok: OklchColor): [number, number, number] {
  const hRad = (ok.h * Math.PI) / 180;
  const a = ok.c * Math.cos(hRad);
  const b = ok.c * Math.sin(hRad);

  const l_ = ok.l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = ok.l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = ok.l - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  const gamma = (v: number) => {
    const c = Math.max(0, Math.min(1, v));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  };

  return [
    Math.round(gamma(rLin) * 255),
    Math.round(gamma(gLin) * 255),
    Math.round(gamma(bLin) * 255),
  ];
}

export function rgbToHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

export function contrastRatio(rgbA: [number, number, number], rgbB: [number, number, number]): number {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Adobe Leonardo-inspired WCAG contrast solver in OKLCH space:
 * Adjusts Lightness `L` until target contrast ratio against `againstRgb` is achieved.
 */
function solveOklchForContrast(
  base: OklchColor,
  againstRgb: [number, number, number],
  minContrast: number,
  preferLighter: boolean,
): OklchColor {
  let l = base.l;
  const step = preferLighter ? 0.025 : -0.025;
  for (let i = 0; i < 36; i++) {
    const candidate = { ...base, l: Math.max(0.04, Math.min(0.98, l)) };
    const ratio = contrastRatio(oklchToSrgb(candidate), againstRgb);
    if (ratio >= minContrast) return candidate;
    l += step;
    if (l <= 0.04 || l >= 0.98) break;
  }
  return { ...base, l: preferLighter ? 0.96 : 0.14 };
}

interface MoodSeed {
  mood: PaletteMood;
  label: string;
  harmonyRule: string;
  primaryHue: number;
  secondaryHue: number;
  accentHue: number;
  chromaScale: number;
}

const MOOD_SEEDS: MoodSeed[] = [
  {
    mood: 'luxury-obsidian',
    label: 'FRENZO Royal Gold & Neon',
    harmonyRule: 'Split-Complementary (Gold 82° • Electric Blue 242° • Violet 296°)',
    primaryHue: 82,
    secondaryHue: 242,
    accentHue: 296,
    chromaScale: 1.0,
  },
  {
    mood: 'futuristic-neon',
    label: 'Cyber Cobalt & Ultraviolet',
    harmonyRule: 'Triadic Futuristic (Cobalt 250° • Ultraviolet 305° • Cyan 190°)',
    primaryHue: 205,
    secondaryHue: 262,
    accentHue: 315,
    chromaScale: 1.12,
  },
  {
    mood: 'minimalist-slate',
    label: 'Titanium Minimalist',
    harmonyRule: 'Monochromatic Precision (Slate 238° • Warm Platinum 78°)',
    primaryHue: 238,
    secondaryHue: 215,
    accentHue: 78,
    chromaScale: 0.55,
  },
  {
    mood: 'vibrant-arcade',
    label: 'Solar Arena',
    harmonyRule: 'High-Energy Complementary (Amber 68° • Magenta 335° • Teal 185°)',
    primaryHue: 68,
    secondaryHue: 185,
    accentHue: 335,
    chromaScale: 1.18,
  },
  {
    mood: 'pastel-aurora',
    label: 'Aurora Pastel',
    harmonyRule: 'Analogous Soft (Champagne 88° • Sky 225° • Lilac 288°)',
    primaryHue: 88,
    secondaryHue: 225,
    accentHue: 288,
    chromaScale: 0.68,
  },
  {
    mood: 'dark-velvet',
    label: 'Obsidian Bronze',
    harmonyRule: 'Warm Luxury Analogous (Bronze 62° • Crimson-Plum 348°)',
    primaryHue: 62,
    secondaryHue: 255,
    accentHue: 348,
    chromaScale: 0.85,
  },
  {
    mood: 'crystal-glass',
    label: 'Prismatic Crystal',
    harmonyRule: 'Cool Harmonic (Ice Cyan 208° • Sapphire 246° • Gold Hint 82°)',
    primaryHue: 208,
    secondaryHue: 246,
    accentHue: 82,
    chromaScale: 0.82,
  },
];

export function generateOptimalPalette(
  mood: PaletteMood,
  mode: 'dark' | 'light',
  brandHueOverride?: number,
): GeneratedThemePalette {
  const seed = MOOD_SEEDS.find((m) => m.mood === mood) || MOOD_SEEDS[0];
  const pHue = brandHueOverride !== undefined ? brandHueOverride : seed.primaryHue;
  const sHue = brandHueOverride !== undefined ? (brandHueOverride + 158) % 360 : seed.secondaryHue;
  const aHue = brandHueOverride !== undefined ? (brandHueOverride + 214) % 360 : seed.accentHue;

  const isDark = mode === 'dark';
  const bgOk: OklchColor = isDark
    ? { l: 0.13, c: 0.022 * seed.chromaScale, h: sHue }
    : { l: 0.965, c: 0.012 * seed.chromaScale, h: sHue };

  const bgElevatedOk: OklchColor = isDark
    ? { l: 0.18, c: 0.026 * seed.chromaScale, h: sHue }
    : { l: 0.935, c: 0.016 * seed.chromaScale, h: sHue };

  const bgRgb = oklchToSrgb(bgOk);
  const surfRgb = oklchToSrgb(bgElevatedOk);

  // Solve text for >= 7.0 WCAG AAA against surface
  const textOk = solveOklchForContrast(
    { l: isDark ? 0.95 : 0.16, c: 0.01, h: sHue },
    surfRgb,
    7.0,
    isDark,
  );
  const textMutedOk = solveOklchForContrast(
    { l: isDark ? 0.74 : 0.42, c: 0.018, h: sHue },
    surfRgb,
    4.6,
    isDark,
  );

  // Solve primary, secondary, accent for >= 4.5 WCAG AA readability
  const primaryBase: OklchColor = {
    l: isDark ? 0.82 : 0.50,
    c: Math.min(0.18, 0.15 * seed.chromaScale),
    h: pHue,
  };
  const primaryOk = solveOklchForContrast(primaryBase, surfRgb, 4.5, isDark);
  const primaryRgb = oklchToSrgb(primaryOk);

  // Ink on primary button (dark ink on bright gold/amber, white ink on deep blue)
  const lumPrimary = relativeLuminance(primaryRgb);
  const primaryInkRgb: [number, number, number] = lumPrimary > 0.36 ? [12, 14, 22] : [248, 250, 255];

  const secondaryOk = solveOklchForContrast(
    { l: isDark ? 0.70 : 0.46, c: Math.min(0.19, 0.16 * seed.chromaScale), h: sHue },
    surfRgb,
    4.5,
    isDark,
  );
  const accentOk = solveOklchForContrast(
    { l: isDark ? 0.72 : 0.48, c: Math.min(0.20, 0.17 * seed.chromaScale), h: aHue },
    surfRgb,
    4.5,
    isDark,
  );

  const secondaryRgb = oklchToSrgb(secondaryOk);
  const accentRgb = oklchToSrgb(accentOk);
  const textRgb = oklchToSrgb(textOk);

  const bodyContrast = Math.round(contrastRatio(textRgb, surfRgb) * 100) / 100;
  const accentContrast = Math.round(contrastRatio(primaryRgb, surfRgb) * 100) / 100;

  return {
    id: `${mood}-${mode}`,
    mood,
    label: seed.label,
    mode,
    harmonyRule: seed.harmonyRule,
    wcagScore: {
      bodyContrast,
      accentContrast,
      passesAA: bodyContrast >= 4.5 && accentContrast >= 4.5,
      passesAAA: bodyContrast >= 7.0,
    },
    colors: {
      bg: rgbToHex(bgRgb),
      bgElevated: rgbToHex(surfRgb),
      surface: isDark ? `rgba(${surfRgb[0]}, ${surfRgb[1]}, ${surfRgb[2]}, 0.62)` : `rgba(255, 255, 255, 0.74)`,
      surfaceStrong: isDark ? `rgba(${surfRgb[0]}, ${surfRgb[1]}, ${surfRgb[2]}, 0.86)` : `rgba(255, 255, 255, 0.92)`,
      primary: rgbToHex(primaryRgb),
      primaryInk: rgbToHex(primaryInkRgb),
      secondary: rgbToHex(secondaryRgb),
      accent: rgbToHex(accentRgb),
      text: rgbToHex(textRgb),
      textMuted: rgbToHex(oklchToSrgb(textMutedOk)),
      border: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.14)',
      success: isDark ? '#34d399' : '#059669',
      danger: isDark ? '#fb7185' : '#e11d48',
      warning: isDark ? '#fbbf24' : '#d97706',
    },
    shaderRgb: {
      bg: [bgRgb[0] / 255, bgRgb[1] / 255, bgRgb[2] / 255],
      primary: [primaryRgb[0] / 255, primaryRgb[1] / 255, primaryRgb[2] / 255],
      secondary: [secondaryRgb[0] / 255, secondaryRgb[1] / 255, secondaryRgb[2] / 255],
      accent: [accentRgb[0] / 255, accentRgb[1] / 255, accentRgb[2] / 255],
      glassTint: isDark
        ? [surfRgb[0] / 255, surfRgb[1] / 255, surfRgb[2] / 255, 0.56]
        : [0.97, 0.98, 1.0, 0.66],
    },
  };
}

/**
 * Generates candidate palettes across all 7 moods, scores their perceptual harmony & WCAG contrast,
 * rejects failing candidates, and returns the ranked list + winning recommendation.
 */
export function evaluateCandidatePalettes(mode: 'dark' | 'light', extractedHue?: number): GeneratedThemePalette[] {
  const candidates = MOOD_SEEDS.map((s) =>
    generateOptimalPalette(s.mood, mode, s.mood === 'luxury-obsidian' ? extractedHue : undefined),
  );
  return candidates
    .filter((c) => c.wcagScore.passesAA)
    .sort((a, b) => b.wcagScore.bodyContrast + b.wcagScore.accentContrast - (a.wcagScore.bodyContrast + a.wcagScore.accentContrast));
}

/**
 * Extracts dominant chromatic hue from the FRENZO logo (or any uploaded image URL)
 * using offscreen Canvas sampling so AI colour selection adapts to real brand imagery.
 */
export async function analyzeBrandImageHue(imageUrl: string): Promise<number> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = imageUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 82;
    ctx.drawImage(img, 0, 0, 48, 48);
    const data = ctx.getImageData(0, 0, 48, 48).data;

    const hueBuckets = new Float32Array(36);
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 80) continue;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const d = mx - mn;
      if (d < 0.16) continue; // ignore near-black/near-white
      let h = 0;
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = Math.round(((h * 60 + 360) % 360) / 10) % 36;
      hueBuckets[h] += d * (mx > 0.25 ? 1.5 : 0.6);
    }

    let bestBucket = 8; // ~82deg FRENZO Gold default
    let bestScore = -1;
    for (let b = 0; b < 36; b++) {
      if (hueBuckets[b] > bestScore) {
        bestScore = hueBuckets[b];
        bestBucket = b;
      }
    }
    const rawHue = bestBucket * 10 + 2;
    // Map warm orange-gold highlights (40-90deg RGB hue) cleanly into OKLCH Metallic Gold (~82-88deg)
    if (rawHue >= 30 && rawHue <= 95) {
      return 84;
    }
    return rawHue;
  } catch {
    return 82; // FRENZO signature metallic gold hue fallback
  }
}

export function applyPaletteToDocument(palette: GeneratedThemePalette) {
  const root = document.documentElement;
  root.setAttribute('data-theme', palette.mode);
  root.setAttribute('data-ai-palette', palette.id);
  const c = palette.colors;
  root.style.setProperty('--fz-bg', c.bg);
  root.style.setProperty('--fz-bg-elevated', c.bgElevated);
  root.style.setProperty('--fz-surface', c.surface);
  root.style.setProperty('--fz-surface-strong', c.surfaceStrong);
  root.style.setProperty('--fz-primary', c.primary);
  root.style.setProperty('--fz-primary-ink', c.primaryInk);
  root.style.setProperty('--fz-secondary', c.secondary);
  root.style.setProperty('--fz-accent', c.accent);
  root.style.setProperty('--fz-text', c.text);
  root.style.setProperty('--fz-text-muted', c.textMuted);
  root.style.setProperty('--fz-border', c.border);
  root.style.setProperty('--fz-success', c.success);
  root.style.setProperty('--fz-danger', c.danger);
  root.style.setProperty('--fz-warning', c.warning);
}
