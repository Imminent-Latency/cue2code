import type { Metadata } from "next";
import "@mantine/core/styles.css";
import { mantineHtmlProps } from "@mantine/core";
import AppProvider from "@/components/app-provider";
import "./globals.css";
import "./mantine.css";
export const metadata: Metadata = {
  description: "A focused loop for coding practice, evidence, and learning.",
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
      <body>
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
