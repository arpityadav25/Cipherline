import type {
  AppearanceMode,
  DarkPaletteId,
  LightPaletteId,
  ThemePreferences,
  VisualStyle,
} from '../shared/types';

export interface PaletteTokens {
  mode: 'light' | 'dark';
  label: string;
  bg: string;
  surface: string;
  surfaceAlt: string;
  surfaceHover: string;
  text: string;
  textMuted: string;
  icon: string;
  iconMuted: string;
  accent: string;
  accentHover: string;
  accentActive: string;
  accentSoft: string;
  accentText: string;
  accentLink: string;
  bubbleOut: string;
  bubbleOutText: string;
  bubbleIn: string;
  bubbleInText: string;
  border: string;
  borderStrong: string;
  scrim: string;
  mediaSurface: string;
  mediaSurfaceHover: string;
  mediaBorder: string;
  success: string;
  warning: string;
  danger: string;
  dangerBg: string;
  dangerHover: string;
  dangerText: string;
}

export interface StyleTokens {
  id: VisualStyle;
  label: string;
  description: string;
  fontDisplay: string;
  fontBody: string;
  fontMono: string;
  radiusSm: string;
  radiusMd: string;
  radiusLg: string;
  radiusBubble: string;
  borderWidth: string;
  shadowCard: string;
  shadowFloat: string;
}

export const STYLE_TOKENS: Record<VisualStyle, StyleTokens> = {
  generic: {
    id: 'generic',
    label: 'Generic',
    description: 'Clean editorial geometry, subtle hairline borders, calm transitions.',
    fontDisplay: '"Plus Jakarta Sans", system-ui, sans-serif',
    fontBody: '"DM Sans", system-ui, sans-serif',
    fontMono: '"JetBrains Mono", monospace',
    radiusSm: '0.5rem',
    radiusMd: '0.75rem',
    radiusLg: '1rem',
    radiusBubble: '1.125rem',
    borderWidth: '1px',
    shadowCard: '0 1px 2px rgba(0, 0, 0, 0.06), 0 4px 16px rgba(0, 0, 0, 0.04)',
    shadowFloat: '0 8px 30px rgba(0, 0, 0, 0.14)',
  },
  comic: {
    id: 'comic',
    label: 'Comic',
    description: 'Bold ink outlines, speech-bubble tails, expressive spring motion.',
    fontDisplay: '"Bricolage Grotesque", system-ui, sans-serif',
    fontBody: '"DM Sans", system-ui, sans-serif',
    fontMono: '"JetBrains Mono", monospace',
    radiusSm: '0.5rem',
    radiusMd: '0.875rem',
    radiusLg: '1.25rem',
    radiusBubble: '1.25rem',
    borderWidth: '2px',
    shadowCard: '3px 3px 0px var(--cl-border-strong)',
    shadowFloat: '5px 5px 0px var(--cl-border-strong)',
  },
  hacker: {
    id: 'hacker',
    label: 'Hacker',
    description: 'Monospace typography, crisp terminal edges, luminous depth.',
    fontDisplay: '"JetBrains Mono", monospace',
    fontBody: '"JetBrains Mono", monospace',
    fontMono: '"JetBrains Mono", monospace',
    radiusSm: '0.125rem',
    radiusMd: '0.25rem',
    radiusLg: '0.375rem',
    radiusBubble: '0.25rem',
    borderWidth: '1px',
    shadowCard: '0 0 0 1px var(--cl-border), 0 4px 20px rgba(0, 0, 0, 0.22)',
    shadowFloat: '0 0 24px color-mix(in srgb, var(--cl-accent-link) 18%, transparent)',
  },
};

export const DEFAULT_LIGHT_PALETTE: LightPaletteId = 'red-beige-brown';
export const DEFAULT_DARK_PALETTE: DarkPaletteId = 'deep-blue-glacial-ocean';

/**
 * Light Theme Palette 1: Red + Beige + Brown
 * - Beige: Primary background and surfaces (#F4EDE2 / #FAF6EE / #EAE0D0)
 * - Brown: Secondary text, borders, icons, and supporting UI (#352013 / #6A4B37 / #D2BFA9)
 * - Red: Accent for important actions, highlights, active states, and outgoing bubbles (#B6242A)
 */
export const LIGHT_THEME_PALETTE: PaletteTokens = {
  mode: 'light',
  label: 'Red, Beige & Brown',
  bg: '#F4EDE2',
  surface: '#FAF6EE',
  surfaceAlt: '#EAE0D0',
  surfaceHover: '#E2D5C2',
  text: '#352013',
  textMuted: '#6A4B37',
  icon: '#5C3E2B',
  iconMuted: '#785640',
  accent: '#B6242A',
  accentHover: '#981B20',
  accentActive: '#7C1419',
  accentSoft: '#F2D8D5',
  accentText: '#FAF6EE',
  accentLink: '#A11E24',
  bubbleOut: '#B6242A',
  bubbleOutText: '#FAF6EE',
  bubbleIn: '#E8DDD0',
  bubbleInText: '#352013',
  border: '#D2BFA9',
  borderStrong: '#3B2314',
  scrim: 'rgba(38, 22, 13, 0.56)',
  mediaSurface: 'rgba(53, 32, 19, 0.10)',
  mediaSurfaceHover: 'rgba(53, 32, 19, 0.18)',
  mediaBorder: 'rgba(53, 32, 19, 0.20)',
  success: '#236B42',
  warning: '#9F5B12',
  danger: '#A81E24',
  dangerBg: '#A81E24',
  dangerHover: '#8B171C',
  dangerText: '#FAF6EE',
};

/**
 * Light Theme Palette 2: Crimson Blaze + Varden + Cosmos Blue
 * - Varden: Warm sunlit ivory-gold background and surfaces (#F8EECA / #FFF8DF / #EFE1B4)
 * - Cosmos Blue: Typography, borders, icons, and incoming message surfaces (#172A47 / #334E75 / #B8C8DF)
 * - Crimson Blaze: High-intent accent for primary actions, active states, and outgoing bubbles (#C8192B)
 */
export const CRIMSON_VARDEN_COSMOS_PALETTE: PaletteTokens = {
  mode: 'light',
  label: 'Crimson Blaze, Varden & Cosmos Blue',
  bg: '#F8EECA',
  surface: '#FFF8DF',
  surfaceAlt: '#EFE1B4',
  surfaceHover: '#E6D59E',
  text: '#172A47',
  textMuted: '#334E75',
  icon: '#27416B',
  iconMuted: '#46628B',
  accent: '#C8192B',
  accentHover: '#A81222',
  accentActive: '#8C0D1B',
  accentSoft: '#F9D8D6',
  accentText: '#FFF8DF',
  accentLink: '#A81222',
  bubbleOut: '#C8192B',
  bubbleOutText: '#FFF8DF',
  bubbleIn: '#DCE6F3',
  bubbleInText: '#172A47',
  border: '#B8C8DF',
  borderStrong: '#1D3557',
  scrim: 'rgba(23, 42, 71, 0.56)',
  mediaSurface: 'rgba(23, 42, 71, 0.08)',
  mediaSurfaceHover: 'rgba(23, 42, 71, 0.16)',
  mediaBorder: 'rgba(23, 42, 71, 0.22)',
  success: '#1D6B48',
  warning: '#9C5810',
  danger: '#B31526',
  dangerBg: '#B31526',
  dangerHover: '#920E1D',
  dangerText: '#FFF8DF',
};

/**
 * Dark Theme Palette 1: Deep Blue + Glacial Salt + Ocean City
 * - Deep Blue: Primary dark background and major interface surfaces (#071324 / #0D1D36)
 * - Glacial Salt: Text, icons, subtle highlights, and foreground elements (#EEF5F8 / #A9C2D1)
 * - Ocean City: Secondary surfaces, interactive elements, accents, and depth (#132B4A / #0B7088 / #48C2DC)
 */
export const DARK_THEME_PALETTE: PaletteTokens = {
  mode: 'dark',
  label: 'Deep Blue, Glacial Salt & Ocean City',
  bg: '#071324',
  surface: '#0D1D36',
  surfaceAlt: '#132B4A',
  surfaceHover: '#183559',
  text: '#EEF5F8',
  textMuted: '#A9C2D1',
  icon: '#DCE9F0',
  iconMuted: '#9CB6C6',
  accent: '#0B7088',
  accentHover: '#085B70',
  accentActive: '#064758',
  accentSoft: '#11334E',
  accentText: '#F2F8FA',
  accentLink: '#48C2DC',
  bubbleOut: '#0B7088',
  bubbleOutText: '#F2F8FA',
  bubbleIn: '#163252',
  bubbleInText: '#EEF5F8',
  border: '#1F4166',
  borderStrong: '#CFE2EC',
  scrim: 'rgba(4, 10, 22, 0.72)',
  mediaSurface: 'rgba(238, 245, 248, 0.10)',
  mediaSurfaceHover: 'rgba(238, 245, 248, 0.18)',
  mediaBorder: 'rgba(169, 194, 209, 0.24)',
  success: '#34D399',
  warning: '#FBBF24',
  danger: '#F2737F',
  dangerBg: '#B82838',
  dangerHover: '#9B1F2D',
  dangerText: '#F2F8FA',
};

/**
 * Dark Theme Palette 2: Deep Sapphire + Storm Blue + Frosted Sky
 * - Deep Sapphire: Primary midnight-sapphire canvas and major surfaces (#081026 / #0F1A3B)
 * - Storm Blue: Secondary surfaces, interactive actions, and depth (#182752 / #2D5DA8)
 * - Frosted Sky: Icy sky-blue text, icons, and crisp highlights (#ECF5FD / #AFC8E2 / #82C8F6)
 */
export const SAPPHIRE_STORM_FROSTED_PALETTE: PaletteTokens = {
  mode: 'dark',
  label: 'Deep Sapphire, Storm Blue & Frosted Sky',
  bg: '#081026',
  surface: '#0F1A3B',
  surfaceAlt: '#182752',
  surfaceHover: '#21346B',
  text: '#ECF5FD',
  textMuted: '#AFC8E2',
  icon: '#DCEBFA',
  iconMuted: '#9AB7D6',
  accent: '#2D5DA8',
  accentHover: '#244C8C',
  accentActive: '#1C3C70',
  accentSoft: '#182D5C',
  accentText: '#F5FAFF',
  accentLink: '#82C8F6',
  bubbleOut: '#2D5DA8',
  bubbleOutText: '#F5FAFF',
  bubbleIn: '#1B2D5C',
  bubbleInText: '#ECF5FD',
  border: '#263B70',
  borderStrong: '#C9E2F7',
  scrim: 'rgba(4, 8, 22, 0.74)',
  mediaSurface: 'rgba(236, 245, 253, 0.10)',
  mediaSurfaceHover: 'rgba(236, 245, 253, 0.18)',
  mediaBorder: 'rgba(175, 200, 226, 0.26)',
  success: '#34D399',
  warning: '#FBBF24',
  danger: '#F47A86',
  dangerBg: '#B82838',
  dangerHover: '#9B1F2D',
  dangerText: '#F5FAFF',
};

export const LIGHT_PALETTES: Record<LightPaletteId, PaletteTokens> = {
  'red-beige-brown': LIGHT_THEME_PALETTE,
  'crimson-varden-cosmos': CRIMSON_VARDEN_COSMOS_PALETTE,
};

export const DARK_PALETTES: Record<DarkPaletteId, PaletteTokens> = {
  'deep-blue-glacial-ocean': DARK_THEME_PALETTE,
  'sapphire-storm-frosted': SAPPHIRE_STORM_FROSTED_PALETTE,
};

export interface PaletteOptionSpec<T extends string = string> {
  id: T;
  mode: 'light' | 'dark';
  title: string;
  description: string;
  colors: Array<{
    name: string;
    role: string;
    hex: string;
  }>;
}

export const LIGHT_PALETTE_OPTIONS: Array<PaletteOptionSpec<LightPaletteId>> = [
  {
    id: 'red-beige-brown',
    mode: 'light',
    title: 'Red, Beige & Brown',
    description: 'Warm beige surfaces, brown typography & borders, and red action accents.',
    colors: [
      { name: 'Red', role: 'Accents & actions', hex: LIGHT_THEME_PALETTE.accent },
      { name: 'Beige', role: 'Background & surfaces', hex: LIGHT_THEME_PALETTE.bg },
      { name: 'Brown', role: 'Text, icons & borders', hex: LIGHT_THEME_PALETTE.textMuted },
    ],
  },
  {
    id: 'crimson-varden-cosmos',
    mode: 'light',
    title: 'Crimson Blaze, Varden & Cosmos Blue',
    description: 'Sunlit varden surfaces, cosmos blue typography & borders, and crimson blaze accents.',
    colors: [
      { name: 'Crimson Blaze', role: 'Accents & actions', hex: CRIMSON_VARDEN_COSMOS_PALETTE.accent },
      { name: 'Varden', role: 'Background & surfaces', hex: CRIMSON_VARDEN_COSMOS_PALETTE.bg },
      { name: 'Cosmos Blue', role: 'Text, icons & borders', hex: CRIMSON_VARDEN_COSMOS_PALETTE.icon },
    ],
  },
];

export const DARK_PALETTE_OPTIONS: Array<PaletteOptionSpec<DarkPaletteId>> = [
  {
    id: 'deep-blue-glacial-ocean',
    mode: 'dark',
    title: 'Deep Blue, Glacial Salt & Ocean City',
    description: 'Deep blue surfaces, glacial salt foregrounds, and ocean city interactive depth.',
    colors: [
      { name: 'Deep Blue', role: 'Background & surfaces', hex: DARK_THEME_PALETTE.surface },
      { name: 'Glacial Salt', role: 'Text & foregrounds', hex: DARK_THEME_PALETTE.text },
      { name: 'Ocean City', role: 'Accents & depth', hex: DARK_THEME_PALETTE.accent },
    ],
  },
  {
    id: 'sapphire-storm-frosted',
    mode: 'dark',
    title: 'Deep Sapphire, Storm Blue & Frosted Sky',
    description: 'Deep sapphire surfaces, storm blue interactive depth, and frosted sky foregrounds.',
    colors: [
      { name: 'Deep Sapphire', role: 'Background & surfaces', hex: SAPPHIRE_STORM_FROSTED_PALETTE.surface },
      { name: 'Storm Blue', role: 'Accents & depth', hex: SAPPHIRE_STORM_FROSTED_PALETTE.accent },
      { name: 'Frosted Sky', role: 'Text & highlights', hex: SAPPHIRE_STORM_FROSTED_PALETTE.accentLink },
    ],
  },
];

export function resolveAppearanceMode(mode: AppearanceMode): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
  return 'dark';
}

export function applyThemeToDocument(prefs: ThemePreferences): 'light' | 'dark' {
  const resolvedMode = resolveAppearanceMode(prefs.mode);
  const lightId =
    prefs.lightPalette && prefs.lightPalette in LIGHT_PALETTES
      ? prefs.lightPalette
      : DEFAULT_LIGHT_PALETTE;
  const darkId =
    prefs.darkPalette && prefs.darkPalette in DARK_PALETTES
      ? prefs.darkPalette
      : DEFAULT_DARK_PALETTE;

  const palette =
    resolvedMode === 'dark' ? DARK_PALETTES[darkId] : LIGHT_PALETTES[lightId];
  const style = STYLE_TOKENS[prefs.style] ?? STYLE_TOKENS.generic;

  const root = document.documentElement;
  if (resolvedMode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.setAttribute('data-style', prefs.style);
  root.setAttribute('data-theme-mode', resolvedMode);
  root.setAttribute('data-palette', resolvedMode === 'dark' ? darkId : lightId);

  const resolvedCardShadow =
    prefs.style === 'hacker' && resolvedMode === 'dark'
      ? '0 0 0 1px var(--cl-border), 0 0 18px color-mix(in srgb, var(--cl-accent-link) 16%, transparent)'
      : style.shadowCard;

  root.style.setProperty('--cl-bg', palette.bg);
  root.style.setProperty('--cl-surface', palette.surface);
  root.style.setProperty('--cl-surface-alt', palette.surfaceAlt);
  root.style.setProperty('--cl-surface-hover', palette.surfaceHover);
  root.style.setProperty('--cl-text', palette.text);
  root.style.setProperty('--cl-text-muted', palette.textMuted);
  root.style.setProperty('--cl-icon', palette.icon);
  root.style.setProperty('--cl-icon-muted', palette.iconMuted);
  root.style.setProperty('--cl-accent', palette.accent);
  root.style.setProperty('--cl-accent-hover', palette.accentHover);
  root.style.setProperty('--cl-accent-active', palette.accentActive);
  root.style.setProperty('--cl-accent-soft', palette.accentSoft);
  root.style.setProperty('--cl-accent-text', palette.accentText);
  root.style.setProperty('--cl-accent-link', palette.accentLink);
  root.style.setProperty('--cl-bubble-out', palette.bubbleOut);
  root.style.setProperty('--cl-bubble-out-text', palette.bubbleOutText);
  root.style.setProperty('--cl-bubble-in', palette.bubbleIn);
  root.style.setProperty('--cl-bubble-in-text', palette.bubbleInText);
  root.style.setProperty('--cl-border', palette.border);
  root.style.setProperty('--cl-border-strong', palette.borderStrong);
  root.style.setProperty('--cl-scrim', palette.scrim);
  root.style.setProperty('--cl-media-surface', palette.mediaSurface);
  root.style.setProperty('--cl-media-surface-hover', palette.mediaSurfaceHover);
  root.style.setProperty('--cl-media-border', palette.mediaBorder);
  root.style.setProperty('--cl-success', palette.success);
  root.style.setProperty('--cl-warning', palette.warning);
  root.style.setProperty('--cl-danger', palette.danger);
  root.style.setProperty('--cl-danger-bg', palette.dangerBg);
  root.style.setProperty('--cl-danger-hover', palette.dangerHover);
  root.style.setProperty('--cl-danger-text', palette.dangerText);

  root.style.setProperty('--cl-font-display', style.fontDisplay);
  root.style.setProperty('--cl-font-body', style.fontBody);
  root.style.setProperty('--cl-font-mono', style.fontMono);
  root.style.setProperty('--cl-radius-sm', style.radiusSm);
  root.style.setProperty('--cl-radius-md', style.radiusMd);
  root.style.setProperty('--cl-radius-lg', style.radiusLg);
  root.style.setProperty('--cl-radius-bubble', style.radiusBubble);
  root.style.setProperty('--cl-border-width', style.borderWidth);
  root.style.setProperty('--cl-shadow-card', resolvedCardShadow);
  root.style.setProperty('--cl-shadow-float', style.shadowFloat);

  return resolvedMode;
}
