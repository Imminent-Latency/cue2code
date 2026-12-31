import { useId, type ReactNode } from "react";
import { HelpTip } from "./tooltip";

/** A labelled setting on the settings page, with a question mark that explains it. */
export function Field({
  label,
  help,
  children,
}: {
  label: string;
  help: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <div className="field-head">
        <label htmlFor={id}>{label}</label>
        <HelpTip name={label} detail={help} />
      </div>
      {children(id)}
    </div>
  );
}
