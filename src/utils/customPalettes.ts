// Curated Medieval & Manuscript Built-in Palettes
// Kept separate from src/dither-engine/palettes.js so engine integrity checksums stay intact.

// @ts-ignore
import { BUILTIN_PALETTES } from '../dither-engine/palettes.js';

export interface AppPaletteDef {
  id: string;
  name: string;
  category: string;
  colors: number[][];
}

export const CUSTOM_BUILTIN_PALETTES: AppPaletteDef[] = [
  {
    id: 'ye_olde_vellum_ink',
    name: 'Ye Olde Vellum & Iron Gall',
    category: 'Medieval',
    colors: [
      [22, 18, 15, 255],
      [62, 46, 34, 255],
      [126, 98, 68, 255],
      [188, 162, 122, 255],
      [234, 220, 189, 255],
      [246, 238, 218, 255],
    ],
  },
  {
    id: 'ye_olde_illuminated',
    name: 'Ye Olde Illuminated Manuscript',
    category: 'Medieval',
    colors: [
      [20, 17, 22, 255],
      [148, 34, 28, 255],
      [34, 68, 128, 255],
      [56, 108, 72, 255],
      [214, 170, 62, 255],
      [240, 227, 194, 255],
    ],
  },
  {
    id: 'ye_olde_woodcut_sepia',
    name: 'Ye Olde Woodcut Sepia',
    category: 'Medieval',
    colors: [
      [18, 13, 10, 255],
      [78, 52, 34, 255],
      [152, 114, 80, 255],
      [212, 188, 152, 255],
      [243, 234, 214, 255],
    ],
  },
  {
    id: 'ye_olde_tapestry',
    name: 'Ye Olde Heraldic Tapestry',
    category: 'Medieval',
    colors: [
      [28, 26, 30, 255],
      [134, 38, 42, 255],
      [48, 72, 104, 255],
      [68, 92, 54, 255],
      [194, 148, 66, 255],
      [224, 210, 182, 255],
    ],
  },
  {
    id: 'ye_olde_gothic_stained',
    name: 'Ye Olde Cathedral Glass',
    category: 'Medieval',
    colors: [
      [14, 14, 20, 255],
      [112, 22, 46, 255],
      [30, 62, 138, 255],
      [36, 112, 92, 255],
      [226, 152, 40, 255],
      [238, 228, 204, 255],
    ],
  },
  {
    id: 'ye_olde_alchemy',
    name: 'Ye Olde Alchemist Folio',
    category: 'Medieval',
    colors: [
      [24, 22, 20, 255],
      [96, 48, 52, 255],
      [54, 104, 98, 255],
      [178, 144, 62, 255],
      [192, 190, 180, 255],
      [242, 232, 202, 255],
    ],
  },
];

export const ALL_APP_PALETTES: AppPaletteDef[] = [...BUILTIN_PALETTES, ...CUSTOM_BUILTIN_PALETTES];

export function findAppPaletteById(
  id: string | null | undefined,
  savedPalettes: AppPaletteDef[] = []
): AppPaletteDef | undefined {
  if (!id) return undefined;
  return (
    ALL_APP_PALETTES.find((p) => p.id === id) ||
    savedPalettes.find((p) => p.id === id)
  );
}
