import { notFound } from "next/navigation";
import { ToastProvider } from "@/components/overlay-toast";
import { ReportProblemProvider } from "@/components/report-problem";
import { AiFeedbackProvider } from "@/components/feedback";
import Workspace from "@/components/workspace";
import { parseAppRoute } from "@/lib/routes";

export default async function RoutePage({
  params,
}: {
  params: Promise<{ slug: string[] }>;
}) {
  const { slug } = await params;
  const pathname = "/" + slug.map((s) => encodeURIComponent(s)).join("/");
  if (!parseAppRoute(pathname)) {
    notFound();
  }
  return (
    <ToastProvider>
      <ReportProblemProvider>
        <AiFeedbackProvider>
          <Workspace initialPath={pathname} />
        </AiFeedbackProvider>
      </ReportProblemProvider>
    </ToastProvider>
  );
}
