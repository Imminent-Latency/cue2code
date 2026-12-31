import type { Metadata } from "next";
import "@mantine/core/styles.css";
import "katex/dist/katex.min.css";
import { mantineHtmlProps } from "@mantine/core";
import AppProvider from "@/components/app-provider";
import { SITE_THEME_BOOTSTRAP_SCRIPT } from "@/lib/site-theme";
import { TODAY_MODE_BOOTSTRAP_SCRIPT } from "@/lib/today-chat-types";
import "./globals.css";
import "./mantine.css";
export const metadata: Metadata = {
  description: "A focused loop for coding practice, evidence, and learning.",
  icons: {
    icon: { url: "/brand/icon-32.png", sizes: "32x32", type: "image/png" },
    apple: { url: "/brand/icon-180.png", sizes: "180x180", type: "image/png" },
  },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The app is dark only, so the scheme attribute is written here. Mantine's
  // ColorSchemeScript sets the same attribute from an inline script, and React
  // warns about that script when the layout renders in the browser, as it does
  // for the not-found page.
  return (
    <html lang="en" {...mantineHtmlProps} data-mantine-color-scheme="dark" style={{ colorScheme: "dark" }}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: SITE_THEME_BOOTSTRAP_SCRIPT + TODAY_MODE_BOOTSTRAP_SCRIPT,
          }}
        />
      </head>
      <body>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
