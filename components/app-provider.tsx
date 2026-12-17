"use client";

import { useEffect, useMemo, useState } from "react";
import {
  resolveEffectiveUiTheme,
  resolveWorkbenchThemeTokens,
} from "@cue2code/code-editor";
import { useEditorPreferences } from "@cue2code/workbench/ext/settings";
import { migrateLegacyDuoStorage } from "@/lib/browser-data";
import { applySiteTheme } from "@/lib/site-theme";
import {
  Button,
  createTheme,
  MantineProvider,
  Menu,
  Modal,
  NavLink,
  Paper,
  Select,
  Switch,
  Textarea,
  TextInput,
} from "@mantine/core";

const theme = createTheme({
  primaryColor: "mint",
  primaryShade: 5,
  autoContrast: true,
  fontFamily:
    '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  fontFamilyMonospace:
    '"SFMono-Regular", Consolas, "Liberation Mono", monospace',
  // The app's two weights are 400 and 500. Mantine's "medium" defaults to 600
  // (switch, table and input labels) and its Title to 700.
  fontWeights: { medium: "500" },
  headings: {
    fontFamily: '"Manrope", "DM Sans", sans-serif',
    fontWeight: "500",
  },
  defaultRadius: "md",
  colors: {
    mint: [
      "#eafaf2",
      "#d2f3e2",
      "#a9e6c9",
      "#7bd6ad",
      "#52c391",
      "#35ad78",
      "#269664",
      "#207c55",
      "#1d6246",
      "#194f3b",
    ],
    dark: [
      "#dcdfe0",
      "#bbbec0",
      "#909497",
      "#6c7073",
      "#4a4e50",
      "#333637",
      "#222526",
      "#1a1d1f",
      "#131516",
      "#0f1112",
    ],
  },
  components: {
    Button: Button.extend({
      defaultProps: { size: "sm", radius: "md" },
      classNames: { label: "c2c-button-label" },
    }),
    TextInput: TextInput.extend({ defaultProps: { size: "sm" } }),
    Textarea: Textarea.extend({ defaultProps: { size: "sm" } }),
    Select: Select.extend({
      defaultProps: { size: "sm", radius: "md", checkIconPosition: "right" },
    }),
    Switch: Switch.extend({
      defaultProps: { size: "sm", withThumbIndicator: true },
    }),
    Paper: Paper.extend({ defaultProps: { radius: "lg", withBorder: true } }),
    NavLink: NavLink.extend({
      defaultProps: { variant: "light" },
      classNames: { root: "c2c-nav-link" },
    }),
    Menu: Menu.extend({
      defaultProps: {
        shadow: "lg",
        radius: "md",
        position: "bottom-end",
        withinPortal: true,
      },
    }),
    Modal: Modal.extend({
      defaultProps: {
        centered: true,
        radius: "lg",
        overlayProps: { backgroundOpacity: 0.65, blur: 4 },
      },
    }),
  },
});

export default function AppProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  useState(() => {
    migrateLegacyDuoStorage();
    return true;
  });
  const [editorPrefs] = useEditorPreferences();
  const effectiveUiTheme = useMemo(
    () => resolveEffectiveUiTheme(editorPrefs),
    [editorPrefs],
  );
  const themeTokens = useMemo(
    () => resolveWorkbenchThemeTokens(effectiveUiTheme),
    [effectiveUiTheme],
  );
  const colorScheme = themeTokens?.colorScheme ?? "dark";

  useEffect(() => {
    applySiteTheme(effectiveUiTheme);
  }, [effectiveUiTheme]);

  return (
    <MantineProvider theme={theme} forceColorScheme={colorScheme}>
      {children}
    </MantineProvider>
  );
}
