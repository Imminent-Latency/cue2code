import { ToastProvider } from "@/components/overlay-toast";
import { ReportProblemProvider } from "@/components/report-problem";
import { AiFeedbackProvider } from "@/components/feedback";
import Workspace from "@/components/workspace";
import { isEvalSuiteEnabled } from "@/lib/platform";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <ToastProvider>
      <ReportProblemProvider>
        <AiFeedbackProvider>
          <Workspace initialPath="/" evalSuiteEnabled={isEvalSuiteEnabled()} />
        </AiFeedbackProvider>
      </ReportProblemProvider>
    </ToastProvider>
  );
}
