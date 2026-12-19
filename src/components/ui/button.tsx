"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { Spinner } from "./spinner";

import { buttonBase, buttonVariants, type Variant } from "./button-styles";

const join = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

/**
 * A button that shows a spinner while the work it started is running:
 * - inside a <form action>, while that form is submitting (useFormStatus);
 * - otherwise when it is the button that was just clicked and its screen
 *   disables it (the `disabled={pending}` pattern used across the app);
 * - or whenever `pending` is passed.
 */
export function Button({
  variant = "primary",
  className,
  pending,
  disabled,
  onClick,
  children,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; pending?: boolean }) {
  const form = useFormStatus();
  const [armed, setArmed] = useState(false);
  const isSubmit = (props.type ?? "submit") === "submit";
  const busy = Boolean(pending || (armed && (disabled || (isSubmit && form.pending))));

  // A click stops counting shortly after its work ends, or after a click that
  // started nothing (a cancelled confirm), so this button does not spin when
  // some other button later disables it.
  useEffect(() => {
    if (!armed || busy) return;
    const t = setTimeout(() => setArmed(false), 600);
    return () => clearTimeout(t);
  }, [armed, busy]);

  return (
    <button
      className={join(buttonBase, buttonVariants[variant], className)}
      disabled={disabled || Boolean(pending)}
      aria-busy={busy || undefined}
      onClick={(e) => {
        setArmed(true);
        onClick?.(e);
      }}
      {...props}
    >
      {busy && <Spinner className="size-4" />}
      {children}
    </button>
  );
}
