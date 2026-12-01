import * as THREE from 'three';
import { BACKDROP_FRAG, BACKDROP_VERT, OPTICAL_GLASS_FRAG, OPTICAL_GLASS_VERT } from '../../shaders/liquidGlass.glsl';
import { LIQUID_GLASS_PRESETS, type GlassPresetName, type LiquidGlassSettings } from '../../presets/glassPresets';
import type { GeneratedThemePalette } from '../../presets/aiColourEngine';

export interface RegisteredGlassSurface {
  id: string;
  el: HTMLElement;
  preset: GlassPresetName;
  radiusPx: number;
  hoverIntensity: number;
  visible: boolean;
}

export type GlassEngineMode = 'webgl2-optical' | 'fallback-css';

/**
 * Shared single-context Three.js / WebGL2 Real Optical Liquid Glass Engine.
 * - Renders live animated backdrop scene into an offscreen FBO (WebGLRenderTarget).
 * - Samples and refracts each registered DOM glass surface via Rounded-Box SDF,
 *   Snell refraction, RGB chromatic dispersion, Beer-Lambert thickness, Schlick Fresnel,
 *   and pointer-tracking specular glints.
 * - Falls back transparently to `data-glass-mode="fallback-css"` if WebGL is unavailable or context is lost.
 */
class LiquidGlassEngine {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private fbo: THREE.WebGLRenderTarget | null = null;
  private backdropScene: THREE.Scene | null = null;
  private backdropCam: THREE.OrthographicCamera | null = null;
  private backdropMat: THREE.ShaderMaterial | null = null;

  private glassScene: THREE.Scene | null = null;
  private glassCam: THREE.OrthographicCamera | null = null;
  private glassMat: THREE.RawShaderMaterial | null = null;
  private glassQuad: THREE.Mesh | null = null;

  private surfaces = new Map<string, RegisteredGlassSurface>();
  private observer: IntersectionObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId = 0;
  private mode: GlassEngineMode = 'fallback-css';
  private listeners = new Set<(mode: GlassEngineMode) => void>();

  private pointerPx = new THREE.Vector2(400, 300);
  private pointerNorm = new THREE.Vector2(0.5, 0.5);
  private reducedMotion = false;
  private qualityTier: 'ultra' | 'balanced' = 'ultra';
  private startTime = performance.now();
  private staticDirty = true;

  private paletteRgb = {
    bg: new THREE.Vector3(0.03, 0.04, 0.08),
    primary: new THREE.Vector3(0.95, 0.77, 0.28),
    secondary: new THREE.Vector3(0.18, 0.58, 0.98),
    accent: new THREE.Vector3(0.68, 0.25, 0.96),
    tint: new THREE.Vector4(0.05, 0.07, 0.12, 0.58),
    isLight: 0.0,
  };

  init(canvas: HTMLCanvasElement) {
    if (this.canvas === canvas && this.renderer) return;
    this.dispose();
    this.canvas = canvas;

    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.qualityTier = window.innerWidth < 768 || navigator.hardwareConcurrency <= 4 ? 'balanced' : 'ultra';

    try {
      const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: false,
        antialias: false,
        powerPreference: 'high-performance',
      });
      const dpr = Math.min(window.devicePixelRatio || 1, this.qualityTier === 'ultra' ? 1.5 : 1);
      renderer.setPixelRatio(dpr);
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      renderer.autoClear = false;
      this.renderer = renderer;

      const fboScale = this.qualityTier === 'ultra' ? 0.65 : 0.45;
      this.fbo = new THREE.WebGLRenderTarget(
        Math.max(64, Math.floor(window.innerWidth * fboScale)),
        Math.max(64, Math.floor(window.innerHeight * fboScale)),
        { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat },
      );

      // Pass 1: Animated FRENZO Spatial Backdrop
      this.backdropScene = new THREE.Scene();
      this.backdropCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this.backdropMat = new THREE.ShaderMaterial({
        vertexShader: BACKDROP_VERT,
        fragmentShader: BACKDROP_FRAG,
        uniforms: {
          u_time: { value: 0 },
          u_resolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
          u_pointer: { value: this.pointerNorm },
          u_bgColor: { value: this.paletteRgb.bg },
          u_primaryColor: { value: this.paletteRgb.primary },
          u_secondaryColor: { value: this.paletteRgb.secondary },
          u_accentColor: { value: this.paletteRgb.accent },
          u_isLight: { value: this.paletteRgb.isLight },
        },
        depthTest: false,
        depthWrite: false,
      });
      this.backdropScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.backdropMat));

      // Pass 2: Optical SDF Glass Overlay
      this.glassScene = new THREE.Scene();
      this.glassCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const quadGeo = new THREE.BufferGeometry();
      quadGeo.setAttribute(
        'position',
        new THREE.BufferAttribute(
          new Float32Array([
            -1, -1, 0,
            1, -1, 0,
            -1, 1, 0,
            -1, 1, 0,
            1, -1, 0,
            1, 1, 0,
          ]),
          3,
        ),
      );
      quadGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 2);
      this.glassMat = new THREE.RawShaderMaterial({
        vertexShader: OPTICAL_GLASS_VERT,
        fragmentShader: OPTICAL_GLASS_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          u_backdropTex: { value: this.fbo.texture },
          u_viewportPx: { value: new THREE.Vector2(window.innerWidth * dpr, window.innerHeight * dpr) },
          u_rectPx: { value: new THREE.Vector4(0, 0, 200, 100) },
          u_radiusPx: { value: 18 },
          u_ior: { value: 1.48 },
          u_dispersion: { value: 0.026 },
          u_shoulderPx: { value: 20 },
          u_thicknessPx: { value: 22 },
          u_absorption: { value: 0.14 },
          u_fresnelPower: { value: 3.8 },
          u_fresnelIntensity: { value: 0.42 },
          u_specularIntensity: { value: 0.38 },
          u_transmission: { value: 0.94 },
          u_tintColor: { value: this.paletteRgb.tint },
          u_pointerPx: { value: this.pointerPx },
          u_hoverImpulse: { value: 0 },
          u_reducedMotion: { value: this.reducedMotion ? 1.0 : 0.0 },
          u_qualityMode: { value: this.qualityTier === 'ultra' ? 2.0 : 1.0 },
        },
      });
      this.glassQuad = new THREE.Mesh(quadGeo, this.glassMat);
      this.glassQuad.frustumCulled = false;
      this.glassScene.add(this.glassQuad);

      this.observer = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            const id = (e.target as HTMLElement).dataset.glassId;
            if (id && this.surfaces.has(id)) {
              this.surfaces.get(id)!.visible = e.isIntersecting;
            }
          }
        },
        { threshold: 0.01 },
      );

      canvas.addEventListener('webglcontextlost', this.handleContextLost);
      canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
      window.addEventListener('resize', this.handleResize, { passive: true });
      window.addEventListener('pointermove', this.handlePointerMove, { passive: true });
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => this.handleResize());
        this.resizeObserver.observe(document.documentElement);
      }

      this.setMode('webgl2-optical');
      this.startLoop();
    } catch {
      this.setMode('fallback-css');
    }
  }

  private setMode(next: GlassEngineMode) {
    this.mode = next;
    document.documentElement.setAttribute('data-glass-mode', next);
    for (const cb of this.listeners) cb(next);
  }

  getMode(): GlassEngineMode {
    return this.mode;
  }

  subscribeMode(cb: (mode: GlassEngineMode) => void): () => void {
    this.listeners.add(cb);
    cb(this.mode);
    return () => this.listeners.delete(cb);
  }

  setReducedMotion(reduced: boolean) {
    this.reducedMotion = reduced;
    this.staticDirty = true;
    if (this.glassMat) {
      this.glassMat.uniforms.u_reducedMotion.value = reduced ? 1.0 : 0.0;
    }
    if (!reduced && this.mode === 'webgl2-optical' && this.rafId === 0) {
      this.startLoop();
    } else if (reduced && this.mode === 'webgl2-optical') {
      this.renderFrame();
    }
  }

  setQualityTier(tier: 'auto' | 'ultra' | 'balanced' | 'fallback-css') {
    this.staticDirty = true;
    if (tier === 'fallback-css') {
      this.setMode('fallback-css');
      return;
    }
    this.qualityTier =
      tier === 'auto' ? (window.innerWidth < 768 || navigator.hardwareConcurrency <= 4 ? 'balanced' : 'ultra') : tier;
    if (this.glassMat) {
      this.glassMat.uniforms.u_qualityMode.value = this.qualityTier === 'ultra' ? 2.0 : 1.0;
    }
    if (this.renderer && this.mode === 'fallback-css') {
      this.setMode('webgl2-optical');
    }
  }

  applyPalette(palette: GeneratedThemePalette) {
    const s = palette.shaderRgb;
    this.paletteRgb.bg.set(s.bg[0], s.bg[1], s.bg[2]);
    this.paletteRgb.primary.set(s.primary[0], s.primary[1], s.primary[2]);
    this.paletteRgb.secondary.set(s.secondary[0], s.secondary[1], s.secondary[2]);
    this.paletteRgb.accent.set(s.accent[0], s.accent[1], s.accent[2]);
    this.paletteRgb.tint.set(s.glassTint[0], s.glassTint[1], s.glassTint[2], s.glassTint[3]);
    this.paletteRgb.isLight = palette.mode === 'light' ? 1.0 : 0.0;
    this.staticDirty = true;
    if (this.backdropMat) {
      this.backdropMat.uniforms.u_isLight.value = this.paletteRgb.isLight;
    }
  }

  registerSurface(id: string, el: HTMLElement, preset: GlassPresetName, radiusPx = 18) {
    el.dataset.glassId = id;
    this.surfaces.set(id, { id, el, preset, radiusPx, hoverIntensity: 0, visible: true });
    this.observer?.observe(el);
    this.staticDirty = true;
    return () => {
      this.observer?.unobserve(el);
      this.surfaces.delete(id);
      this.staticDirty = true;
    };
  }

  setSurfaceHover(id: string, active: boolean) {
    const s = this.surfaces.get(id);
    if (s) {
      s.hoverIntensity = active ? 1 : 0;
      this.staticDirty = true;
    }
  }

  private handlePointerMove = (e: PointerEvent) => {
    const dpr = this.renderer?.getPixelRatio() || 1;
    this.pointerPx.set(e.clientX * dpr, e.clientY * dpr);
    this.pointerNorm.set(e.clientX / Math.max(window.innerWidth, 1), 1 - e.clientY / Math.max(window.innerHeight, 1));
    if (this.reducedMotion) this.staticDirty = true;
  };

  private handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      return;
    }
    this.staticDirty = true;
    requestAnimationFrame(() => {
      this.handleResize();
      if (this.mode === 'webgl2-optical' && this.rafId === 0) {
        this.startLoop();
      }
    });
  };

  private handleResize = () => {
    if (!this.renderer || !this.fbo || !this.backdropMat || !this.glassMat) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w < 16 || h < 16) return; // Guard when window is minimized on Windows
    const dpr = Math.min(window.devicePixelRatio || 1, this.qualityTier === 'ultra' ? 1.5 : 1);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    const fboScale = this.qualityTier === 'ultra' ? 0.65 : 0.45;
    this.fbo.setSize(Math.max(64, Math.floor(w * fboScale)), Math.max(64, Math.floor(h * fboScale)));
    this.backdropMat.uniforms.u_resolution.value.set(w, h);
    this.glassMat.uniforms.u_viewportPx.value.set(w * dpr, h * dpr);
    this.staticDirty = true;
  };

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.setMode('fallback-css');
  };

  private handleContextRestored = () => {
    this.staticDirty = true;
    this.setMode('webgl2-optical');
    this.startLoop();
  };

  private startLoop() {
    cancelAnimationFrame(this.rafId);
    let lastFrameMs = 0;
    const tick = (now: number) => {
      if (document.visibilityState === 'hidden') {
        this.rafId = 0;
        return;
      }
      const minInterval = this.qualityTier === 'balanced' ? 32 : 0;
      if ((!this.reducedMotion && now - lastFrameMs >= minInterval) || this.staticDirty) {
        lastFrameMs = now;
        this.renderFrame();
        this.staticDirty = false;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private renderFrame() {
    if (
      !this.renderer ||
      !this.fbo ||
      !this.backdropScene ||
      !this.backdropCam ||
      !this.backdropMat ||
      !this.glassScene ||
      !this.glassCam ||
      !this.glassMat ||
      this.mode !== 'webgl2-optical'
    ) {
      return;
    }

    const elapsed = this.reducedMotion ? 0 : (performance.now() - this.startTime) / 1000;
    this.backdropMat.uniforms.u_time.value = elapsed;

    // 1. Render background into offscreen FBO texture
    this.renderer.setRenderTarget(this.fbo);
    this.renderer.clear();
    this.renderer.render(this.backdropScene, this.backdropCam);

    // 2. Blit backdrop to screen
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.backdropScene, this.backdropCam);

    // 3. Batch DOM rect reads before WebGL draw calls to avoid interleaved layout thrashing
    const dpr = this.renderer.getPixelRatio();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const drawList: Array<{ surface: RegisteredGlassSurface; rect: DOMRect }> = [];
    for (const surface of this.surfaces.values()) {
      if (!surface.visible || !surface.el.isConnected) continue;
      const rect = surface.el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;
      if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) continue;
      drawList.push({ surface, rect });
    }

    const u = this.glassMat.uniforms;
    for (const { surface, rect } of drawList) {
      const preset: LiquidGlassSettings = LIQUID_GLASS_PRESETS[surface.preset];
      u.u_rectPx.value.set(rect.left * dpr, rect.top * dpr, rect.width * dpr, rect.height * dpr);
      u.u_radiusPx.value = surface.radiusPx * dpr;
      u.u_ior.value = preset.refraction.ior;
      u.u_dispersion.value = preset.dispersion.enabled ? preset.dispersion.rgbSpread : 0;
      u.u_shoulderPx.value = preset.refraction.shoulderWidthPx * dpr;
      u.u_thicknessPx.value = preset.thickness.depthPx * dpr;
      u.u_absorption.value = preset.thickness.absorption;
      u.u_fresnelPower.value = preset.lighting.fresnelPower;
      u.u_fresnelIntensity.value = preset.lighting.fresnelIntensity;
      u.u_specularIntensity.value = preset.lighting.specularIntensity;
      u.u_transmission.value = preset.transparency.transmission;
      u.u_hoverImpulse.value = surface.hoverIntensity * preset.animation.hoverDistortion;
      u.u_tintColor.value.set(
        this.paletteRgb.tint.x,
        this.paletteRgb.tint.y,
        this.paletteRgb.tint.z,
        preset.transparency.tintColor[3],
      );

      this.renderer.render(this.glassScene, this.glassCam);
    }
  }

  dispose() {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('pointermove', this.handlePointerMove);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
      this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    }
    this.observer?.disconnect();
    this.fbo?.dispose();
    this.backdropMat?.dispose();
    this.glassMat?.dispose();
    this.renderer?.dispose();
    this.renderer = null;
    this.canvas = null;
  }
}

export const liquidGlassEngine = new LiquidGlassEngine();
