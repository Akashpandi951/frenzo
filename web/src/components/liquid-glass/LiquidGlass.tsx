import React, { useEffect, useId, useRef, useState } from 'react';
import { liquidGlassEngine, type GlassEngineMode } from '../../engines/liquid-glass/LiquidGlassEngine';
import type { GlassPresetName } from '../../presets/glassPresets';

export function LiquidGlassCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mode, setMode] = useState<GlassEngineMode>('fallback-css');

  useEffect(() => {
    const unsub = liquidGlassEngine.subscribeMode(setMode);
    if (canvasRef.current) {
      liquidGlassEngine.init(canvasRef.current);
    }
    return () => {
      unsub();
      liquidGlassEngine.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-glass-engine={mode}
      className="fz-webgl-backdrop"
    />
  );
}

interface GlassSurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  preset?: GlassPresetName;
  radiusPx?: number;
  as?: 'div' | 'nav' | 'aside' | 'section' | 'header';
  children: React.ReactNode;
}

export function LiquidGlassSurface({
  preset = 'obsidian-crystal',
  radiusPx = 20,
  as = 'div',
  className = '',
  style,
  children,
  ...rest
}: GlassSurfaceProps) {
  const id = useId();
  const ref = useRef<HTMLElement | null>(null);
  const [glassMode, setGlassMode] = useState<GlassEngineMode>(() => liquidGlassEngine.getMode());

  useEffect(() => {
    const unsub = liquidGlassEngine.subscribeMode(setGlassMode);
    const el = ref.current;
    let unreg: (() => void) | undefined;
    if (el) {
      unreg = liquidGlassEngine.registerSurface(id, el, preset, radiusPx);
    }
    return () => {
      unsub();
      unreg?.();
    };
  }, [id, preset, radiusPx]);

  const Tag = as as React.ElementType;

  return (
    <Tag
      ref={ref}
      data-glass-mode={glassMode}
      data-glass-preset={preset}
      className={`fz-glass ${className}`}
      style={{ borderRadius: `${radiusPx}px`, ...style }}
      onPointerEnter={() => liquidGlassEngine.setSurfaceHover(id, true)}
      onPointerLeave={() => liquidGlassEngine.setSurfaceHover(id, false)}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export const LiquidGlassCard: React.FC<GlassSurfaceProps> = ({ preset = 'obsidian-crystal', radiusPx = 20, ...props }) => (
  <LiquidGlassSurface preset={preset} radiusPx={radiusPx} {...props} />
);

export const LiquidGlassNavbar: React.FC<GlassSurfaceProps> = ({ preset = 'navigation-bar', radiusPx = 18, ...props }) => (
  <LiquidGlassSurface as="header" preset={preset} radiusPx={radiusPx} {...props} />
);

export const LiquidGlassSidebar: React.FC<GlassSurfaceProps> = ({ preset = 'navigation-bar', radiusPx = 22, ...props }) => (
  <LiquidGlassSurface as="aside" preset={preset} radiusPx={radiusPx} {...props} />
);

export const LiquidGlassNavigation: React.FC<GlassSurfaceProps> = ({ preset = 'navigation-bar', radiusPx = 20, ...props }) => (
  <LiquidGlassSurface as="nav" preset={preset} radiusPx={radiusPx} {...props} />
);

export const LiquidGlassDashboard: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className = '', children, ...rest }) => (
  <div className={`fz-dashboard-shell ${className}`} {...rest}>
    {children}
  </div>
);

export const LiquidGlassFloatingPanel: React.FC<GlassSurfaceProps> = ({ preset = 'elevated-modal', radiusPx = 22, ...props }) => (
  <LiquidGlassSurface preset={preset} radiusPx={radiusPx} {...props} />
);

interface GlassButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'glass' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}

export function LiquidGlassButton({
  variant = 'glass',
  size = 'md',
  className = '',
  children,
  ...rest
}: GlassButtonProps) {
  return (
    <button
      className={`fz-btn fz-btn--${variant} fz-btn--${size} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

interface GlassModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}

export function LiquidGlassModal({ open, onClose, title, children, maxWidth = '520px' }: GlassModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fz-modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <LiquidGlassSurface
        preset="elevated-modal"
        radiusPx={24}
        className="fz-modal-panel"
        style={{ maxWidth }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fz-modal-header">
          <h3 className="fz-modal-title">{title}</h3>
          <button type="button" className="fz-icon-btn" onClick={onClose} aria-label="Close modal">
            ✕
          </button>
        </div>
        <div className="fz-modal-body">{children}</div>
      </LiquidGlassSurface>
    </div>
  );
}

interface GlassSearchBarProps extends React.InputHTMLAttributes<HTMLInputElement> {
  icon?: React.ReactNode;
}

export function LiquidGlassSearchBar({ icon, className = '', ...rest }: GlassSearchBarProps) {
  return (
    <div className={`fz-search-wrap ${className}`}>
      {icon && <span className="fz-search-icon">{icon}</span>}
      <input className="fz-search-input" {...rest} />
    </div>
  );
}

interface GlassDropdownProps {
  label?: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}

export function LiquidGlassDropdown({ label, value, options, onChange }: GlassDropdownProps) {
  return (
    <label className="fz-dropdown-wrap">
      {label && <span className="fz-label">{label}</span>}
      <select className="fz-select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}
