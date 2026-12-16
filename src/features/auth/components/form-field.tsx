import { useId, type ComponentProps, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type FormFieldProps = ComponentProps<typeof Input> & {
  label: string;
  error?: string;
  /** A requirement stated up front, e.g. a minimum length. Replaced by any error. */
  hint?: string;
  /** Shown beside the label, e.g. a "Forgot password?" link. */
  labelAction?: ReactNode;
  /** Adds a visual asterisk to the label. */
  markRequired?: boolean;
};

/** A labelled input whose error is announced with it by screen readers. */
export function FormField({
  label,
  error,
  hint,
  labelAction,
  markRequired = false,
  id,
  ...inputProps
}: FormFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;
  const message = error ?? hint;

  return (
    <div className="group grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={inputId}>
          {label}
          {markRequired && (
            <span aria-hidden className="-ml-1 text-destructive">
              *
            </span>
          )}
        </Label>
        {labelAction}
      </div>
      <Input
        // Base UI reads defaultValue only on mount. When a server response
        // hands back what the user typed, start a fresh input with it.
        key={String(inputProps.defaultValue ?? "")}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        {...inputProps}
      />
      {message && (
        <p
          id={messageId}
          className={error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
        >
          {message}
        </p>
      )}
    </div>
  );
}
