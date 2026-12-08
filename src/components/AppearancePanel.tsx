import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { motion } from 'motion/react';
import type { AppearanceMode, VisualStyle } from '../shared/types';
import { useAppStore } from '../store/useAppStore';
import {
  DARK_PALETTE_OPTIONS,
  DEFAULT_DARK_PALETTE,
  DEFAULT_LIGHT_PALETTE,
  LIGHT_PALETTE_OPTIONS,
  STYLE_TOKENS,
} from '../theme/tokens';

const STYLES: VisualStyle[] = ['generic', 'comic', 'hacker'];
const MODES: Array<{ id: AppearanceMode; label: string; icon: typeof Sun }> = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'Follow system', icon: Monitor },
];

export function AppearancePanel() {
  const {
    theme,
    resolvedMode,
    setStyle,
    setMode,
    setLightPalette,
    setDarkPalette,
  } = useAppStore();

  const selectedLightPalette = theme.lightPalette ?? DEFAULT_LIGHT_PALETTE;
  const selectedDarkPalette = theme.darkPalette ?? DEFAULT_DARK_PALETTE;

  return (
    <div className="space-y-6">
      {/* Visual Style */}
      <section className="space-y-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--cl-text)]">
            Visual Style
          </h3>
          <p className="text-xs text-[var(--cl-text-muted)]">
            Transforms typography, surfaces, bubbles, and motion physics.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {STYLES.map((styleId) => {
            const spec = STYLE_TOKENS[styleId];
            const active = theme.style === styleId;
            return (
              <motion.button
                key={styleId}
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={() => setStyle(styleId)}
                aria-pressed={active}
                className={`text-left p-3.5 rounded-[var(--cl-radius-md)] border transition-colors min-h-[44px] ${
                  active
                    ? 'bg-[var(--cl-accent-soft)] border-[var(--cl-accent)]'
                    : 'bg-[var(--cl-surface-alt)] border-[var(--cl-border)] hover:bg-[var(--cl-surface-hover)] hover:border-[var(--cl-accent-link)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-sm font-semibold text-[var(--cl-text)]"
                    style={{ fontFamily: spec.fontDisplay }}
                  >
                    {spec.label}
                  </span>
                  {active && (
                    <Check className="w-4 h-4 text-[var(--cl-accent-link)] shrink-0" />
                  )}
                </div>
                <p className="text-xs text-[var(--cl-text-muted)] mt-1.5 leading-relaxed">
                  {spec.description}
                </p>
              </motion.button>
            );
          })}
        </div>
      </section>

      {/* Appearance Mode */}
      <section className="space-y-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--cl-text)]">
            Appearance Mode
          </h3>
          <p className="text-xs text-[var(--cl-text-muted)]">
            Switch between light, dark, or match your operating system.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 p-1 bg-[var(--cl-surface-alt)] border border-[var(--cl-border)] rounded-[var(--cl-radius-md)]">
          {MODES.map((m) => {
            const Icon = m.icon;
            const active = theme.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                aria-pressed={active}
                className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-medium rounded-[var(--cl-radius-sm)] transition-colors min-h-[44px] whitespace-nowrap ${
                  active
                    ? 'bg-[var(--cl-surface)] text-[var(--cl-text)] shadow-sm border border-[var(--cl-border)]'
                    : 'text-[var(--cl-text-muted)] hover:text-[var(--cl-text)] hover:bg-[var(--cl-surface-hover)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{m.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Selectable Color Palettes */}
      <section className="space-y-4" aria-label="Color palettes">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--cl-text)]">
            Color Palettes
          </h3>
          <p className="text-xs text-[var(--cl-text-muted)]">
            Choose a coordinated palette for Light mode and Dark mode. Selecting a palette previews it immediately.
          </p>
        </div>

        {/* Light Mode Palettes */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--cl-text)]">
            <Sun className="w-3.5 h-3.5 text-[var(--cl-icon)] shrink-0" />
            <span>Light Mode Palettes</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {LIGHT_PALETTE_OPTIONS.map((option) => {
              const isSelected = selectedLightPalette === option.id;
              const isCurrentlyActive = isSelected && resolvedMode === 'light';
              return (
                <motion.button
                  key={option.id}
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  onClick={() => setLightPalette(option.id)}
                  aria-pressed={isSelected}
                  className={`text-left p-3.5 rounded-[var(--cl-radius-md)] border space-y-3 transition-colors min-h-[44px] ${
                    isCurrentlyActive
                      ? 'bg-[var(--cl-accent-soft)] border-[var(--cl-accent)]'
                      : isSelected
                      ? 'bg-[var(--cl-surface-alt)] border-[var(--cl-accent-link)]'
                      : 'bg-[var(--cl-surface-alt)] border-[var(--cl-border)] hover:bg-[var(--cl-surface-hover)] hover:border-[var(--cl-accent-link)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--cl-text)] leading-snug">
                      {option.title}
                    </span>
                    {isSelected && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--cl-accent-link)] shrink-0">
                        <Check className="w-3.5 h-3.5" />
                        {isCurrentlyActive ? 'Active' : 'Saved'}
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] text-[var(--cl-text-muted)] leading-relaxed">
                    {option.description}
                  </p>

                  <div className="grid grid-cols-3 gap-2 pt-0.5">
                    {option.colors.map((color) => (
                      <div key={color.name} className="space-y-1 min-w-0">
                        <div
                          className="h-6 w-full rounded-[var(--cl-radius-sm)] border border-[var(--cl-border)]"
                          style={{ backgroundColor: color.hex }}
                          aria-hidden="true"
                        />
                        <div className="text-[11px] font-medium text-[var(--cl-text)] truncate">
                          {color.name}
                        </div>
                        <div className="text-[10px] text-[var(--cl-text-muted)] truncate">
                          {color.role}
                        </div>
                      </div>
                    ))}
                  </div>
                </motion.button>
              );
            })}
          </div>
        </div>

        {/* Dark Mode Palettes */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--cl-text)]">
            <Moon className="w-3.5 h-3.5 text-[var(--cl-icon)] shrink-0" />
            <span>Dark Mode Palettes</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {DARK_PALETTE_OPTIONS.map((option) => {
              const isSelected = selectedDarkPalette === option.id;
              const isCurrentlyActive = isSelected && resolvedMode === 'dark';
              return (
                <motion.button
                  key={option.id}
                  type="button"
                  whileTap={{ scale: 0.985 }}
                  onClick={() => setDarkPalette(option.id)}
                  aria-pressed={isSelected}
                  className={`text-left p-3.5 rounded-[var(--cl-radius-md)] border space-y-3 transition-colors min-h-[44px] ${
                    isCurrentlyActive
                      ? 'bg-[var(--cl-accent-soft)] border-[var(--cl-accent)]'
                      : isSelected
                      ? 'bg-[var(--cl-surface-alt)] border-[var(--cl-accent-link)]'
                      : 'bg-[var(--cl-surface-alt)] border-[var(--cl-border)] hover:bg-[var(--cl-surface-hover)] hover:border-[var(--cl-accent-link)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--cl-text)] leading-snug">
                      {option.title}
                    </span>
                    {isSelected && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--cl-accent-link)] shrink-0">
                        <Check className="w-3.5 h-3.5" />
                        {isCurrentlyActive ? 'Active' : 'Saved'}
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] text-[var(--cl-text-muted)] leading-relaxed">
                    {option.description}
                  </p>

                  <div className="grid grid-cols-3 gap-2 pt-0.5">
                    {option.colors.map((color) => (
                      <div key={color.name} className="space-y-1 min-w-0">
                        <div
                          className="h-6 w-full rounded-[var(--cl-radius-sm)] border border-[var(--cl-border)]"
                          style={{ backgroundColor: color.hex }}
                          aria-hidden="true"
                        />
                        <div className="text-[11px] font-medium text-[var(--cl-text)] truncate">
                          {color.name}
                        </div>
                        <div className="text-[10px] text-[var(--cl-text-muted)] truncate">
                          {color.role}
                        </div>
                      </div>
                    ))}
                  </div>
                </motion.button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
