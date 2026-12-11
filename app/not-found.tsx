import { EmptyState } from "@/components/ui";

// Unknown paths (parseAppRoute returned null and notFound() was thrown). Next's
// default 404 follows the OS colour scheme, so it rendered white over the dark app.
export default function NotFound() {
  return (
    <main className="page-content not-found-page">
      <title>Page not found · Cue2Code</title>
      <EmptyState
        title="Page not found"
        description="This address does not match a Cue2Code page."
        action={
          <a className="button primary" href="/">
            Go to Today
          </a>
        }
      />
    </main>
  );
}
