"use client";

import { Pencil, Plus, RefreshCw, Store, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { RelativeTime } from "@/components/common/relative-time";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import type { MarketplaceListing } from "@/lib/api/types";
import {
  useAdminListings,
  useDeleteListing,
  useUpdateListing,
  useVerifyListing,
} from "@/lib/marketplace-queries";
import { ListingFormDialog } from "./listing-form-dialog";
import { verificationLabel, VerificationBadge } from "./verification-badge";

/** Platform administrators: every listing, published or not, with editing and live verification. */
export function AdminListings() {
  const listings = useAdminListings(true);
  const update = useUpdateListing();
  const verify = useVerifyListing();
  const remove = useDeleteListing();
  const [editing, setEditing] = useState<MarketplaceListing | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<MarketplaceListing | null>(null);

  const runVerify = (listing: MarketplaceListing) =>
    verify.mutate(listing.id, {
      onSuccess: (result) => {
        const v = result.verification;
        const detail =
          v.status === "verified"
            ? `Found ${v.tools.length} tool${v.tools.length === 1 ? "" : "s"}.`
            : (v.error ?? verificationLabel(v.status));
        if (v.status === "verified" || v.status === "auth_required") {
          toast.success(`${result.name}: ${verificationLabel(v.status)}`, { description: detail });
        } else {
          toast.error(`${result.name}: ${verificationLabel(v.status)}`, { description: detail });
        }
      },
      onError: (error) => toast.error(`Couldn't verify ${listing.name}`, { description: errorMessage(error) }),
    });

  return (
    <section className="space-y-4" aria-labelledby="manage-listings-heading">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h2 id="manage-listings-heading" className="text-base font-semibold">
            Manage listings
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Visible only to platform administrators. Unpublished listings never appear in workspaces. Verify a
            listing to connect to it now and record what OmniDesk finds.
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus /> New listing
        </Button>
      </div>

      {listings.isPending ? (
        <TableSkeleton rows={4} columns={5} />
      ) : listings.isError ? (
        <ErrorState error={listings.error} onRetry={() => listings.refetch()} />
      ) : listings.data.length === 0 ? (
        <EmptyState
          icon={Store}
          title="No listings yet"
          description="Add a public MCP server so workspaces can install it."
          action={
            <Button onClick={() => setCreating(true)}>
              <Plus /> New listing
            </Button>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-52">Listing</TableHead>
                <TableHead>Published</TableHead>
                <TableHead className="hidden md:table-cell">Source</TableHead>
                <TableHead>Verification</TableHead>
                <TableHead className="hidden lg:table-cell">Checked</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {listings.data.map((listing) => {
                const verifying = verify.isPending && verify.variables === listing.id;
                return (
                  <TableRow key={listing.id}>
                    <TableCell>
                      <span className="block max-w-80 truncate font-medium">{listing.name}</span>
                      <span className="block max-w-80 truncate font-mono text-xs text-muted-foreground">
                        {listing.url}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={listing.published}
                        disabled={update.isPending && update.variables?.id === listing.id}
                        aria-label={`${listing.published ? "Unpublish" : "Publish"} ${listing.name}`}
                        onCheckedChange={(published) =>
                          update.mutate(
                            { id: listing.id, body: { published } },
                            {
                              onSuccess: () =>
                                toast.success(`${listing.name} ${published ? "published" : "unpublished"}`),
                              onError: (error) => toast.error(errorMessage(error)),
                            },
                          )
                        }
                      />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <Pill tone={listing.source === "curated" ? "brand" : "neutral"}>
                        {listing.source === "curated" ? "Curated" : "Admin"}
                      </Pill>
                    </TableCell>
                    <TableCell>
                      <VerificationBadge listing={listing} />
                    </TableCell>
                    <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                      <RelativeTime value={listing.verification.checked_at} />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => runVerify(listing)}
                          disabled={verifying}
                          aria-label={`Verify ${listing.name} now`}
                        >
                          {verifying ? <Spinner /> : <RefreshCw />} Verify now
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          onClick={() => setEditing(listing)}
                          aria-label={`Edit ${listing.name}`}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          onClick={() => setDeleting(listing)}
                          aria-label={`Delete ${listing.name}`}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <ListingFormDialog
        listing={editing}
        open={creating || editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false);
            setEditing(null);
          }
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "listing"}?`}
        description="It disappears from the marketplace. Servers that workspaces already installed keep working."
        confirmLabel="Delete listing"
        destructive
        pending={remove.isPending}
        error={remove.isError ? errorMessage(remove.error) : undefined}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success(`${deleting.name} deleted`);
              setDeleting(null);
            },
          })
        }
      />
    </section>
  );
}
