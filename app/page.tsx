import { ToastProvider } from "@/components/overlay-toast";
import { ReviewFlagProvider } from "@/components/review-flag";
import Workspace from "@/components/workspace";
export default function Page() {
  return (
    <ToastProvider>
      <ReviewFlagProvider>
        <Workspace />
      </ReviewFlagProvider>
    </ToastProvider>
  );
}
