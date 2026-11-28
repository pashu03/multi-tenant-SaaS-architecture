"use client";

import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authApi } from "@/lib/api/endpoints";
import { useMeta } from "@/lib/queries";
import { Divider } from "./auth-ui";

function ProviderIcon({ id }: { id: string }) {
  // Neutral monogram rather than shipping third-party brand assets.
  return (
    <span
      aria-hidden
      className="flex size-4 items-center justify-center rounded-sm bg-muted text-[9px] font-bold text-muted-foreground"
    >
      {id === "github" ? "GH" : id === "google" ? "G" : <KeyRound className="size-3" />}
    </span>
  );
}

/** Renders social sign-in buttons only for providers the server reports as configured. */
export function OAuthButtons({ redirectTo }: { redirectTo: string }) {
  const { data: meta } = useMeta();
  const providers = meta?.features.oauth_providers ?? [];
  if (providers.length === 0) return null;
  return (
    <>
      <div className="grid gap-2">
        {providers.map((provider) => (
          <Button key={provider.id} variant="outline" asChild>
            <a href={authApi.oauthAuthorizeUrl(provider.id, redirectTo)}>
              <ProviderIcon id={provider.id} />
              Continue with {provider.name}
            </a>
          </Button>
        ))}
      </div>
      <Divider label="or" />
    </>
  );
}

export const OAUTH_ERRORS: Record<string, string> = {
  access_denied: "Sign-in was cancelled at the provider.",
  invalid_state: "The sign-in request expired or was tampered with. Please try again.",
  oauth_failed: "We couldn't complete sign-in with that provider. Please try again.",
  email_not_verified: "Your provider account's email isn't verified, so we can't link it. Verify it with the provider or sign in with a password.",
  email_unavailable: "The provider didn't share an email address with us.",
  provider_not_configured: "That sign-in provider isn't configured on this server.",
  registration_closed: "New registrations are currently closed.",
  account_disabled: "This account has been disabled.",
};
