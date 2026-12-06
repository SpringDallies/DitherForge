// DitherForge Shareable Theme Codes, UI Combination Randomizer, and Rare Discovery System

export const THEME_CODE_PREFIX = 'DF-THEME-1-';
const RARE_THEMES_STORAGE_KEY = 'ditherforge_rare_themes_v1';

export interface ThemeBundle {
  v: 1;
  theme: string;
  uiSkin: string;
  shapeCheckboxes: boolean;
  accentColor?: string;
}

export interface RareThemeInfo {
  id: string;
  name: string;
  rarity: 'RARE' | 'EPIC' | 'LEGENDARY' | 'MYTHIC';
  badge: string;
  bundle: ThemeBundle;
}

export const ALL_THEME_IDS: string[] = [
  'light_pro',
  'dark',
  'dark_pro',
  'nord',
  'evergreen',
  'gruvbox',
  'catppuccin_mocha',
  'tokyo_night',
  'kanagawa_wave',
  'rose_pine',
  'dracula',
  'monokai_pro',
  'solarized_dark',
  'one_dark',
];

export const ALL_SKIN_IDS: string[] = ['default', 'terminal'];

export const RARE_THEME_COMBINATIONS: RareThemeInfo[] = [
  {
    id: 'amber_anvil_forge',
    name: 'Amber Anvil Forge',
    rarity: 'MYTHIC',
    badge: 'MYTHIC',
    bundle: { v: 1, theme: 'gruvbox', uiSkin: 'terminal', shapeCheckboxes: true, accentColor: '#ff7a18' },
  },
  {
    id: 'phosphor_matrix_ops',
    name: 'Phosphor Matrix Ops',
    rarity: 'LEGENDARY',
    badge: 'LEGENDARY',
    bundle: { v: 1, theme: 'evergreen', uiSkin: 'terminal', shapeCheckboxes: true, accentColor: '#39ff14' },
  },
  {
    id: 'midnight_cathedral',
    name: 'Midnight Cathedral',
    rarity: 'EPIC',
    badge: 'EPIC',
    bundle: { v: 1, theme: 'dracula', uiSkin: 'default', shapeCheckboxes: true, accentColor: '#ff3366' },
  },
  {
    id: 'illuminated_vellum',
    name: 'Illuminated Vellum',
    rarity: 'RARE',
    badge: 'RARE',
    bundle: { v: 1, theme: 'rose_pine', uiSkin: 'default', shapeCheckboxes: true, accentColor: '#fbbf24' },
  },
  {
    id: 'northern_iron',
    name: 'Northern Iron',
    rarity: 'RARE',
    badge: 'RARE',
    bundle: { v: 1, theme: 'nord', uiSkin: 'terminal', shapeCheckboxes: true, accentColor: '#88c0d0' },
  },
];

function toBase64Url(str: string): string {
  if (typeof btoa === 'function') {
    return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return Buffer.from(str, 'utf8').toString('base64url');
}

function fromBase64Url(token: string): string {
  const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((token.length + 3) % 4);
  if (typeof atob === 'function') {
    return decodeURIComponent(escape(atob(padded)));
  }
  return Buffer.from(token, 'base64url').toString('utf8');
}

export function encodeThemeCode(input: Omit<ThemeBundle, 'v'> | ThemeBundle): string {
  const payload: ThemeBundle = {
    v: 1,
    theme: String(input.theme || 'dark_pro'),
    uiSkin: String(input.uiSkin || 'default'),
    shapeCheckboxes: Boolean(input.shapeCheckboxes),
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
  };
  return `${THEME_CODE_PREFIX}${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeThemeCode(code: string): ThemeBundle | null {
  try {
    const clean = (code || '').trim();
    if (!clean.startsWith(THEME_CODE_PREFIX)) return null;
    const raw = fromBase64Url(clean.slice(THEME_CODE_PREFIX.length));
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const theme = ALL_THEME_IDS.includes(parsed.theme) ? parsed.theme : 'dark_pro';
    const uiSkin = ALL_SKIN_IDS.includes(parsed.uiSkin) ? parsed.uiSkin : 'default';
    return {
      v: 1,
      theme,
      uiSkin,
      shapeCheckboxes: Boolean(parsed.shapeCheckboxes),
      accentColor: typeof parsed.accentColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(parsed.accentColor)
        ? parsed.accentColor
        : undefined,
    };
  } catch {
    return null;
  }
}

export function detectRareThemeCombo(bundle: ThemeBundle): RareThemeInfo | null {
  return (
    RARE_THEME_COMBINATIONS.find(
      (r) =>
        r.bundle.theme === bundle.theme &&
        r.bundle.uiSkin === bundle.uiSkin &&
        (!r.bundle.accentColor || !bundle.accentColor || r.bundle.accentColor.toLowerCase() === bundle.accentColor.toLowerCase())
    ) || null
  );
}

export function loadSavedRareThemes(): RareThemeInfo[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(RARE_THEMES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => x && x.id && x.bundle) : [];
  } catch {
    return [];
  }
}

export function saveRareThemeDiscovery(info: RareThemeInfo): RareThemeInfo[] {
  const existing = loadSavedRareThemes().filter((r) => r.id !== info.id);
  const next = [info, ...existing].slice(0, 20);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RARE_THEMES_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {}
  return next;
}

export function rollWizardMascotTheme(clickCount: number): {
  bundle: ThemeBundle;
  rareInfo: RareThemeInfo | null;
  code: string;
} {
  const rollRare = clickCount % 3 === 0 || Math.random() < 0.35;
  let bundle: ThemeBundle;
  let rareInfo: RareThemeInfo | null = null;

  if (rollRare) {
    rareInfo = RARE_THEME_COMBINATIONS[Math.floor(Math.random() * RARE_THEME_COMBINATIONS.length)];
    bundle = { ...rareInfo.bundle };
    saveRareThemeDiscovery(rareInfo);
  } else {
    const theme = ALL_THEME_IDS[Math.floor(Math.random() * ALL_THEME_IDS.length)];
    const uiSkin = ALL_SKIN_IDS[Math.floor(Math.random() * ALL_SKIN_IDS.length)];
    bundle = {
      v: 1,
      theme,
      uiSkin,
      shapeCheckboxes: Math.random() < 0.5,
    };
    rareInfo = detectRareThemeCombo(bundle);
    if (rareInfo) {
      saveRareThemeDiscovery(rareInfo);
    }
  }

  return {
    bundle,
    rareInfo,
    code: encodeThemeCode(bundle),
  };
}
