"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { errorMessage } from "@/lib/api/errors";
import type { CatalogItem } from "@/lib/api/types";
import { useConnectWithToken } from "@/lib/queries";
import { AppIcon } from "./app-icon";

const STEPS: Record<string, { steps: string[]; placeholder: string }> = {
  telegram: {
    steps: [
      "Open Telegram and start a chat with @BotFather.",
      "Send /newbot, then choose a name and a username for your bot.",
      "BotFather replies with a token like 123456789:AA… — copy it.",
      "Paste it below. To receive messages, send your new bot a message (or add it to a group).",
    ],
    placeholder: "123456789:AA…",
  },
};

/** Connect an app that uses a pasted token instead of a sign-in (e.g. a Telegram bot). */
export function TokenConnectDialog({
  item,
  open,
  onOpenChange,
}: {
  item: CatalogItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">{item && <Body key={item.key} item={item} done={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function Body({ item, done }: { item: CatalogItem; done: () => void }) {
  const { workspaceId } = useWorkspaceContext();
  const connect = useConnectWithToken(workspaceId);
  const [token, setToken] = useState("");
  const guide = STEPS[item.key];
  const error = connect.isError ? errorMessage(connect.error) : null;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        connect.mutate(
          { connectorKey: item.key, token },
          {
            onSuccess: (c) => {
              toast.success(`${c.connector_name} connected as ${c.account_label}`);
              done();
            },
          },
        );
      }}
    >
      <DialogHeader>
        <div className="flex items-center gap-3">
          <AppIcon appKey={item.key} name={item.name} />
          <div>
            <DialogTitle>Connect {item.name}</DialogTitle>
            <DialogDescription>{item.status_note ?? item.description}</DialogDescription>
          </div>
        </div>
      </DialogHeader>
      {guide && (
        <ol className="list-decimal space-y-1.5 rounded-md border bg-muted/40 p-3 pl-7 text-sm">
          {guide.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      <Field data-invalid={Boolean(error)}>
        <FieldLabel htmlFor="connect-token">Bot token</FieldLabel>
        <Input
          id="connect-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={guide?.placeholder}
          aria-invalid={Boolean(error)}
          required
        />
        <FieldDescription>Stored encrypted. It&apos;s never shown again or sent anywhere except {item.name}.</FieldDescription>
        {error && <FieldError>{error}</FieldError>}
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={done}>
          Cancel
        </Button>
        <Button type="submit" disabled={!token.trim() || connect.isPending}>
          {connect.isPending && <Spinner />} Connect
        </Button>
      </DialogFooter>
    </form>
  );
}
