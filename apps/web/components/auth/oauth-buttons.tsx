"use client";

import { KeyRound } from "lucide-react";
import type { ReactNode } from "react";
import { authApi } from "@/lib/api/endpoints";
import { useMeta } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { Divider } from "./auth-ui";

/** Google's multi-colour "G" mark, per Google's sign-in branding guidelines. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className="size-[18px] shrink-0">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** GitHub's Invertocat mark; inherits the button's text colour. */
function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="size-[18px] shrink-0" fill="currentColor">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56v-1.97c-3.2.7-3.87-1.54-3.87-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.18 1.83 1.18 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.68.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

const PROVIDER_STYLE: Record<string, { icon: ReactNode; className: string }> = {
  // Google: white button, #747775 border, #1F1F1F text (dark theme: #131314 / #8E918F / #E3E3E3).
  google: {
    icon: <GoogleMark />,
    className:
      "border border-[#747775] bg-white text-[#1F1F1F] hover:bg-[#F8F9FA] dark:border-[#8E918F] dark:bg-[#131314] dark:text-[#E3E3E3] dark:hover:bg-[#1F1F21]",
  },
  // GitHub: near-black button with white mark; inverted in dark mode so it stays visible.
  github: {
    icon: <GitHubMark />,
    className:
      "border border-[#24292F] bg-[#24292F] text-white hover:bg-[#32383F] dark:border-[#F0F6FC] dark:bg-[#F0F6FC] dark:text-[#24292F] dark:hover:bg-white",
  },
};

/** Renders social sign-in buttons only for providers the server reports as configured. */
export function OAuthButtons({ redirectTo }: { redirectTo: string }) {
  const { data: meta } = useMeta();
  const providers = meta?.features.oauth_providers ?? [];
  if (providers.length === 0) return null;
  const ordered = [...providers].sort((a, b) => (a.id === "google" ? -1 : b.id === "google" ? 1 : 0));
  return (
    <>
      <div className="grid gap-2.5">
        {ordered.map((provider) => {
          const style = PROVIDER_STYLE[provider.id];
          return (
            <a
              key={provider.id}
              href={authApi.oauthAuthorizeUrl(provider.id, redirectTo)}
              className={cn(
                "relative flex h-10 w-full items-center justify-center gap-3 rounded-md px-4 text-sm font-medium",
                "transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                style?.className ?? "border bg-background hover:bg-muted",
              )}
            >
              {style?.icon ?? <KeyRound aria-hidden className="size-4" />}
              <span>Continue with {provider.name}</span>
            </a>
          );
        })}
      </div>
      <Divider label="or continue with email" />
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
  oauth_denied: "Sign-in was cancelled at the provider.",
  oauth_state_invalid: "The sign-in request expired or was tampered with. Please try again.",
  oauth_email_unverified:
    "Your provider account's email isn't verified, so we can't link it. Verify it with the provider or sign in with a password.",
  // Single sign-on (docs/ADMIN.md)
  sso_required: "Your organization requires single sign-on. Continue with SSO.",
  sso_denied: "Sign-in was cancelled at your identity provider.",
  sso_not_configured: "Single sign-on isn't set up for this email domain.",
  invalid_token: "Your identity provider's response couldn't be verified. Please try again or contact your administrator.",
  sso_domain_mismatch: "Your identity provider signed you in with an address outside your organization's verified domains.",
  sso_subject_mismatch: "This email is already linked to a different identity-provider account. Contact your administrator.",
  seat_limit: "Your organization's workspace has no free seats. Ask an owner to upgrade the plan.",
  token_exchange_failed: "Your identity provider didn't complete sign-in. Please try again.",
  provider_unreachable: "We couldn't reach your identity provider. Please try again shortly.",
  email_missing: "Your identity provider didn't share an email address with us.",
  email_unverified: "Your identity provider marks your email as unverified.",
  url_not_allowed: "Your identity provider's address isn't allowed. Contact your administrator.",
};
