import { notFound } from "next/navigation";
import { ToastProvider } from "@/components/overlay-toast";
import { ReportProblemProvider } from "@/components/report-problem";
import { AiFeedbackProvider } from "@/components/feedback";
import Workspace from "@/components/workspace";
import { sandboxMode } from "@/lib/practice-storage.mjs";
import { hasCapability, isEvalSuiteEnabled } from "@/lib/platform";
import { parseAppRoute } from "@/lib/routes";

export const dynamic = "force-dynamic";

export default async function RoutePage({
  params,
}: {
  params: Promise<{ slug: string[] }>;
}) {
  const { slug } = await params;
  const pathname = "/" + slug.map((s) => encodeURIComponent(s)).join("/");
  const route = parseAppRoute(pathname);
  const evalSuiteEnabled = isEvalSuiteEnabled();
  if (!route || (route.view === "evals" && !evalSuiteEnabled)) {
    notFound();
  }
  return (
    <ToastProvider>
      <ReportProblemProvider>
        <AiFeedbackProvider>
          <Workspace
            initialPath={pathname}
            initialSandboxMode={sandboxMode()}
            evalSuiteEnabled={evalSuiteEnabled}
            initialLocalSnapshots={hasCapability("localSnapshots")}
          />
        </AiFeedbackProvider>
      </ReportProblemProvider>
    </ToastProvider>
  );
}
