import { ToastProvider } from "@/components/overlay-toast";
import { ReportProblemProvider } from "@/components/report-problem";
import { AiFeedbackProvider } from "@/components/feedback";
import Workspace from "@/components/workspace";

export default function Page() {
  return (
    <ToastProvider>
      <ReportProblemProvider>
        <AiFeedbackProvider>
          <Workspace initialPath="/" />
        </AiFeedbackProvider>
      </ReportProblemProvider>
    </ToastProvider>
  );
}
