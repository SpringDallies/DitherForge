import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  SHAPE_PRIMITIVES,
  BUILTIN_SHAPE_SETS,
  loadCustomShapeSets,
  saveCustomShapeSet,
  computeBandRanges,
  normalizeShapeShifterConfig,
  type ShapeSetPreset,
  type ShapeShifterBand,
  type ShapeShifterConfig,
} from '../../algorithms/custom/shapeShifter';
import { Dropdown } from '../common/Dropdown';
import { Tooltip } from '../common/Tooltip';
import { ColorPicker } from '../common/ColorPicker';
import { useAppStore } from '../../state/useAppStore';
import { getStoredSettings } from '../dialogs/SettingsDialog';
import { ShapeGlyphSvg, ActionGlyphSvg, type IconSkinStyle } from './ShapeShifterIcons';

interface ShapeShifterPanelProps {
  value: Partial<ShapeShifterConfig> | undefined;
  onChange: (next: ShapeShifterConfig) => void;
}

function getBandRampPreview(
  band: ShapeShifterBand,
  range: { start: number; end: number } | undefined
): { bg: string; fg: string } {
  if (band.color && band.color !== 'auto') {
    const clean = band.color.replace('#', '');
    if (clean.length >= 6) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      const yiq = (r * 299 + g * 587 + b * 114) / 1000;
      return { bg: band.color, fg: yiq >= 138 ? '#0d0e11' : '#f1f5f9' };
    }
  }
  const mid = range ? (range.start + range.end) * 0.5 : 128;
  const t = Math.max(0, Math.min(1, mid / 255));
  const r = Math.round(16 + t * 224);
  const g = Math.round(20 + t * 222);
  const b = Math.round(28 + t * 218);
  return {
    bg: `rgb(${r}, ${g}, ${b})`,
    fg: t > 0.54 ? '#0d0e11' : '#f1f5f9',
  };
}

const getSliderFill = (val: number, min: number, max: number): React.CSSProperties => {
  const span = Math.max(1e-6, max - min);
  const pct = Math.max(0, Math.min(100, ((val - min) / span) * 100));
  return { '--slider-fill': `${pct.toFixed(1)}%` } as React.CSSProperties;
};

const PanelSlider: React.FC<{
  label: string;
  tooltip?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onReset?: () => void;
}> = ({ label, tooltip, value, min, max, step, onChange, onDragStart, onDragEnd, onReset }) => (
  <div className="slider-control-block">
    <div className="slider-label-above">
      <Tooltip text={tooltip || label}>
        <span onDoubleClick={onReset} style={onReset ? { cursor: 'pointer' } : undefined}>
          {label}
        </span>
      </Tooltip>
    </div>
    <div className="slider-track-input-row">
      <Tooltip text={tooltip || label} style={{ flex: 1, display: 'flex' }}>
        <input
          type="range"
          className="control-slider"
          min={min}
          max={max}
          step={step}
          value={value}
          style={getSliderFill(value, min, max)}
          onPointerDown={onDragStart}
          onPointerUp={onDragEnd}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </Tooltip>
      <input
        type="number"
        className="control-num-input"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          if (!Number.isNaN(v)) onChange(Math.max(min, Math.min(max, v)));
        }}
      />
    </div>
  </div>
);

async function rasterizeSvgToGrid16(svgText: string): Promise<number[] | null> {
  if (typeof document === 'undefined' || !svgText.trim()) return null;
  return new Promise((resolve) => {
    try {
      const normalized = svgText.includes('xmlns=')
        ? svgText
        : svgText.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
      const blob = new Blob([normalized], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 16;
          canvas.height = 16;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(url);
            resolve(null);
            return;
          }
          ctx.clearRect(0, 0, 16, 16);
          ctx.drawImage(img, 0, 0, 16, 16);
          const pixels = ctx.getImageData(0, 0, 16, 16).data;
          const grid = new Array(256).fill(0);
          for (let i = 0; i < 256; i++) {
            const p = i * 4;
            const a = pixels[p + 3];
            const lum = (0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]) / 255;
            grid[i] = a > 64 && lum < 0.85 ? 1 : a > 128 && lum >= 0.85 ? 1 : 0;
          }
          URL.revokeObjectURL(url);
          resolve(grid);
        } catch {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    } catch {
      resolve(null);
    }
  });
}

export const ShapeShifterPanel: React.FC<ShapeShifterPanelProps> = ({ value, onChange }) => {
  const setIsDraggingSlider = useAppStore((s) => s.setIsDraggingSlider);
  const [skinStyle, setSkinStyle] = useState<IconSkinStyle>(() =>
    (getStoredSettings().uiSkin || 'default') === 'terminal' ? 'terminal' : 'default'
  );

  useEffect(() => {
    const sync = () =>
      setSkinStyle((getStoredSettings().uiSkin || 'default') === 'terminal' ? 'terminal' : 'default');
    window.addEventListener('ditherforge_settings_changed', sync);
    return () => window.removeEventListener('ditherforge_settings_changed', sync);
  }, []);

  const cfg = useMemo(() => normalizeShapeShifterConfig(value), [value]);
  const ranges = useMemo(() => computeBandRanges(cfg.bands), [cfg.bands]);
  const [customSets, setCustomSets] = useState<ShapeSetPreset[]>(() => loadCustomShapeSets());
  const [selectedBandIdx, setSelectedBandIdx] = useState<number>(0);
  const [showSaveInput, setShowSaveInput] = useState(false);
  const [newSetName, setNewSetName] = useState('');
  const [isPaintingCustom, setIsPaintingCustom] = useState(false);
  const paintDrawValueRef = useRef<number>(1);
  const jsonImportRef = useRef<HTMLInputElement | null>(null);

  const allSets = useMemo(() => [...BUILTIN_SHAPE_SETS, ...customSets], [customSets]);
  const safeIdx = Math.min(selectedBandIdx, Math.max(0, cfg.bands.length - 1));
  const activeBand = cfg.bands[safeIdx];
  const activeRange = ranges[safeIdx] || { start: 0, end: 255 };

  const handleSelectShapeSet = (setId: string) => {
    const preset = allSets.find((s) => s.id === setId);
    if (!preset) return;
    onChange({
      ...cfg,
      shapeSetId: preset.id,
      bands: preset.bands.map((b) => ({ ...b, customGrid: b.customGrid ? [...b.customGrid] : undefined })),
      ...(preset.defaults || {}),
    });
    setSelectedBandIdx(0);
  };

  const handleBandPatch = (idx: number, patch: Partial<ShapeShifterBand>) => {
    onChange({
      ...cfg,
      bands: cfg.bands.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    });
  };

  const handleAddBand = () => {
    const last = cfg.bands[cfg.bands.length - 1] || { shape: 'square', size: 100, width: 32 };
    const nextIdx = cfg.bands.length;
    onChange({
      ...cfg,
      bands: [...cfg.bands, { shape: last.shape, size: last.size, width: Math.max(8, last.width), color: last.color }],
    });
    setSelectedBandIdx(nextIdx);
  };

  const handleSplitBand = () => {
    if (cfg.bands.length >= 16) return;
    const target = cfg.bands[safeIdx];
    if (!target) return;
    const halfW = Math.max(1, Math.round(target.width / 2));
    const remW = Math.max(1, target.width - halfW);
    const clone: ShapeShifterBand = {
      ...target,
      width: remW,
      customGrid: target.customGrid ? [...target.customGrid] : undefined,
    };
    const nextBands = [...cfg.bands];
    nextBands[safeIdx] = { ...target, width: halfW };
    nextBands.splice(safeIdx + 1, 0, clone);
    onChange({ ...cfg, bands: nextBands });
  };

  const handleDistributeBands = () => {
    const equalW = Math.max(4, Math.round(256 / Math.max(1, cfg.bands.length)));
    onChange({ ...cfg, bands: cfg.bands.map((b) => ({ ...b, width: equalW })) });
  };

  const handleReverseBands = () => {
    onChange({ ...cfg, bands: [...cfg.bands].reverse() });
  };

  const handleRemoveBand = (idx: number) => {
    if (cfg.bands.length <= 2) return;
    onChange({ ...cfg, bands: cfg.bands.filter((_, i) => i !== idx) });
    setSelectedBandIdx((s) => Math.max(0, Math.min(s, cfg.bands.length - 2)));
  };

  const handleSaveCustomSet = () => {
    const clean = newSetName.trim();
    if (!clean) return;
    const id = `custom_${clean.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;
    const nextPreset: ShapeSetPreset = {
      id,
      name: clean,
      bands: cfg.bands.map((b) => ({ ...b, customGrid: b.customGrid ? [...b.customGrid] : undefined })),
      defaults: {
        feather: cfg.feather,
        featherPattern: cfg.featherPattern,
        invertTones: cfg.invertTones,
        cellSize: cfg.cellSize,
        shapeSize: cfg.shapeSize,
        toneScaling: cfg.toneScaling,
        layout: cfg.layout,
        rotation: cfg.rotation,
      },
    };
    setCustomSets(saveCustomShapeSet(nextPreset));
    onChange({ ...cfg, shapeSetId: id });
    setNewSetName('');
    setShowSaveInput(false);
  };

  const handleExportSet = () => {
    const payload = {
      name: allSets.find((s) => s.id === cfg.shapeSetId)?.name || 'Custom Shape Set',
      version: 1,
      config: cfg,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shape-shifter-${cfg.shapeSetId || 'set'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSetFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const normalized = normalizeShapeShifterConfig(parsed?.config || parsed);
      const id = `imported_${Date.now().toString(36)}`;
      const preset: ShapeSetPreset = {
        id,
        name: String(parsed?.name || file.name.replace(/\.json$/i, '') || 'Imported Set'),
        bands: normalized.bands,
        defaults: normalized,
      };
      setCustomSets(saveCustomShapeSet(preset));
      onChange({ ...normalized, shapeSetId: id });
    } catch {
      // ignore invalid json
    }
  };

  const handleSvgFileUpload = async (idx: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const grid = await rasterizeSvgToGrid16(await file.text());
    if (grid) {
      handleBandPatch(idx, { shape: 'custom', customGrid: grid });
    }
  };

  const toggleCustomCell = (bandIdx: number, cellIdx: number, val: number) => {
    const band = cfg.bands[bandIdx];
    const base = Array.isArray(band.customGrid) && band.customGrid.length === 256 ? [...band.customGrid] : new Array(256).fill(0);
    base[cellIdx] = val;
    handleBandPatch(bandIdx, { shape: 'custom', customGrid: base });
  };

  return (
    <div className="ss-root" onPointerUp={() => setIsPaintingCustom(false)}>
      {/* Preset Selector */}
      <div className="picker-row-inline">
        <span className="picker-label-inline">Shape Set</span>
        <Dropdown
          width="100%"
          previewOnHover
          value={cfg.shapeSetId}
          onChange={handleSelectShapeSet}
          items={allSets.map((s) => ({ id: s.id, label: s.name }))}
        />
      </div>

      {/* Unified Segmented Preset Bar */}
      <div className="df-seg-bar">
        <button type="button" className="df-seg-btn" onClick={() => setShowSaveInput((v) => !v)}>
          <ActionGlyphSvg kind="save" size={12} skinStyle={skinStyle} />
          <span>Save Set</span>
        </button>
        <button type="button" className="df-seg-btn" onClick={() => jsonImportRef.current?.click()}>
          <ActionGlyphSvg kind="import" size={12} skinStyle={skinStyle} />
          <span>Import</span>
        </button>
        <button type="button" className="df-seg-btn" onClick={handleExportSet}>
          <ActionGlyphSvg kind="export" size={12} skinStyle={skinStyle} />
          <span>Export</span>
        </button>
        <input ref={jsonImportRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={handleImportSetFile} />
      </div>

      {showSaveInput && (
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <input
            type="text"
            className="export-input"
            placeholder="Shape set name..."
            value={newSetName}
            onChange={(e) => setNewSetName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSaveCustomSet()}
            style={{ flex: 1, height: '28px', fontSize: '0.76rem' }}
          />
          <button
            type="button"
            className="replica-btn-2"
            style={{ flex: 'none', height: '28px', padding: '0 10px', fontSize: '0.74rem' }}
            onClick={handleSaveCustomSet}
          >
            Save
          </button>
        </div>
      )}

      <div className="card-inner-divider" />

      {/* Luminance Bands Header + SVG Micro Toolbar */}
      <div className="ss-bands-header">
        <span className="ss-bands-title">Bands ({cfg.bands.length})</span>
        <div className="ss-micro-bar">
          <Tooltip text="Add a new luminance band">
            <button type="button" className="ss-micro-btn" aria-label="Add band" onClick={handleAddBand}>
              <ActionGlyphSvg kind="add" size={11} skinStyle={skinStyle} />
              <span>Add</span>
            </button>
          </Tooltip>
          <Tooltip text="Split selected band in half">
            <button type="button" className="ss-micro-btn" aria-label="Split band" disabled={cfg.bands.length >= 16} onClick={handleSplitBand}>
              <ActionGlyphSvg kind="split" size={11} skinStyle={skinStyle} />
              <span>Split</span>
            </button>
          </Tooltip>
          <Tooltip text="Equalize all band widths">
            <button type="button" className="ss-micro-btn" aria-label="Equalize bands" onClick={handleDistributeBands}>
              <ActionGlyphSvg kind="equal" size={11} skinStyle={skinStyle} />
              <span>Equal</span>
            </button>
          </Tooltip>
          <Tooltip text="Flip band order dark-to-light">
            <button type="button" className="ss-micro-btn" aria-label="Flip bands" onClick={handleReverseBands}>
              <ActionGlyphSvg kind="flip" size={11} skinStyle={skinStyle} />
              <span>Flip</span>
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Monotonic 0–255 Proportional Tonal Strip */}
      <div className="ss-ramp-bar" role="tablist" aria-label="Luminance bands proportional distribution">
        {cfg.bands.map((band, idx) => {
          const isSelected = idx === safeIdx;
          const r = ranges[idx];
          const preview = getBandRampPreview(band, r);
          return (
            <button
              key={idx}
              type="button"
              role="tab"
              aria-selected={isSelected}
              title={`Band ${idx}: ${band.shape} [${r?.start ?? 0}–${r?.end ?? 255}]`}
              onClick={() => setSelectedBandIdx(idx)}
              className={`ss-ramp-seg ${isSelected ? 'active' : ''}`}
              style={{ flex: Math.max(1, band.width), background: preview.bg, color: preview.fg }}
            >
              <ShapeGlyphSvg shape={band.shape} customGrid={band.customGrid} size={12} skinStyle={skinStyle} color="currentColor" />
            </button>
          );
        })}
      </div>

      {/* Compact Quick-Switch Band Pills */}
      <div className="ss-band-strip">
        {cfg.bands.map((band, idx) => {
          const isSelected = idx === safeIdx;
          const r = ranges[idx];
          return (
            <button
              key={idx}
              type="button"
              title={`Band ${idx} [${r?.start ?? 0}–${r?.end ?? 255}]`}
              onClick={() => setSelectedBandIdx(idx)}
              className={`ss-band-tab ${isSelected ? 'active' : ''}`}
            >
              <ShapeGlyphSvg
                shape={band.shape}
                customGrid={band.customGrid}
                size={11}
                skinStyle={skinStyle}
                color="currentColor"
              />
              <span>{idx}</span>
            </button>
          );
        })}
      </div>

      {/* Flat Single Active Band Inspector */}
      {activeBand && (
        <div className="ss-inspector">
          <div className="ss-inspector-head">
            <div className="ss-inspector-id">
              <ShapeGlyphSvg
                shape={activeBand.shape}
                customGrid={activeBand.customGrid}
                size={14}
                skinStyle={skinStyle}
                color="var(--accent-primary)"
              />
              <span className="ss-inspector-title">Band {safeIdx}</span>
              <span className="ss-range-pill">
                {String(activeRange.start).padStart(3, '0')}–{String(activeRange.end).padStart(3, '0')}
              </span>
            </div>
            <div className="ss-inspector-actions">
              <button
                type="button"
                className="ss-micro-btn"
                title="Previous band"
                aria-label="Previous band"
                onClick={() => setSelectedBandIdx((s) => (s - 1 + cfg.bands.length) % cfg.bands.length)}
              >
                <ActionGlyphSvg kind="prev" size={12} skinStyle={skinStyle} />
              </button>
              <button
                type="button"
                className="ss-micro-btn"
                title="Next band"
                aria-label="Next band"
                onClick={() => setSelectedBandIdx((s) => (s + 1) % cfg.bands.length)}
              >
                <ActionGlyphSvg kind="next" size={12} skinStyle={skinStyle} />
              </button>
              {cfg.bands.length > 2 && (
                <button
                  type="button"
                  className="ss-micro-btn"
                  title="Delete selected band"
                  aria-label="Delete selected band"
                  onClick={() => handleRemoveBand(safeIdx)}
                >
                  <ActionGlyphSvg kind="delete" size={12} skinStyle={skinStyle} />
                </button>
              )}
            </div>
          </div>

          {/* Borderless 7x3 SVG Shape Matrix Well */}
          <div className="ss-shape-tray" role="radiogroup" aria-label={`Select shape for Band ${safeIdx}`}>
            {SHAPE_PRIMITIVES.map((prim) => {
              const active = activeBand.shape === prim.id;
              return (
                <Tooltip key={prim.id} text={prim.label}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => handleBandPatch(safeIdx, { shape: prim.id })}
                    className={`ss-shape-tile ${active ? 'active' : ''}`}
                  >
                    <ShapeGlyphSvg
                      shape={prim.id}
                      customGrid={prim.id === 'custom' ? activeBand.customGrid : undefined}
                      size={15}
                      skinStyle={skinStyle}
                      color="currentColor"
                    />
                  </button>
                </Tooltip>
              );
            })}
          </div>

          {/* Custom 16x16 Pixel Editor (Shown when Custom shape selected) */}
          {activeBand.shape === 'custom' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div className="ss-bands-header">
                <span className="ss-range-pill">16×16 Matrix</span>
                <div className="df-seg-bar" style={{ width: 'auto' }}>
                  <button
                    type="button"
                    className="df-seg-btn"
                    style={{ height: '24px', fontSize: '0.7rem', padding: '0 8px' }}
                    onClick={() => {
                      const input = document.createElement('input');
                      input.type = 'file';
                      input.accept = '.svg,image/svg+xml';
                      input.onchange = (ev: any) => handleSvgFileUpload(safeIdx, ev);
                      input.click();
                    }}
                  >
                    Import SVG
                  </button>
                  <button
                    type="button"
                    className="df-seg-btn"
                    style={{ height: '24px', fontSize: '0.7rem', padding: '0 8px' }}
                    onClick={() => handleBandPatch(safeIdx, { customGrid: new Array(256).fill(0) })}
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(16, 1fr)',
                  gap: '1px',
                  background: 'var(--border-color)',
                  border: '1px solid var(--border-color)',
                  borderRadius: skinStyle === 'terminal' ? '3px' : '6px',
                  overflow: 'hidden',
                  userSelect: 'none',
                }}
              >
                {Array.from({ length: 256 }, (_, cellIdx) => {
                  const on = Number(activeBand.customGrid?.[cellIdx] ?? 0) > 0.5;
                  return (
                    <div
                      key={cellIdx}
                      onPointerDown={(ev) => {
                        ev.preventDefault();
                        const nextVal = on ? 0 : 1;
                        paintDrawValueRef.current = nextVal;
                        setIsPaintingCustom(true);
                        toggleCustomCell(safeIdx, cellIdx, nextVal);
                      }}
                      onPointerEnter={() => {
                        if (isPaintingCustom) {
                          toggleCustomCell(safeIdx, cellIdx, paintDrawValueRef.current);
                        }
                      }}
                      style={{
                        aspectRatio: '1 / 1',
                        background: on ? 'var(--accent-primary)' : 'var(--bg-control)',
                        cursor: 'crosshair',
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}

          <PanelSlider
            label="Band Size"
            tooltip="Scale multiplier for this band's shape (0% to 200%)."
            value={activeBand.size}
            min={0}
            max={200}
            step={1}
            onDragStart={() => setIsDraggingSlider(true)}
            onDragEnd={() => setIsDraggingSlider(false)}
            onReset={() => handleBandPatch(safeIdx, { size: 100 })}
            onChange={(v) => handleBandPatch(safeIdx, { size: v })}
          />

          <PanelSlider
            label="Band Width"
            tooltip="Luminance weight / span width allocated to this band (1 to 128)."
            value={activeBand.width}
            min={1}
            max={128}
            step={1}
            onDragStart={() => setIsDraggingSlider(true)}
            onDragEnd={() => setIsDraggingSlider(false)}
            onReset={() => handleBandPatch(safeIdx, { width: 42 })}
            onChange={(v) => handleBandPatch(safeIdx, { width: v })}
          />

          <div className="ss-color-row">
            <span className="ss-color-label">Band Color</span>
            <div className="ss-color-controls">
              <div className="df-seg-bar ss-mode-switch">
                <button
                  type="button"
                  className={`df-seg-btn ${!activeBand.color || activeBand.color === 'auto' ? 'active' : ''}`}
                  onClick={() => handleBandPatch(safeIdx, { color: 'auto' })}
                >
                  Auto
                </button>
                <button
                  type="button"
                  className={`df-seg-btn ${activeBand.color && activeBand.color !== 'auto' ? 'active' : ''}`}
                  onClick={() =>
                    handleBandPatch(safeIdx, { color: activeBand.color && activeBand.color !== 'auto' ? activeBand.color : '#FFFFFF' })
                  }
                >
                  Custom
                </button>
              </div>
            </div>
          </div>

          {activeBand.color && activeBand.color !== 'auto' && (
            <div className="color-control-block" style={{ marginTop: '2px' }}>
              <ColorPicker
                id={`ss-band-color-${safeIdx}`}
                value={activeBand.color}
                defaultValue="#FFFFFF"
                onChange={(newHex) => handleBandPatch(safeIdx, { color: newHex })}
              />
            </div>
          )}
        </div>
      )}

      {/* Feather & Tones */}
      <div className="card-inner-divider" />

      <PanelSlider
        label="Feather"
        tooltip="Transition dithering overlap between adjacent shape bands (0% to 100%)."
        value={cfg.feather}
        min={0}
        max={100}
        step={1}
        onDragStart={() => setIsDraggingSlider(true)}
        onDragEnd={() => setIsDraggingSlider(false)}
        onReset={() => onChange({ ...cfg, feather: 48 })}
        onChange={(v) => onChange({ ...cfg, feather: v })}
      />

      <div className="picker-row-inline">
        <span className="picker-label-inline">Feather Mode</span>
        <Dropdown
          width="100%"
          previewOnHover
          value={cfg.featherPattern}
          onChange={(v) => onChange({ ...cfg, featherPattern: v as 'ordered' | 'scatter' })}
          items={[
            { id: 'ordered', label: 'Ordered (Bayer 4×4)' },
            { id: 'scatter', label: 'Scatter (Stochastic)' },
          ]}
        />
      </div>

      <div className="serpentine-row param-toggle-row">
        <button
          id="shape-shifter-invert-tones"
          type="button"
          className={`toggle-square-btn ${cfg.invertTones ? 'enabled' : ''}`}
          onClick={() => onChange({ ...cfg, invertTones: !cfg.invertTones })}
          aria-label="Toggle Invert Tones"
        >
          <span className={`toggle-square ${cfg.invertTones ? 'enabled' : ''}`} />
        </button>
        <label htmlFor="shape-shifter-invert-tones" className="serpentine-label">
          Invert Tones
        </label>
      </div>

      {/* Grid & Geometry */}
      <div className="card-inner-divider" />

      <PanelSlider
        label="Cell Size"
        tooltip="Grid cell width and height in pixels (2 to 128 px)."
        value={cfg.cellSize}
        min={2}
        max={128}
        step={1}
        onDragStart={() => setIsDraggingSlider(true)}
        onDragEnd={() => setIsDraggingSlider(false)}
        onReset={() => onChange({ ...cfg, cellSize: 16 })}
        onChange={(v) => onChange({ ...cfg, cellSize: v })}
      />

      <PanelSlider
        label="Shape Size"
        tooltip="Global shape scale factor across all bands (10% to 200%)."
        value={cfg.shapeSize}
        min={10}
        max={200}
        step={1}
        onDragStart={() => setIsDraggingSlider(true)}
        onDragEnd={() => setIsDraggingSlider(false)}
        onReset={() => onChange({ ...cfg, shapeSize: 120 })}
        onChange={(v) => onChange({ ...cfg, shapeSize: v })}
      />

      <PanelSlider
        label="Tone Scaling"
        tooltip="Dynamically scale shape size with local cell luminance (0% to 100%)."
        value={cfg.toneScaling}
        min={0}
        max={100}
        step={1}
        onDragStart={() => setIsDraggingSlider(true)}
        onDragEnd={() => setIsDraggingSlider(false)}
        onReset={() => onChange({ ...cfg, toneScaling: 0 })}
        onChange={(v) => onChange({ ...cfg, toneScaling: v })}
      />

      <div className="picker-row-inline">
        <span className="picker-label-inline">Grid Layout</span>
        <Dropdown
          width="100%"
          previewOnHover
          value={cfg.layout}
          onChange={(v) => onChange({ ...cfg, layout: v as 'square' | 'offset' })}
          items={[
            { id: 'square', label: 'Square Grid' },
            { id: 'offset', label: 'Offset (Staggered)' },
          ]}
        />
      </div>

      <PanelSlider
        label="Rotation"
        tooltip="Shape rotation angle inside each cell (-180° to 180°)."
        value={cfg.rotation}
        min={-180}
        max={180}
        step={1}
        onDragStart={() => setIsDraggingSlider(true)}
        onDragEnd={() => setIsDraggingSlider(false)}
        onReset={() => onChange({ ...cfg, rotation: 0 })}
        onChange={(v) => onChange({ ...cfg, rotation: v })}
      />
    </div>
  );
};
