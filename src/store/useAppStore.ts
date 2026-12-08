import { create } from 'zustand';
import type {
  AppearanceMode,
  DarkPaletteId,
  LightPaletteId,
  LocalIdentityBundle,
  PublicPreKeyBundle,
  StoredMessage,
  ThemePreferences,
  VisualStyle,
} from '../shared/types';
import {
  DEFAULT_DARK_PALETTE,
  DEFAULT_LIGHT_PALETTE,
  applyThemeToDocument,
} from '../theme/tokens';

const THEME_STORAGE_KEY = 'cipherline_theme_prefs_v1';
const VALID_STYLES: ReadonlySet<VisualStyle> = new Set([
  'generic',
  'comic',
  'hacker',
]);
const VALID_MODES: ReadonlySet<AppearanceMode> = new Set([
  'light',
  'dark',
  'system',
]);
const VALID_LIGHT_PALETTES: ReadonlySet<LightPaletteId> = new Set([
  'red-beige-brown',
  'crimson-varden-cosmos',
]);
const VALID_DARK_PALETTES: ReadonlySet<DarkPaletteId> = new Set([
  'deep-blue-glacial-ocean',
  'sapphire-storm-frosted',
]);

function loadInitialTheme(): ThemePreferences {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ThemePreferences>;
      const style =
        parsed.style && VALID_STYLES.has(parsed.style)
          ? parsed.style
          : 'generic';
      const mode =
        parsed.mode && VALID_MODES.has(parsed.mode)
          ? parsed.mode
          : 'system';
      const lightPalette =
        parsed.lightPalette && VALID_LIGHT_PALETTES.has(parsed.lightPalette)
          ? parsed.lightPalette
          : DEFAULT_LIGHT_PALETTE;
      const darkPalette =
        parsed.darkPalette && VALID_DARK_PALETTES.has(parsed.darkPalette)
          ? parsed.darkPalette
          : DEFAULT_DARK_PALETTE;
      return { style, mode, lightPalette, darkPalette };
    }
  } catch {
    // ignore storage errors
  }
  return {
    style: 'generic',
    mode: 'system',
    lightPalette: DEFAULT_LIGHT_PALETTE,
    darkPalette: DEFAULT_DARK_PALETTE,
  };
}

interface AppState {
  theme: ThemePreferences;
  resolvedMode: 'light' | 'dark';
  setStyle: (style: VisualStyle) => void;
  setMode: (mode: AppearanceMode) => void;
  setLightPalette: (lightPalette: LightPaletteId) => void;
  setDarkPalette: (darkPalette: DarkPaletteId) => void;
  syncSystemTheme: () => void;

  identity: LocalIdentityBundle | null;
  setIdentity: (identity: LocalIdentityBundle | null) => void;

  directory: PublicPreKeyBundle[];
  setDirectory: (users: PublicPreKeyBundle[]) => void;

  activeConversationId: string | null;
  setActiveConversationId: (id: string | null) => void;

  messagesByConv: Record<string, StoredMessage[]>;
  setConversationMessages: (convId: string, messages: StoredMessage[]) => void;
  upsertMessage: (convId: string, message: StoredMessage) => void;
  removeMessage: (convId: string, messageId: string) => void;

  onlineUids: Set<string>;
  setOnlineUids: (uids: string[]) => void;
  setUserOnline: (uid: string, online: boolean) => void;

  typingByConv: Record<string, Record<string, boolean>>;
  setTyping: (convId: string, uid: string, active: boolean) => void;

  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
}

const initialTheme = loadInitialTheme();

export const useAppStore = create<AppState>((set, get) => ({
  theme: initialTheme,
  resolvedMode:
    typeof document !== 'undefined'
      ? applyThemeToDocument(initialTheme)
      : 'dark',

  setStyle: (style) => {
    const next: ThemePreferences = { ...get().theme, style };
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    const resolvedMode = applyThemeToDocument(next);
    set({ theme: next, resolvedMode });
  },

  setMode: (mode) => {
    const next: ThemePreferences = { ...get().theme, mode };
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    const resolvedMode = applyThemeToDocument(next);
    set({ theme: next, resolvedMode });
  },

  setLightPalette: (lightPalette) => {
    const prev = get().theme;
    const next: ThemePreferences = {
      ...prev,
      lightPalette,
      mode: get().resolvedMode === 'light' ? prev.mode : 'light',
    };
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    const resolvedMode = applyThemeToDocument(next);
    set({ theme: next, resolvedMode });
  },

  setDarkPalette: (darkPalette) => {
    const prev = get().theme;
    const next: ThemePreferences = {
      ...prev,
      darkPalette,
      mode: get().resolvedMode === 'dark' ? prev.mode : 'dark',
    };
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    const resolvedMode = applyThemeToDocument(next);
    set({ theme: next, resolvedMode });
  },

  syncSystemTheme: () => {
    const resolvedMode = applyThemeToDocument(get().theme);
    set({ resolvedMode });
  },

  identity: null,
  setIdentity: (identity) => set({ identity }),

  directory: [],
  setDirectory: (directory) => set({ directory }),

  activeConversationId: null,
  setActiveConversationId: (activeConversationId) => set({ activeConversationId }),

  messagesByConv: {},
  setConversationMessages: (convId, messages) =>
    set((state) => ({
      messagesByConv: {
        ...state.messagesByConv,
        [convId]: [...messages].sort((a, b) => a.createdAtMs - b.createdAtMs),
      },
    })),

  upsertMessage: (convId, message) =>
    set((state) => {
      const existing = state.messagesByConv[convId] ?? [];
      const idx = existing.findIndex((m) => m.id === message.id);
      const nextList =
        idx >= 0
          ? existing.map((m, i) => (i === idx ? message : m))
          : [...existing, message];
      return {
        messagesByConv: {
          ...state.messagesByConv,
          [convId]: nextList.sort((a, b) => a.createdAtMs - b.createdAtMs),
        },
      };
    }),

  removeMessage: (convId, messageId) =>
    set((state) => {
      const existing = state.messagesByConv[convId] ?? [];
      return {
        messagesByConv: {
          ...state.messagesByConv,
          [convId]: existing.filter((m) => m.id !== messageId),
        },
      };
    }),

  onlineUids: new Set<string>(),
  setOnlineUids: (uids) => set({ onlineUids: new Set(uids) }),
  setUserOnline: (uid, online) =>
    set((state) => {
      const next = new Set(state.onlineUids);
      if (online) next.add(uid);
      else next.delete(uid);
      return { onlineUids: next };
    }),

  typingByConv: {},
  setTyping: (convId, uid, active) =>
    set((state) => ({
      typingByConv: {
        ...state.typingByConv,
        [convId]: {
          ...(state.typingByConv[convId] ?? {}),
          [uid]: active,
        },
      },
    })),

  sidebarOpen: true,
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
}));
