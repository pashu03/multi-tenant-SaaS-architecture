"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";

/** A dialog that asks for a written reason (audited) before an administrative action. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  minLength = 3,
  destructive = false,
  pending = false,
  error,
  children,
  canSubmit = true,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  minLength?: number;
  destructive?: boolean;
  pending?: boolean;
  error?: string | null;
  children?: ReactNode;
  canSubmit?: boolean;
  onSubmit: (reason: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <ReasonBody
          title={title}
          description={description}
          confirmLabel={confirmLabel}
          minLength={minLength}
          destructive={destructive}
          pending={pending}
          error={error}
          canSubmit={canSubmit}
          onSubmit={onSubmit}
        >
          {children}
        </ReasonBody>
      )}
    </Dialog>
  );
}

function ReasonBody({
  title,
  description,
  confirmLabel,
  minLength,
  destructive,
  pending,
  error,
  children,
  canSubmit,
  onSubmit,
}: {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  minLength: number;
  destructive: boolean;
  pending: boolean;
  error?: string | null;
  children?: ReactNode;
  canSubmit: boolean;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const id = useId();
  const tooShort = reason.trim().length < minLength;
  return (
    <DialogContent>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!tooShort && canSubmit && !pending) onSubmit(reason.trim());
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <Field>
          <FieldLabel htmlFor={id}>Reason</FieldLabel>
          <Textarea id={id} value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)} />
          <FieldDescription>
            Recorded in the audit log{minLength > 3 ? ` · at least ${minLength} characters` : ""}.
          </FieldDescription>
        </Field>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={tooShort || !canSubmit || pending}>
            {pending && <Spinner />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
