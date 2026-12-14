"use client";

import PageLoadError from "./page-load-error";

export default function GlobalError() {
  return (
    <html lang="en" style={{ colorScheme: "dark" }}>
      <body style={{ margin: 0 }}>
        <PageLoadError />
      </body>
    </html>
  );
}
