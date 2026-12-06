import React, { useMemo, useState } from 'react';
import { Sparkles, Copy, Check, Wand2, Download } from 'lucide-react';
import { useAppStore } from '../../state/useAppStore';
import {
  encodeThemeCode,
  decodeThemeCode,
  detectRareThemeCombo,
  loadSavedRareThemes,
  rollWizardMascotTheme,
  saveRareThemeDiscovery,
  type RareThemeInfo,
  type ThemeBundle,
} from '../../utils/themeCodes';
import type { DitherForgeSettings } from './SettingsDialog';

interface WizardThemeStudioProps {
  settings: DitherForgeSettings;
  onPatchSettings: (patch: Partial<DitherForgeSettings>) => void;
}

export const WizardThemeStudio: React.FC<WizardThemeStudioProps> = ({ settings, onPatchSettings }) => {
  const activeTheme = useAppStore((s) => s.activeTheme);
  const setActiveTheme = useAppStore((s) => s.setActiveTheme);
  const addToast = useAppStore((s) => s.addToast);

  const [wizardClicks, setWizardClicks] = useState(0);
  const [pasteCode, setPasteCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [rareList, setRareList] = useState<RareThemeInfo[]>(() => loadSavedRareThemes());
  const [lastRareToast, setLastRareToast] = useState<RareThemeInfo | null>(null);

  const currentBundle: ThemeBundle = useMemo(
    () => ({
      v: 1,
      theme: activeTheme || 'dark_pro',
      uiSkin: settings.uiSkin || 'default',
      shapeCheckboxes: Boolean(settings.shapeCheckboxes),
      accentColor: settings.customAccentOverride || undefined,
    }),
    [activeTheme, settings.uiSkin, settings.shapeCheckboxes, settings.customAccentOverride]
  );

  const currentCode = useMemo(() => encodeThemeCode(currentBundle), [currentBundle]);
  const currentRare = useMemo(() => detectRareThemeCombo(currentBundle), [currentBundle]);

  const applyThemeBundle = (bundle: ThemeBundle, rare?: RareThemeInfo | null) => {
    setActiveTheme(bundle.theme);
    onPatchSettings({
      uiSkin: bundle.uiSkin,
      shapeCheckboxes: bundle.shapeCheckboxes,
      customAccentOverride: bundle.accentColor || '',
    });
    const resolvedRare = rare || detectRareThemeCombo(bundle);
    if (resolvedRare) {
      setRareList(saveRareThemeDiscovery(resolvedRare));
      setLastRareToast(resolvedRare);
      addToast(`Rare Theme Unlocked: ${resolvedRare.name} (${resolvedRare.rarity})`, 'success');
    } else {
      setLastRareToast(null);
    }
  };

  const handleWizardMascotClick = () => {
    const nextCount = wizardClicks + 1;
    setWizardClicks(nextCount);
    const rolled = rollWizardMascotTheme(nextCount);
    applyThemeBundle(rolled.bundle, rolled.rareInfo);
    if (!rolled.rareInfo) {
      addToast(`Applied ${rolled.bundle.theme} theme with ${rolled.bundle.uiSkin} skin`, 'info');
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(currentCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      addToast('Copied theme code to clipboard', 'success');
    } catch {
      addToast('Theme code selected in box', 'info');
    }
  };

  const handleApplyPastedCode = () => {
    const decoded = decodeThemeCode(pasteCode);
    if (!decoded) {
      addToast('Invalid DitherForge theme code (expected DF-THEME-1-...)', 'error');
      return;
    }
    applyThemeBundle(decoded);
    setPasteCode('');
    addToast(`Applied shared theme (${decoded.theme} / ${decoded.uiSkin})`, 'success');
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '10px 12px',
        borderRadius: '5px',
        border: '1px solid var(--border-color)',
        background: 'var(--bg-panel)',
        marginTop: '6px',
      }}
    >
      {/* Header + Clickable Forge Mascot Easter Egg */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            className="replica-btn-2"
            title="Click the Wizard Mascot to conjure a random or rare UI theme combination"
            onClick={handleWizardMascotClick}
            style={{
              flex: 'none',
              width: '36px',
              height: '36px',
              padding: 0,
              color: 'var(--accent-primary)',
            }}
          >
            <svg width="20" height="20" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
              <path
                d="M7,1h2v2H7zM6,3h4v2H6zM4,5h8v1H4zM2,6h12v1H2zM5,7h6v4H5zM6,8h1v1H6zM9,8h1v1H9zM4,11h8v4H4z"
                fill="currentColor"
              />
            </svg>
          </button>
          <div>
            <div className="settings-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span>Forge Mascot &amp; Rare Themes</span>
              {(currentRare || lastRareToast) && (
                <span
                  style={{
                    fontSize: '0.66rem',
                    padding: '1px 6px',
                    borderRadius: '3px',
                    background: 'var(--accent-primary)',
                    color: 'var(--text-on-accent, #0d0e11)',
                    fontWeight: 700,
                  }}
                >
                  {(currentRare || lastRareToast)?.badge}
                </span>
              )}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)', marginTop: '2px' }}>
              Tap the mascot ({wizardClicks}) to roll UI theme &amp; skin combinations or unlock rare presets.
            </div>
          </div>
        </div>
        <button
          type="button"
          className="replica-btn-2"
          onClick={handleWizardMascotClick}
          style={{ flex: 'none', height: '28px', padding: '0 10px', fontSize: '0.74rem', gap: '5px' }}
        >
          <Wand2 size={12} /> <span>Roll</span>
        </button>
      </div>

      {/* Shape-Shifting Checkboxes Toggle */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
        <div>
          <div className="settings-label">Shape-Shifting Checkboxes</div>
          <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)' }}>
            Morph checkboxes smoothly between geometric silhouettes.
          </div>
        </div>
        <button
          type="button"
          className="replica-btn-2"
          onClick={() => onPatchSettings({ shapeCheckboxes: !settings.shapeCheckboxes })}
          style={{
            flex: 'none',
            height: '28px',
            padding: '0 12px',
            fontSize: '0.74rem',
            background: settings.shapeCheckboxes ? 'var(--accent-primary)' : undefined,
            color: settings.shapeCheckboxes ? 'var(--text-on-accent, #0d0e11)' : undefined,
            borderColor: settings.shapeCheckboxes ? 'var(--accent-primary)' : undefined,
          }}
        >
          {settings.shapeCheckboxes ? 'Enabled' : 'Disabled'}
        </button>
      </div>

      {/* Shareable Theme Code */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        <div style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Sparkles size={12} style={{ color: 'var(--accent-primary)' }} /> Shareable Theme Code
        </div>
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <input
            type="text"
            readOnly
            className="export-input"
            value={currentCode}
            style={{ flex: 1, height: '28px', fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}
          />
          <button
            type="button"
            className="replica-btn-2"
            onClick={handleCopyCode}
            style={{ flex: 'none', height: '28px', padding: '0 10px', fontSize: '0.72rem', gap: '4px' }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />} <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          {settings.customAccentOverride && (
            <button
              type="button"
              className="replica-btn-2"
              onClick={() => onPatchSettings({ customAccentOverride: '' })}
              style={{ flex: 'none', height: '28px', padding: '0 10px', fontSize: '0.72rem' }}
            >
              Reset Accent
            </button>
          )}
        </div>
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <input
            type="text"
            className="export-input"
            placeholder="Paste DF-THEME-1-... code to import"
            value={pasteCode}
            onChange={(e) => setPasteCode(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleApplyPastedCode()}
            style={{ flex: 1, height: '28px', fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}
          />
          <button
            type="button"
            className="replica-btn-2"
            onClick={handleApplyPastedCode}
            style={{ flex: 'none', height: '28px', padding: '0 10px', fontSize: '0.72rem', gap: '4px' }}
          >
            <Download size={12} /> <span>Apply</span>
          </button>
        </div>
      </div>

      {/* Saved Rare Combinations */}
      {rareList.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', letterSpacing: '0.04em' }}>DISCOVERED RARE COMBINATIONS</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {rareList.map((item) => (
              <button
                key={item.id}
                type="button"
                className="replica-btn-2"
                onClick={() => applyThemeBundle(item.bundle, item)}
                style={{ flex: 'none', height: '26px', padding: '0 9px', fontSize: '0.72rem' }}
              >
                {item.name} ({item.rarity})
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
