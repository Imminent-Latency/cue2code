import { APPEARANCE_CSS } from "./appearance";
import { TOOLTIP_CSS } from "./tooltip";
import { THEME_CSS } from "./themes";

export const OVERLAY_CSS = `
${THEME_CSS}
:host {
  all: initial;
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}

*, *::before, *::after {
  box-sizing: border-box;
}

.pt-root {
  --pt-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --pt-radius-sm: 6px;
  --pt-radius-md: 8px;
  --pt-radius-panel: 16px;
  --pt-ease: cubic-bezier(0.2, 0, 0, 1);
  color: var(--pt-text);
}

/* Sketch full-viewport SVG stage */
.pt-sketch-stage {
  position: fixed;
  inset: 0;
  z-index: 2147483639;
  pointer-events: none;
  display: block;
}
.pt-sketch-stage.is-drawing {
  pointer-events: auto;
  cursor: crosshair;
  touch-action: none;
}
.pt-sketch-stage.is-text-mode {
  cursor: text;
}
.pt-sketch-text-pill,
.pt-sketch-text-input {
  position: fixed;
  z-index: 2147483641;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1.25px solid var(--pt-accent);
  background: rgba(15, 17, 18, 0.9);
  box-shadow: 0 4px 14px var(--pt-shadow);
}
.pt-sketch-text-pill {
  pointer-events: none;
  white-space: pre;
}
.pt-sketch-text-input {
  pointer-events: auto;
  min-width: 140px;
  max-width: 280px;
  outline: none;
}
.pt-sketch-text-input {
  height: 27px;
  /* The label pill stays dark in every theme because ink colors are pastel. */
  --pt-field-hint: #a1a1aa;
}

/* Saved & live region bounding boxes */
.pt-region-box,
.pt-marquee-box {
  position: fixed;
  z-index: 2147483640;
  pointer-events: none;
  border: 1.5px dashed var(--pt-mark);
  border-radius: 6px;
  background: var(--pt-mark-fill);
  box-shadow: 0 0 0 1px var(--pt-halo);
  transition: background 120ms var(--pt-ease), border-color 120ms var(--pt-ease);
}
.pt-region-box.is-highlighted {
  border-style: solid;
  background: var(--pt-mark-fill-strong);
}
.pt-marquee-box {
  border-style: solid;
  background: var(--pt-mark-fill-strong);
}
.pt-region-tag {
  position: absolute;
  left: 0;
  bottom: calc(100% + 4px);
  padding: 2px 8px;
  border-radius: var(--pt-radius-sm);
  background: var(--pt-bg);
  border: 1px solid var(--pt-accent);
  color: var(--pt-text);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  max-width: 340px;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 4px 12px var(--pt-shadow);
}
.pt-region-tag.is-below {
  bottom: auto;
  top: calc(100% + 4px);
}
.pt-region-remove {
  position: absolute;
  top: -10px;
  right: -10px;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid var(--pt-accent);
  background: var(--pt-bg);
  color: var(--pt-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  pointer-events: auto;
  box-shadow: 0 4px 12px var(--pt-shadow);
  transition:
    background 120ms var(--pt-ease),
    border-color 120ms var(--pt-ease),
    color 120ms var(--pt-ease),
    transform 120ms var(--pt-ease);
}
.pt-region-remove.is-inset {
  top: 4px;
  right: 4px;
}
.pt-region-remove:hover {
  background: color-mix(in srgb, var(--pt-danger) 20%, var(--pt-bg));
  border-color: var(--pt-danger);
  color: var(--pt-danger);
  transform: scale(1.06);
}

/* Hover inspection highlight */
.pt-picker-highlight {
  position: fixed;
  z-index: 2147483641;
  pointer-events: none;
  border: 2px solid var(--pt-mark);
  border-radius: 4px;
  background: var(--pt-mark-fill);
  box-shadow: 0 0 0 1px var(--pt-halo);
}
.pt-picker-tooltip {
  position: absolute;
  left: 0;
  bottom: calc(100% + 4px);
  padding: 2px 8px;
  border-radius: var(--pt-radius-sm);
  background: var(--pt-bg);
  border: 1px solid var(--pt-accent);
  color: var(--pt-text);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  max-width: 380px;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 4px 12px var(--pt-shadow);
}
.pt-picker-tooltip.is-below {
  bottom: auto;
  top: calc(100% + 4px);
}

/* Composer dock shell: inline styles place it when floating, .is-sidebar docks it.
   It must not become a containing block (no transform or filter): the snap hint and
   sidebar sub-bar inside it are fixed to the viewport. */
.pt-dock-shell {
  position: fixed;
  z-index: 2147483645;
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}
.pt-dock-shell > * {
  pointer-events: auto;
}
.pt-dock-shell.is-flipped {
  flex-direction: column-reverse;
}

/* Main glass composer card (mirrors .today-chat-composer) */
.pt-dock {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 8px;
  padding: 10px 12px 10px;
  border-radius: var(--pt-radius-panel);
  border: 1px solid var(--pt-line);
  background: var(--pt-glass);
  backdrop-filter: blur(14px);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.04) inset, 0 12px 32px var(--pt-shadow);
  transition: border-color 120ms var(--pt-ease), box-shadow 120ms var(--pt-ease);
}
.pt-dock:focus-within {
  border-color: var(--pt-line-strong);
  box-shadow: 0 0 0 1px var(--pt-line-strong), 0 12px 34px var(--pt-shadow);
}

/* Drag grip and window controls share the composer's first row with the chips */
.pt-grip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: var(--pt-radius-sm);
  background: transparent;
  color: var(--pt-muted);
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.pt-grip:hover {
  background: var(--pt-hover);
  color: var(--pt-text);
}
.pt-dock-shell.is-dragging,
.pt-dock-shell.is-dragging * {
  cursor: grabbing;
  user-select: none;
}
.pt-window-controls {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

/* Context chips row inside composer */
.pt-dock-chips {
  grid-column: 2;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 88px;
  overflow-y: auto;
}
.pt-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 24px;
  padding: 2px 8px;
  border-radius: var(--pt-radius-sm);
  border: 1px solid var(--pt-line);
  background: var(--pt-well);
  color: var(--pt-muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.25;
  cursor: pointer;
  transition: background 120ms var(--pt-ease), border-color 120ms var(--pt-ease), color 120ms var(--pt-ease);
}
.pt-chip:hover {
  background: var(--pt-hover);
  color: var(--pt-text);
}
.pt-chip-label {
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pt-chip.is-attached {
  color: var(--pt-text-2);
}
.pt-chip.is-accent {
  border-color: var(--pt-accent-line);
  background: var(--pt-well);
  color: var(--pt-accent);
  padding: 0 4px 0 8px;
  cursor: default;
}
button.pt-chip.is-accent {
  padding: 2px 8px;
  cursor: pointer;
}
.pt-chip.is-open {
  border-color: var(--pt-accent);
  background: var(--pt-active);
  color: var(--pt-text);
}
.pt-chip-main {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 2px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.pt-chip-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--pt-muted);
  cursor: pointer;
}
.pt-chip-remove:hover {
  background: var(--pt-hover);
  color: var(--pt-text);
}
.pt-chip-thread {
  margin-left: auto;
  color: var(--pt-text-2);
}
.pt-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--pt-accent);
  display: inline-block;
}

/* Borderless auto-growing prompt input */
.pt-dock-textarea {
  grid-column: 1 / -1;
  width: 100%;
  min-height: 24px;
  max-height: 140px;
  padding: 2px 2px 0;
  border: 0;
  background: transparent;
  color: var(--pt-text);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.5;
  resize: none;
  outline: none;
}

/* Bottom controls row inside unified composer */
.pt-dock-controls {
  grid-column: 1 / -1;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
}
.pt-dock-controls-left {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  min-width: 0;
}
.pt-dock-controls-right {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  flex-shrink: 0;
}
.pt-dock-cwd-label {
  max-width: 100px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Circular primary send / stop button (mirrors .today-chat-send-btn) */
.pt-dock-send {
  width: 30px;
  height: 30px;
  min-width: 30px;
  min-height: 30px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--pt-accent);
  color: var(--pt-accent-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: opacity 120ms var(--pt-ease), transform 120ms var(--pt-ease);
}
.pt-dock-send:hover:not(:disabled) {
  opacity: 0.92;
}
.pt-dock-send:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.pt-dock-send.is-stop {
  background: var(--pt-active);
  color: var(--pt-danger);
  border: 1px solid var(--pt-danger-line);
}

.pt-chip.is-accent.is-sent {
  border-color: var(--pt-line);
  color: var(--pt-muted);
}

/* Bars between the panel and the composer */
.pt-dock-bars {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pt-draft-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.pt-draft-list > li {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 8px;
}
.pt-make {
  display: inline-flex;
  align-items: center;
}
.pt-make .pt-agent-select {
  color: var(--pt-muted);
  font-size: 12px;
}
.pt-make > .pt-btn {
  padding: 0 6px;
  border-color: transparent;
  color: var(--pt-muted);
}

/* Pictures of all versions side by side */
.pt-overview {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
  margin: 0;
  padding: 12px;
  overflow-y: auto;
  list-style: none;
}
.pt-overview > li {
  display: flex;
}
.pt-overview-card {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 6px;
  border: 1px solid var(--pt-line);
  border-radius: var(--pt-radius-md);
  background: var(--pt-well);
  color: var(--pt-text);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.pt-overview-card strong {
  font-weight: 500;
}
.pt-overview-card:hover:not(:disabled) {
  border-color: var(--pt-line-strong);
}
.pt-overview-card.is-active {
  border-color: var(--pt-accent);
}
.pt-overview-card img,
.pt-overview-empty {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  border-radius: var(--pt-radius-sm);
  background: var(--pt-panel);
}
.pt-overview-card img {
  object-fit: cover;
  object-position: top;
}
.pt-overview-empty {
  display: grid;
  place-items: center;
  color: var(--pt-muted);
}
.pt-overview-note {
  margin: 10px 12px 0;
}

/* Versions of a chat's separate copy */
.pt-version-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
  border-radius: var(--pt-radius-panel);
  border: 1px solid var(--pt-line);
  background: var(--pt-glass);
  backdrop-filter: blur(14px);
  box-shadow: 0 8px 24px var(--pt-shadow);
}
.is-sidebar > .pt-dock-bars {
  flex-shrink: 0;
  margin: 10px 10px 0;
}
.is-sidebar .pt-version-bar {
  background: var(--pt-bg);
  backdrop-filter: none;
  box-shadow: none;
}
.pt-version-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.pt-version-list {
  flex-wrap: wrap;
  max-height: 86px;
  overflow-y: auto;
}
.pt-version-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}
.pt-version-note,
.pt-version-error {
  margin: 0;
}
.pt-version-note {
  max-height: 54px;
  overflow-y: auto;
  color: var(--pt-text-2);
  font-size: 12px;
}
.pt-version-note strong {
  font-weight: 500;
  color: var(--pt-text);
}
.pt-version-error {
  max-height: 120px;
  overflow-y: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.pt-preview-lead {
  margin: 0;
  color: var(--pt-text-2);
}
.pt-preview-search {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pt-preview-facts {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px 12px;
  margin: 0;
  font-size: 12px;
}
.pt-preview-facts > dt {
  color: var(--pt-muted);
}
.pt-preview-facts > dd {
  margin: 0;
}
.pt-preview-facts code,
.pt-preview-files code {
  font-family: var(--pt-mono);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.pt-preview-files {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.pt-preview-files > li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
}
.pt-preview-files > li > span {
  flex-shrink: 0;
}
.pt-preview-runs {
  color: var(--pt-danger);
}
.pt-preview-foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--pt-line);
}
.pt-copy-choice {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 10px 12px;
  border: 0;
  border-top: 1px solid var(--pt-line);
}
.pt-copy-choice > legend {
  float: left;
  padding: 0;
}
.pt-copy-option {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
}
.pt-copy-choice:disabled > .pt-copy-option {
  cursor: default;
}
.pt-copy-option > input {
  margin: 3px 0 0;
  accent-color: var(--pt-accent);
}
.pt-copy-option > span,
.pt-copy-option .pt-muted {
  display: block;
  overflow-wrap: anywhere;
}

/* Contextual sub-bar directly above composer (Sketch tools, Comment climb, Region armed) */
.pt-sub-bar {
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 10px;
  border-radius: var(--pt-radius-md);
  border: 1px solid var(--pt-line);
  background: var(--pt-glass);
  backdrop-filter: blur(12px);
  box-shadow: 0 8px 24px var(--pt-shadow);
}
.pt-sketch-tool-btn {
  min-width: 28px;
  padding: 0 6px;
}
.pt-sub-bar-sep {
  width: 1px;
  height: 16px;
  background: var(--pt-line);
  flex-shrink: 0;
}
.pt-color-swatches {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 2px;
}
.pt-swatch {
  width: 18px;
  height: 18px;
  min-width: 24px;
  min-height: 24px;
  padding: 0;
  border-radius: 999px;
  border: 3px solid var(--pt-bg);
  box-shadow: 0 0 0 1px var(--pt-line-strong);
  cursor: pointer;
}
.pt-swatch.is-active {
  box-shadow: 0 0 0 2px var(--pt-text);
}

/* Expandable panel between the composer and the far side of the viewport */
.pt-dock-panel {
  width: 100%;
  max-height: var(--pt-panel-max);
  display: flex;
  flex-direction: column;
  border-radius: var(--pt-radius-panel);
  border: 1px solid var(--pt-line);
  background: var(--pt-glass);
  backdrop-filter: blur(14px);
  color: var(--pt-text);
  box-shadow: 0 14px 36px var(--pt-shadow);
  overflow: hidden;
}
.pt-dock-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--pt-line);
}
.pt-dock-panel-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  color: var(--pt-text);
  min-width: 0;
}
.pt-dock-panel-sub {
  font-size: 12px;
  font-weight: 400;
  color: var(--pt-muted);
}
.pt-dock-panel-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.pt-dock-panel-body {
  padding: 12px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pt-dock-panel-foot {
  padding: 6px 12px 10px;
  background: var(--pt-well);
}

/* Minimized corner pill */
.pt-dock-minimized {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 2147483645;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border-radius: var(--pt-radius-md);
  border: 1px solid var(--pt-line-strong);
  background: var(--pt-glass);
  backdrop-filter: blur(12px);
  box-shadow: 0 10px 28px var(--pt-shadow);
}
.pt-dock-minimized.is-left {
  right: auto;
  left: 18px;
}
.pt-btn.is-dock-pill {
  border-color: transparent;
  background: transparent;
}
.pt-btn.is-dock-pill:hover {
  background: var(--pt-hover);
}
.pt-pill-count {
  padding: 1px 6px;
  border-radius: var(--pt-radius-sm);
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
  color: var(--pt-accent);
  font-size: 12px;
  font-weight: 500;
}

/* Mode segmented switch */
.pt-work-tools {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--pt-radius-md);
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
}
.pt-hint {
  font-size: 12px;
  color: var(--pt-muted);
  white-space: nowrap;
}

/* Shared controls (min 24px target floor, 12px text floor) */
.pt-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  min-height: 24px;
  padding: 0 9px;
  border-radius: var(--pt-radius-sm);
  border: 1px solid var(--pt-line);
  background: var(--pt-panel);
  color: var(--pt-text-2);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms var(--pt-ease), border-color 120ms var(--pt-ease), color 120ms var(--pt-ease);
}
.pt-btn:hover:not(:disabled) {
  background: var(--pt-hover);
  color: var(--pt-text);
}
.pt-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
.pt-work-tools .pt-btn {
  height: 24px;
  border-color: transparent;
  background: transparent;
  padding: 0 8px;
}
.pt-work-tools .pt-btn:hover:not(:disabled) {
  background: var(--pt-hover);
}
.pt-btn.is-active {
  background: var(--pt-active);
  border-color: var(--pt-accent-line);
  color: var(--pt-accent);
}
.pt-btn.is-primary {
  background: var(--pt-accent);
  border-color: var(--pt-accent);
  color: var(--pt-accent-ink);
}
.pt-btn.is-primary:hover:not(:disabled) {
  opacity: 0.92;
}
.pt-btn.is-subtle {
  background: transparent;
  border-color: var(--pt-line);
  color: var(--pt-text-2);
}
.pt-btn.is-danger {
  color: var(--pt-danger);
  border-color: var(--pt-danger-line);
  background: transparent;
}
.pt-btn.is-danger:hover:not(:disabled) {
  background: var(--pt-hover);
}

.pt-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  min-width: 24px;
  min-height: 24px;
  padding: 0;
  border-radius: var(--pt-radius-sm);
  border: 1px solid transparent;
  background: transparent;
  color: var(--pt-muted);
  cursor: pointer;
  transition: background 120ms var(--pt-ease), border-color 120ms var(--pt-ease), color 120ms var(--pt-ease);
}
.pt-icon-btn:hover:not(:disabled) {
  background: var(--pt-hover);
  color: var(--pt-text);
}
.pt-icon-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.pt-icon-btn.is-active {
  background: var(--pt-active);
  border-color: var(--pt-accent-line);
  color: var(--pt-accent);
}
.pt-icon-btn.is-danger-ghost:hover:not(:disabled) {
  color: var(--pt-danger);
}

.pt-select,
.pt-input,
.pt-textarea {
  font-family: inherit;
  font-size: 12px;
  color: var(--pt-text);
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
  border-radius: var(--pt-radius-sm);
  outline: none;
}
.pt-select {
  height: 28px;
  padding: 0 8px;
  cursor: pointer;
}
.pt-input {
  height: 28px;
  padding: 0 8px;
  width: 100%;
}
.pt-textarea {
  width: 100%;
  padding: 7px 9px;
  min-height: 66px;
  line-height: 1.45;
  font-size: 13px;
}
.pt-select:focus,
.pt-input.is-focused,
.pt-textarea.is-focused {
  border-color: var(--pt-line-strong);
}
/* The text is inside the frame, so it only takes its look and its space from here. */
.pt-private-field {
  display: block;
  --pt-field-hint: var(--pt-muted);
}
/* Until the frame has the theme, Chrome would paint it white. */
.pt-private-field.is-loading {
  opacity: 0;
}

.pt-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.pt-label {
  font-size: 12px;
  color: var(--pt-text-2);
  font-weight: 500;
}
.pt-muted {
  color: var(--pt-muted);
  font-size: 12px;
  line-height: 1.45;
}

@keyframes pt-spin {
  to {
    transform: rotate(360deg);
  }
}
.pt-spin {
  animation: pt-spin 1s linear infinite;
}

/* Pin markers */
.pt-pin-marker {
  position: fixed;
  z-index: 2147483642;
  transform: translate(-50%, -50%);
  width: 24px;
  height: 24px;
  padding: 0;
  border-radius: 999px;
  border: 2px solid var(--pt-bg);
  background: var(--pt-accent);
  color: var(--pt-accent-ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 3px 10px var(--pt-shadow);
  transition: transform 120ms var(--pt-ease);
}
.pt-pin-marker.is-sent {
  background: var(--pt-panel);
  color: var(--pt-text-2);
}
.pt-pin-marker:hover,
.pt-pin-marker.is-active {
  transform: translate(-50%, -50%) scale(1.12);
  box-shadow: 0 0 0 3px var(--pt-accent-soft), 0 4px 12px var(--pt-shadow);
}

.pt-pin-sent {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-basis: 100%;
}

/* Pin comment popover */
.pt-pin-popover {
  position: fixed;
  z-index: 2147483644;
  width: 332px;
  max-width: calc(100vw - 24px);
  padding: 10px 12px;
  border-radius: var(--pt-radius-md);
  border: 1px solid var(--pt-line-strong);
  background: var(--pt-panel);
  color: var(--pt-text);
  box-shadow: 0 14px 36px var(--pt-shadow);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pt-pin-popover-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pt-pin-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 20px;
  padding: 0 6px;
  border-radius: var(--pt-radius-sm);
  background: var(--pt-well);
  border: 1px solid var(--pt-accent-line);
  color: var(--pt-accent);
  font-size: 12px;
  font-weight: 500;
}
.pt-pin-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pt-pin-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border-radius: var(--pt-radius-sm);
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
  font-size: 12px;
}
.pt-pin-source-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--pt-accent);
  font-family: var(--pt-mono);
  font-size: 12px;
  cursor: pointer;
  text-align: left;
  max-width: 100%;
  overflow: hidden;
}
.pt-pin-source-btn span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pt-pin-comp-path {
  color: var(--pt-text-2);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pt-pin-selector {
  color: var(--pt-muted);
  font-family: var(--pt-mono);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pt-pin-popover-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* Pins & Region component lists inside dock panel */
.pt-chat-list,
.pt-pin-drawer-list {
  margin: 0;
  padding: 6px 8px;
  list-style: none;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.pt-pin-drawer-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--pt-radius-sm);
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
}
.pt-chat-item {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: var(--pt-radius-sm);
  border: 1px solid transparent;
}
.pt-chat-item:hover {
  background: var(--pt-hover);
}
.pt-chat-item.is-current {
  background: var(--pt-well);
  border-color: var(--pt-line-strong);
}
.pt-chat-open {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--pt-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.pt-chat-name,
.pt-chat-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pt-chat-name {
  font-size: 13px;
}
.pt-chat-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--pt-muted);
  font-size: 12px;
}
.pt-pin-drawer-select {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.pt-pin-drawer-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
}
.pt-pin-drawer-copy strong {
  font-weight: 500;
  color: var(--pt-text);
}
.pt-pin-drawer-copy code {
  font-family: var(--pt-mono);
  font-size: 12px;
  color: var(--pt-accent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pt-pin-drawer-note {
  color: var(--pt-text-2);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.pt-pin-drawer-selector {
  color: var(--pt-muted);
  font-family: var(--pt-mono);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Workspace, A2A form, and Agent transcript inside dock panel */
.pt-agent-workspace-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: var(--pt-well);
}
.pt-agent-workspace-input {
  flex: 1;
  min-width: 0;
  font-family: var(--pt-mono);
  font-size: 12px;
}
.pt-web-folder {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 10px 12px;
  border-top: 1px solid var(--pt-line);
  overflow-wrap: anywhere;
}
.pt-web-folder-head {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  font-size: 12px;
}
.pt-web-folder-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pt-web-folder-head > select {
  flex: 1;
  min-width: 0;
  margin-left: 4px;
}
.pt-agent-workspace-status {
  font-size: 12px;
  color: var(--pt-muted);
}
.pt-agent-workspace-status.is-ok {
  color: var(--pt-accent);
}
.pt-agent-workspace-status.is-err {
  color: var(--pt-danger);
}
.pt-agent-add-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  background: var(--pt-well);
}
.pt-agent-add-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex-wrap: wrap;
}
.pt-agent-transcript {
  flex: 1 1 auto;
  min-height: 96px;
  max-height: 320px;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.pt-agent-empty {
  color: var(--pt-muted);
  font-size: 13px;
  line-height: 1.5;
}
.pt-agent-empty p {
  margin: 0;
}
.pt-setup-box {
  padding: 10px;
  border-radius: var(--pt-radius-sm);
  border: 1px solid var(--pt-line);
  background: var(--pt-well);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}
.pt-setup-cmd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--pt-radius-sm);
  background: var(--pt-bg);
  border: 1px solid var(--pt-line);
  font-family: var(--pt-mono);
  font-size: 12px;
  color: var(--pt-accent);
  overflow-x: auto;
}
.pt-agent-turn {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  line-height: 1.5;
}
.pt-agent-turn.user {
  align-self: flex-end;
  max-width: 86%;
  padding: 7px 11px;
  border-radius: var(--pt-radius-md);
  border: 1px solid var(--pt-line);
  background: var(--pt-well);
}
.pt-agent-user-text {
  margin: 0;
  color: var(--pt-text);
  overflow-wrap: anywhere;
}
.pt-agent-turn-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  color: var(--pt-muted);
}
.pt-agent-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border-radius: var(--pt-radius-sm);
  border: 1px solid var(--pt-line);
  background: var(--pt-well);
  color: var(--pt-text-2);
}
.pt-agent-status.is-completed {
  color: var(--pt-accent);
  border-color: var(--pt-accent-line);
}
.pt-agent-status.is-failed {
  color: var(--pt-danger);
  border-color: var(--pt-danger-line);
}
.pt-agent-transport {
  font-family: var(--pt-mono);
  font-size: 12px;
  color: var(--pt-muted);
}
.pt-agent-thoughts {
  border-left: 2px solid var(--pt-line);
  padding-left: 8px;
  color: var(--pt-muted);
  font-size: 12px;
}
.pt-agent-thoughts summary {
  cursor: pointer;
}
.pt-agent-thoughts pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: var(--pt-mono);
  font-size: 12px;
  max-height: 120px;
  overflow: auto;
}
.pt-agent-tools {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.pt-agent-tool-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--pt-text-2);
}
.pt-agent-tool-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pt-agent-tool-row small {
  color: var(--pt-muted);
  font-size: 12px;
}
.pt-agent-tool-row.is-failed {
  color: var(--pt-danger);
}
.pt-agent-artifacts {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pt-agent-artifact {
  padding: 8px 10px;
  border-radius: var(--pt-radius-sm);
  border: 1px solid var(--pt-line);
  background: var(--pt-well);
  font-size: 12px;
}
.pt-agent-artifact pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 140px;
  overflow: auto;
  font-family: var(--pt-mono);
  font-size: 12px;
}
.pt-agent-artifact a {
  color: var(--pt-accent);
  text-decoration: underline;
}
.pt-error {
  margin: 0;
  color: var(--pt-danger);
  font-size: 12px;
  overflow-wrap: anywhere;
}

/* Lightweight Markdown */
.pt-md {
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-wrap: anywhere;
}
.pt-md p {
  margin: 0;
}
.pt-md h1, .pt-md h2, .pt-md h3 {
  margin: 4px 0 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--pt-text);
}
.pt-md ul, .pt-md ol {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.pt-md code {
  font-family: var(--pt-mono);
  font-size: 12px;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
  color: var(--pt-accent);
}
.pt-md pre {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--pt-radius-sm);
  border: 1px solid var(--pt-line);
  background: var(--pt-well);
  overflow-x: auto;
}
.pt-md pre code {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--pt-text);
}
.pt-md blockquote {
  margin: 0;
  padding-left: 10px;
  border-left: 2px solid var(--pt-line-strong);
  color: var(--pt-text-2);
}
.pt-md a {
  color: var(--pt-accent);
  text-decoration: underline;
}

/* Pictures of regions and comments */
.pt-picture {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
}
.pt-pin-drawer-item {
  flex-wrap: wrap;
}
.pt-pin-drawer-item > .pt-picture {
  flex-basis: 100%;
}
.pt-picture-img {
  display: block;
  max-width: 200px;
  max-height: 96px;
  margin-right: auto;
  border-radius: var(--pt-radius-sm);
  border: 1px solid var(--pt-line-strong);
}
.pt-chip-thumb {
  width: 24px;
  height: 16px;
  object-fit: cover;
  border-radius: 3px;
}
.pt-notice {
  grid-column: 1 / -1;
  margin: 0;
  padding-left: 8px;
  border-left: 2px solid var(--pt-line-strong);
  color: var(--pt-text-2);
  font-size: 12px;
  overflow-wrap: anywhere;
}

/* Docked sidebar */
.pt-dock-shell.is-sidebar {
  top: 0;
  bottom: 0;
  gap: 0;
  pointer-events: auto;
  background: var(--pt-panel);
  box-shadow: 0 0 32px var(--pt-shadow);
}
/* Next to the page there is nothing below it to cast a shadow on. */
.pt-dock-shell.is-pane {
  box-shadow: none;
}
.pt-dock-shell.is-sidebar.is-right {
  right: 0;
  border-left: 1px solid var(--pt-line);
}
.pt-dock-shell.is-sidebar.is-left {
  left: 0;
  border-right: 1px solid var(--pt-line);
}
.pt-sidebar-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
}
.pt-sidebar-head > .pt-window-controls {
  margin-left: auto;
}
.pt-agent-select {
  /* Size to the chosen agent, not to the longest option. */
  field-sizing: content;
  min-width: 0;
  max-width: 200px;
  padding: 0 4px;
  border-color: transparent;
  background: transparent;
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
}
.pt-agent-name {
  max-width: 200px;
  padding: 0 4px;
  overflow: hidden;
  color: var(--pt-text-2);
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pt-agent-select:hover:not(:disabled) {
  background: var(--pt-hover);
}
.pt-agent-select option,
.pt-agent-select optgroup {
  background: var(--pt-well);
}
/* Agent, folder and permission: quiet text buttons rather than more boxes */
.pt-agent-access {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.pt-dock-shell > .pt-agent-access {
  padding: 0 14px 10px;
}
.pt-agent-access .pt-btn:not(.is-danger) {
  border-color: transparent;
  color: var(--pt-muted);
}
.pt-agent-access .pt-btn:not(.is-danger):hover:not(:disabled) {
  color: var(--pt-text);
}
.pt-agent-access .pt-btn.is-active {
  background: transparent;
  color: var(--pt-text-2);
}
.pt-menu {
  inset: auto;
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  border: 1px solid var(--pt-line-strong);
  border-radius: var(--pt-radius-md);
  background: var(--pt-panel);
  color: var(--pt-text);
  box-shadow: 0 14px 36px var(--pt-shadow);
}
.pt-menu hr {
  height: 1px;
  margin: 4px;
  border: 0;
  background: var(--pt-line);
}
.pt-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--pt-radius-sm);
  background: transparent;
  color: var(--pt-text-2);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.pt-menu-item:hover:not(:disabled) {
  background: var(--pt-hover);
  color: var(--pt-text);
}
.pt-menu-item:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
.pt-menu-item.is-explained {
  align-items: flex-start;
  height: auto;
  padding: 8px;
  line-height: 1.45;
}
.pt-menu-item.is-explained strong,
.pt-menu-item.is-explained strong ~ span {
  display: block;
}
.pt-menu-item.is-explained strong {
  color: var(--pt-text);
  font-weight: 500;
}
.pt-menu-item.is-explained .pt-menu-problem {
  margin-top: 4px;
  color: var(--pt-danger);
}
.pt-menu-check {
  flex: 0 0 14px;
  height: 17px;
  color: var(--pt-accent);
}
.pt-menu-item > svg {
  flex-shrink: 0;
}
.pt-menu-item > kbd {
  margin-left: auto;
  color: var(--pt-muted);
  font-family: inherit;
  font-size: 12px;
}
.is-sidebar .pt-dock-panel {
  flex: 1 1 0;
  min-height: 0;
  max-height: none;
  border: 0;
  border-radius: 0;
  background: transparent;
  backdrop-filter: none;
  box-shadow: none;
}
.is-sidebar .pt-dock-panel-title {
  flex-wrap: wrap;
  row-gap: 0;
}
.is-sidebar .pt-agent-transcript {
  max-height: none;
}
.is-sidebar .pt-agent-add-form,
.is-sidebar .pt-agent-workspace-bar,
.is-sidebar .pt-dock-panel-foot {
  background: transparent;
}
.is-sidebar .pt-dock {
  flex-shrink: 0;
  margin: 10px;
  background: var(--pt-bg);
  backdrop-filter: none;
  box-shadow: none;
}
.is-sidebar .pt-dock:not(:last-child) {
  margin-bottom: 4px;
}
.is-sidebar .pt-dock-chips {
  grid-column: 1 / -1;
}
.is-sidebar .pt-chip-label {
  max-width: 150px;
}
.pt-sidebar-resize {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 1;
  width: 8px;
  cursor: col-resize;
  touch-action: none;
}
.is-right > .pt-sidebar-resize {
  left: -4px;
}
.is-left > .pt-sidebar-resize {
  right: -4px;
}
.pt-sidebar-resize::after {
  content: "";
  position: absolute;
  inset: 0 3px;
  background: transparent;
  transition: background 120ms var(--pt-ease);
}
/* A small grip, so the edge looks like it can be dragged */
.pt-sidebar-resize::before {
  content: "";
  position: absolute;
  top: calc(50% - 18px);
  left: 2px;
  width: 4px;
  height: 36px;
  border-radius: 2px;
  background: var(--pt-muted);
}
.pt-sidebar-resize:hover::before,
.pt-sidebar-resize:focus-visible::before,
.pt-sidebar-resize.is-active::before {
  background: var(--pt-accent);
}
.pt-sidebar-resize:hover::after,
.pt-sidebar-resize:focus-visible::after,
.pt-sidebar-resize.is-active::after {
  background: var(--pt-accent);
}
.pt-dock-shell > .pt-sub-bar-stage {
  position: fixed;
  bottom: 16px;
  display: flex;
  justify-content: center;
  padding: 0 12px;
  pointer-events: none;
}
.pt-sub-bar-stage > .pt-sub-bar {
  pointer-events: auto;
}
.pt-dock-shell > .pt-edge-snap-hint {
  position: fixed;
  top: 8px;
  bottom: 8px;
  z-index: -1;
  pointer-events: none;
  border: 2px dashed var(--pt-mark);
  border-radius: 12px;
  background: var(--pt-mark-fill-strong);
  box-shadow: 0 0 0 1px var(--pt-halo);
}
.pt-grip:focus-visible,
.pt-overview-card:focus-visible,
.pt-btn:focus-visible,
.pt-icon-btn:focus-visible,
.pt-agent-select:focus-visible,
.pt-menu-item:focus-visible,
.pt-sidebar-resize:focus-visible {
  outline: 2px solid var(--pt-accent);
  outline-offset: 1px;
}
${APPEARANCE_CSS}
${TOOLTIP_CSS}
`;
