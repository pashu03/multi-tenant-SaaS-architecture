"use client";

import { AlertTriangle, CheckCircle2, Globe, KeyRound, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { CopyButton } from "@/components/common/copy-button";
import { ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/api/errors";
import type { SsoDomain, SsoSettings as SsoSettingsData } from "@/lib/api/types";
import {
  useAddDomain,
  useRemoveDomain,
  useRemoveSso,
  useSaveSso,
  useSso,
  useVerifyDomain,
} from "@/lib/commercial-queries";
import { formatDateTime, relativeTime } from "@/lib/format";
import { SettingsCard } from "./settings-card";

export function SsoSettings() {
  const { workspaceId, workspace, can } = useWorkspaceContext();
  const allowed = can("workspace.update");
  const team = workspace.type === "team";
  const sso = useSso(workspaceId, allowed && team);

  if (!team) {
    return (
      <SettingsCard
        title="Single sign-on"
        description="Single sign-on is available for team workspaces on the Enterprise plan."
      />
    );
  }
  if (!allowed) {
    return <SettingsCard title="Single sign-on" description="Only workspace owners and admins can view single sign-on." />;
  }
  if (sso.isPending) return <TableSkeleton rows={3} columns={2} />;
  if (sso.isError) return <ErrorState error={sso.error} onRetry={() => sso.refetch()} />;
  return <SsoContent data={sso.data} />;
}

function SsoContent({ data }: { data: SsoSettingsData }) {
  const { workspace } = useWorkspaceContext();
  const isOwner = workspace.role === "owner";
  const editable = isOwner && data.available;
  return (
    <div className="space-y-6">
      {!data.available && (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-info/30 bg-info/5 p-4 text-sm">
          <KeyRound className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
          <p>
            {data.unavailable_reason ?? "Single sign-on isn't available for this workspace."} Enterprise plans are arranged
            with the OmniDesk team.
          </p>
        </div>
      )}
      {data.available && !isOwner && (
        <p className="text-sm text-muted-foreground">Only workspace owners can change single sign-on.</p>
      )}
      <DomainsCard data={data} editable={editable} />
      {/* Remount after each save so the form starts from the stored values. */}
      <ConnectionCard key={data.connection?.updated_at ?? "new"} data={data} editable={editable} />
    </div>
  );
}

// ---------------------------------------------------------------- domains

function DomainsCard({ data, editable }: { data: SsoSettingsData; editable: boolean }) {
  const { workspaceId } = useWorkspaceContext();
  const add = useAddDomain(workspaceId);
  const [domain, setDomain] = useState("");
  const inputId = useId();
  return (
    <SettingsCard
      title="Verified domains"
      description="Prove you control an email domain with a DNS TXT record. SSO only signs in people whose address is on a verified domain, and a domain can be verified by one workspace only."
    >
      <div className="space-y-4">
        {data.domains.length > 0 && (
          <ul className="divide-y rounded-md border" aria-label="Domains">
            {data.domains.map((d) => (
              <DomainRow key={d.id} domain={d} editable={editable} />
            ))}
          </ul>
        )}
        {editable && (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              if (!domain.trim()) return;
              add.mutate(domain.trim(), {
                onSuccess: () => {
                  setDomain("");
                  toast.success("Domain added. Create the TXT record, then press Verify.");
                },
                onError: (error) => toast.error(errorMessage(error)),
              });
            }}
          >
            <Field className="flex-1">
              <FieldLabel htmlFor={inputId}>Add a domain</FieldLabel>
              <Input
                id={inputId}
                placeholder="acme.com"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Button type="submit" variant="outline" disabled={add.isPending || !domain.trim()}>
              {add.isPending && <Spinner />} Add domain
            </Button>
          </form>
        )}
        {data.domains.length === 0 && !editable && <p className="text-sm text-muted-foreground">No domains yet.</p>}
      </div>
    </SettingsCard>
  );
}

function DomainRow({ domain, editable }: { domain: SsoDomain; editable: boolean }) {
  const { workspaceId } = useWorkspaceContext();
  const verify = useVerifyDomain(workspaceId);
  const remove = useRemoveDomain(workspaceId);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  return (
    <li className="space-y-2 p-3" aria-label={domain.domain}>
      <div className="flex flex-wrap items-center gap-2">
        <Globe className="size-4 text-muted-foreground" aria-hidden />
        <span className="font-medium break-all">{domain.domain}</span>
        {domain.verified ? (
          <Pill tone="success" icon={CheckCircle2}>
            Verified
          </Pill>
        ) : (
          <Pill tone="warning">Not verified</Pill>
        )}
        {editable && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto"
            aria-label={`Remove ${domain.domain}`}
            onClick={() => setConfirmRemove(true)}
          >
            <Trash2 />
          </Button>
        )}
      </div>
      {!domain.verified && (
        <div className="space-y-2 rounded-md bg-muted/50 p-3 text-xs">
          <p className="text-muted-foreground">Create this TXT record at your DNS provider:</p>
          <DnsValue label="Name" value={domain.txt_name} />
          <DnsValue label="Value" value={domain.txt_value} />
          {domain.last_checked_at && (
            <p className="text-muted-foreground">Last checked {relativeTime(domain.last_checked_at)}.</p>
          )}
          {verifyError && (
            <p role="alert" className="text-danger">
              {verifyError}
            </p>
          )}
          {editable && (
            <Button
              size="sm"
              disabled={verify.isPending}
              onClick={() => {
                setVerifyError(null);
                verify.mutate(domain.id, {
                  onSuccess: (d) =>
                    d.verified ? toast.success(`${d.domain} is verified.`) : setVerifyError("Not verified yet."),
                  onError: (error) => setVerifyError(errorMessage(error)),
                });
              }}
            >
              {verify.isPending && <Spinner />} Verify
            </Button>
          )}
        </div>
      )}
      {domain.verified && domain.verified_at && (
        <p className="text-xs text-muted-foreground">Verified {formatDateTime(domain.verified_at)}</p>
      )}
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove ${domain.domain}?`}
        description="People on this domain can no longer sign in with SSO (and enforcement stops applying to them)."
        confirmLabel="Remove domain"
        destructive
        pending={remove.isPending}
        error={remove.isError ? errorMessage(remove.error) : undefined}
        onConfirm={() => remove.mutate(domain.id, { onSuccess: () => setConfirmRemove(false) })}
      />
    </li>
  );
}

function DnsValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-muted-foreground">{label}</span>
      <code className="min-w-0 flex-1 rounded bg-background px-1.5 py-1 font-mono break-all">{value}</code>
      <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} />
    </div>
  );
}

// ---------------------------------------------------------------- OIDC connection

function ConnectionCard({ data, editable }: { data: SsoSettingsData; editable: boolean }) {
  const { workspaceId } = useWorkspaceContext();
  const save = useSaveSso(workspaceId);
  const remove = useRemoveSso(workspaceId);
  const conn = data.connection;
  const ids = { issuer: useId(), client: useId(), secret: useId(), role: useId() };
  const [issuer, setIssuer] = useState(conn?.issuer ?? "");
  const [clientId, setClientId] = useState(conn?.client_id ?? "");
  const [secret, setSecret] = useState("");
  const [role, setRole] = useState<"member" | "viewer">(conn?.default_role ?? "member");
  const [enabled, setEnabled] = useState(conn?.enabled ?? true);
  const [enforce, setEnforce] = useState(conn?.enforce ?? false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const hasVerified = data.domains.some((d) => d.verified);

  return (
    <>
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        save.mutate(
          {
            issuer: issuer.trim(),
            client_id: clientId.trim(),
            ...(secret ? { client_secret: secret } : {}),
            default_role: role,
            enabled,
            enforce,
          },
          {
            onSuccess: () => {
              setSecret("");
              toast.success("Single sign-on saved.");
            },
            onError: (e) => setError(errorMessage(e)),
          },
        );
      }}
    >
      <SettingsCard
        title="OpenID Connect provider"
        description="Works with Okta, Microsoft Entra ID, Google Workspace, Auth0, Keycloak and other OIDC providers. Create a web app there with the redirect URI below and the scopes openid, email and profile."
        footer={
          editable && (
            <>
              {conn && (
                <Button type="button" variant="ghost" className="mr-auto text-danger" onClick={() => setConfirmDelete(true)}>
                  Remove SSO
                </Button>
              )}
              <Button type="submit" disabled={save.isPending || !issuer.trim() || !clientId.trim()}>
                {save.isPending && <Spinner />} {conn ? "Save changes" : "Connect provider"}
              </Button>
            </>
          )
        }
      >
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel>Redirect URI</FieldLabel>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 rounded bg-muted px-2 py-1.5 font-mono text-xs break-all">
                {data.callback_url}
              </code>
              <CopyButton value={data.callback_url} label="Copy redirect URI" />
            </div>
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.issuer}>Issuer URL</FieldLabel>
            <Input
              id={ids.issuer}
              placeholder="https://login.example.com"
              value={issuer}
              disabled={!editable}
              onChange={(e) => setIssuer(e.target.value)}
              autoComplete="off"
            />
            <FieldDescription>OmniDesk reads the provider&apos;s /.well-known/openid-configuration from here.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.client}>Client ID</FieldLabel>
            <Input id={ids.client} value={clientId} disabled={!editable} onChange={(e) => setClientId(e.target.value)} autoComplete="off" />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.secret}>Client secret</FieldLabel>
            <Input
              id={ids.secret}
              type="password"
              value={secret}
              disabled={!editable}
              placeholder={conn?.has_client_secret ? "••••• saved — leave empty to keep" : ""}
              onChange={(e) => setSecret(e.target.value)}
              autoComplete="new-password"
            />
            <FieldDescription>Stored encrypted and never shown again.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.role}>Role for people who join through SSO</FieldLabel>
            <Select value={role} onValueChange={(v) => setRole(v as "member" | "viewer")} disabled={!editable}>
              <SelectTrigger id={ids.role} className="w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">Member</SelectItem>
                <SelectItem value="viewer">Viewer</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <SwitchRow
            label="Enable single sign-on"
            description="People on verified domains can sign in with “Sign in with SSO”."
            checked={enabled}
            disabled={!editable}
            onChange={(v) => {
              setEnabled(v);
              if (!v) setEnforce(false);
            }}
          />
          <SwitchRow
            label="Require SSO for verified domains"
            description={hasVerified ? undefined : "Verify a domain first."}
            checked={enforce}
            disabled={!editable || !enabled || !hasVerified}
            onChange={setEnforce}
          />
          {enforce && (
            <div role="alert" className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <p>
                Everyone with an address on a verified domain must then sign in through your identity provider — password,
                Google and GitHub sign-in stop working for them. Workspace owners are exempt so you can still get in if
                the provider is down.
              </p>
            </div>
          )}
          {conn && (
            <p className="text-xs text-muted-foreground">
              {conn.last_login_at ? `Last SSO sign-in ${relativeTime(conn.last_login_at)}.` : "No SSO sign-ins yet."}
              {conn.last_error && <span className="block text-danger">Last error: {conn.last_error}</span>}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </FieldGroup>
      </SettingsCard>
    </form>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Remove single sign-on?"
        description="People keep their accounts and can sign in with a password or Google/GitHub again. The client secret is deleted."
        confirmLabel="Remove SSO"
        destructive
        pending={remove.isPending}
        error={remove.isError ? errorMessage(remove.error) : undefined}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              setConfirmDelete(false);
              setIssuer("");
              setClientId("");
              setEnforce(false);
              toast.success("Single sign-on removed.");
            },
          })
        }
      />
    </>
  );
}

function SwitchRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}
