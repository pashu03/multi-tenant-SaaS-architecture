"use client";

import { ArrowRight, ExternalLink, Info } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { AppIcon } from "@/components/applications/app-icon";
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
import { isApiError } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import type { MarketplaceListing } from "@/lib/api/types";
import { useInstallListing } from "@/lib/marketplace-queries";

export function InstallDialog({
  listing,
  open,
  onOpenChange,
}: {
  listing: MarketplaceListing | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {listing && <InstallBody key={listing.id} listing={listing} done={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

/** The existing server id from a 409 already_installed problem (errors[0].server_id). */
function existingServerId(error: unknown): string | null {
  if (!isApiError(error) || error.code !== "already_installed") return null;
  const first = error.errors[0] as unknown as { server_id?: unknown } | undefined;
  return typeof first?.server_id === "string" ? first.server_id : null;
}

function InstallBody({ listing, done }: { listing: MarketplaceListing; done: () => void }) {
  const router = useRouter();
  const { workspaceId, workspace } = useWorkspaceContext();
  const install = useInstallListing(workspaceId);
  const [name, setName] = useState("");
  const [credential, setCredential] = useState("");
  const needsCredential = listing.auth_type === "bearer" || listing.auth_type === "api_key";
  const error = install.error;
  const credentialError =
    isApiError(error) && (error.code === "credential_required" || error.code === "auth_failed")
      ? errorMessage(error)
      : null;
  const nameError = isApiError(error) && error.code === "name_taken" ? errorMessage(error) : null;
  const existing = existingServerId(error);
  const generalError = error && !credentialError && !nameError ? error : null;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        install.mutate(
          {
            slug: listing.slug,
            ...(name.trim() ? { name: name.trim() } : {}),
            ...(needsCredential ? { credential } : {}),
          },
          {
            onSuccess: (result) => {
              const href = `/w/${workspaceId}/mcp-servers/${result.server.id}`;
              if (result.discovery_error) {
                toast.warning(`${result.server.name} added, but tool discovery failed`, {
                  description: `${result.discovery_error.message} Open the server and use “Discover tools” to try again.`,
                  duration: 12_000,
                });
              } else {
                const count = result.discovery?.tools.length ?? 0;
                toast.success(`${result.server.name} installed`, {
                  description: `Found ${count} tool${count === 1 ? "" : "s"}. They start disabled — enable the ones you want.`,
                });
              }
              done();
              router.push(href);
            },
          },
        );
      }}
    >
      <DialogHeader>
        <div className="flex items-center gap-3">
          <AppIcon appKey={listing.slug} name={listing.name} />
          <div className="min-w-0">
            <DialogTitle>Install {listing.name}</DialogTitle>
            <DialogDescription>by {listing.publisher}</DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm">
        <p className="font-mono text-xs break-all">{listing.url}</p>
        <p className="flex gap-2 text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            This adds an MCP server to <span className="font-medium text-foreground">{workspace.name}</span> and
            discovers its tools. Every tool starts disabled, so you choose which ones can run.
          </span>
        </p>
      </div>

      <Field data-invalid={Boolean(nameError)}>
        <FieldLabel htmlFor="install-name">Display name (optional)</FieldLabel>
        <Input
          id="install-name"
          value={name}
          maxLength={80}
          placeholder={listing.name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={Boolean(nameError)}
        />
        {nameError && <FieldError>{nameError}</FieldError>}
      </Field>

      {needsCredential && (
        <Field data-invalid={Boolean(credentialError)}>
          <FieldLabel htmlFor="install-credential">
            {listing.auth_type === "api_key" && listing.auth_header_name
              ? `API key (sent as ${listing.auth_header_name})`
              : "Access token"}
          </FieldLabel>
          <Input
            id="install-credential"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={credential}
            onChange={(e) => setCredential(e.target.value)}
            aria-invalid={Boolean(credentialError)}
            required
          />
          {listing.auth_help && <FieldDescription className="whitespace-pre-line">{listing.auth_help}</FieldDescription>}
          <FieldDescription>
            Stored encrypted and sent only to this server. It&apos;s never shown again.
            {listing.docs_url && (
              <>
                {" "}
                <a
                  href={listing.docs_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 underline underline-offset-2"
                >
                  How to get one <ExternalLink className="size-3" aria-hidden />
                </a>
              </>
            )}
          </FieldDescription>
          {credentialError && <FieldError>{credentialError}</FieldError>}
        </Field>
      )}

      {generalError && (
        <div role="alert" className="space-y-2 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm">
          <p>{errorMessage(generalError)}</p>
          {existing && (
            <Button asChild size="sm" variant="outline">
              <Link href={`/w/${workspaceId}/mcp-servers/${existing}`} onClick={done}>
                Open the installed server <ArrowRight />
              </Link>
            </Button>
          )}
          {isApiError(generalError) && generalError.code === "plan_limit" && (
            <Button asChild size="sm" variant="outline">
              <Link href={`/w/${workspaceId}/billing`} onClick={done}>
                See plans <ArrowRight />
              </Link>
            </Button>
          )}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={done}>
          Cancel
        </Button>
        <Button type="submit" disabled={install.isPending || (needsCredential && !credential.trim())}>
          {install.isPending && <Spinner />} Install
        </Button>
      </DialogFooter>
    </form>
  );
}
