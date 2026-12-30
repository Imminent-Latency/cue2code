import type { DockLayout, SidebarSide, UiPreferences } from "./dock-layout";
import { THEMES } from "./themes";

const LAYOUT_OPTIONS: readonly {
  label: string;
  layout: DockLayout;
  side?: SidebarSide;
}[] = [
  { label: "Floating", layout: "floating" },
  { label: "Sidebar left", layout: "sidebar", side: "left" },
  { label: "Sidebar right", layout: "sidebar", side: "right" },
];

export function AppearanceControls({
  prefs,
  onChange,
}: {
  prefs: UiPreferences;
  onChange: (patch: Partial<UiPreferences>) => void;
}) {
  return (
    <div className="pt-appearance">
      <div className="pt-theme-grid" role="radiogroup" aria-label="Theme">
        {THEMES.map((theme) => (
          <label key={theme.id} className="pt-choice pt-theme-card">
            <input
              type="radio"
              name="pt-theme"
              value={theme.id}
              checked={prefs.theme === theme.id}
              onChange={() => onChange({ theme: theme.id })}
            />
            <span
              className="pt-theme-swatch"
              aria-hidden="true"
              style={{
                background: theme.tokens.panel,
                borderColor: theme.tokens.lineStrong,
              }}
            >
              <span style={{ background: theme.tokens.text2 }} />
              <span style={{ background: theme.tokens.accent }} />
            </span>
            <span className="pt-choice-copy">
              <strong>{theme.name}</strong>
              <span>{theme.description}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="pt-layout-options" role="radiogroup" aria-label="Layout">
        {LAYOUT_OPTIONS.map((option) => (
          <label key={option.label} className="pt-choice">
            <input
              type="radio"
              name="pt-layout"
              value={option.label}
              checked={
                prefs.layout === option.layout &&
                (!option.side || prefs.sidebarSide === option.side)
              }
              onChange={() =>
                onChange({
                  layout: option.layout,
                  ...(option.side ? { sidebarSide: option.side } : {}),
                })
              }
            />
            <span className="pt-choice-copy">
              <strong>{option.label}</strong>
            </span>
          </label>
        ))}
      </div>
      <label className="pt-switch">
        <input
          type="checkbox"
          checked={!prefs.manualPictures}
          onChange={(e) => onChange({ manualPictures: !e.currentTarget.checked })}
        />
        <span>Take a picture of each region and comment you add</span>
      </label>
      <label className="pt-switch">
        <input
          type="checkbox"
          checked={Boolean(prefs.highlightOnHover)}
          onChange={(e) => onChange({ highlightOnHover: e.currentTarget.checked })}
        />
        <span>Outline components as you point at them in Comment</span>
      </label>
    </div>
  );
}

export const APPEARANCE_CSS = `
.pt-appearance {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.pt-theme-grid,
.pt-layout-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 6px;
}
.pt-layout-options {
  grid-template-columns: repeat(auto-fit, minmax(104px, 1fr));
}
.pt-choice {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
  padding: 7px 10px;
  border: 1px solid var(--pt-line);
  border-radius: 8px;
  background: var(--pt-well);
  color: var(--pt-text-2);
  cursor: pointer;
}
.pt-choice:hover {
  background: var(--pt-hover);
}
.pt-choice:has(input:checked) {
  border-color: var(--pt-accent);
  background: var(--pt-active);
  color: var(--pt-text);
}
.pt-choice:has(input:focus-visible) {
  outline: 2px solid var(--pt-accent);
  outline-offset: 2px;
}
.pt-choice input {
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.pt-switch {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  color: var(--pt-text-2);
  font-size: 12px;
  cursor: pointer;
}
.pt-switch input {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--pt-accent);
}
.pt-theme-swatch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 38px;
  height: 26px;
  flex-shrink: 0;
  border: 1px solid;
  border-radius: 6px;
}
.pt-theme-swatch > span {
  width: 9px;
  height: 9px;
  border-radius: 999px;
}
.pt-choice-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-size: 12px;
  line-height: 1.35;
}
.pt-choice-copy strong {
  font-weight: 500;
}
.pt-choice-copy > span {
  color: var(--pt-muted);
}
`;
