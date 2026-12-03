"use client";

import { Download, ExternalLink, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { RelativeTime } from "@/components/common/relative-time";
import { ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { knowledgeApi } from "@/lib/api/endpoints";
import { errorMessage } from "@/lib/api/errors";
import type { KnowledgeDocumentDetail, KnowledgeVisibility } from "@/lib/api/types";
import { formatDateTime, formatNumber } from "@/lib/format";
import { useDeleteDocument, useKnowledgeDocument, useUpdateDocument } from "@/lib/knowledge-queries";
import {
  DocumentIcon,
  DocumentStatusPill,
  documentTypeLabel,
  formatBytes,
  SemanticPill,
} from "./knowledge-shared";

export function DocumentSheet({ documentId, onClose }: { documentId: string | null; onClose: () => void }) {
  return (
    <Sheet open={documentId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="center" className="gap-0 overflow-y-auto sm:max-w-3xl">
        {documentId && <DocumentBody key={documentId} documentId={documentId} onClose={onClose} />}
      </SheetContent>
    </Sheet>
  );
}

function DocumentBody({ documentId, onClose }: { documentId: string; onClose: () => void }) {
  const { workspaceId } = useWorkspaceContext();
  const doc = useKnowledgeDocument(workspaceId, documentId);

  if (doc.isPending) {
    return (
      <div className="space-y-4 p-4">
        <SheetHeader className="p-0">
          <SheetTitle>Loading document…</SheetTitle>
          <SheetDescription className="sr-only">Document details are loading.</SheetDescription>
        </SheetHeader>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (doc.isError) {
    return (
      <div className="space-y-4 p-4">
        <SheetHeader className="p-0">
          <SheetTitle>Document</SheetTitle>
          <SheetDescription className="sr-only">The document couldn&apos;t be loaded.</SheetDescription>
        </SheetHeader>
        <ErrorState error={doc.error} onRetry={() => doc.refetch()} />
      </div>
    );
  }
  return <DocumentDetail doc={doc.data} onClose={onClose} />;
}

function DocumentDetail({ doc, onClose }: { doc: KnowledgeDocumentDetail; onClose: () => void }) {
  const { workspaceId, workspace } = useWorkspaceContext();
  const canEdit = doc.is_mine || workspace.role === "owner" || workspace.role === "admin";
  const update = useUpdateDocument(workspaceId);
  const remove = useDeleteDocument(workspaceId);
  const [title, setTitle] = useState(doc.title);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const save = (body: { title?: string; visibility?: KnowledgeVisibility; ai_allowed?: boolean }, message: string) =>
    update.mutate(
      { id: doc.id, body },
      {
        onSuccess: () => toast.success(message),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );

  return (
    <div className="flex flex-col gap-5 p-4">
      <SheetHeader className="p-0">
        <div className="flex items-start gap-3 pr-8">
          <DocumentIcon doc={doc} />
          <div className="min-w-0 space-y-1">
            <SheetTitle className="break-words">{doc.title}</SheetTitle>
            <SheetDescription>
              {documentTypeLabel(doc)} · added by {doc.owner?.full_name ?? "a former member"} ·{" "}
              <RelativeTime value={doc.created_at} />
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>

      <div className="flex flex-wrap items-center gap-1.5">
        <DocumentStatusPill status={doc.status} error={doc.error} />
        <SemanticPill doc={doc} />
      </div>
      {doc.status === "failed" && doc.error && (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm">
          {doc.error}
        </p>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border bg-muted/30 p-3 text-sm">
        {doc.filename && (
          <>
            <dt className="text-muted-foreground">File</dt>
            <dd className="min-w-0 truncate" title={doc.filename}>
              {doc.filename}
            </dd>
          </>
        )}
        {doc.source_url && (
          <>
            <dt className="text-muted-foreground">Source</dt>
            <dd className="min-w-0">
              <a
                href={doc.source_url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex max-w-full items-center gap-1 truncate underline underline-offset-2"
              >
                <span className="truncate">{doc.source_url}</span>
                <ExternalLink className="size-3 shrink-0" aria-hidden />
              </a>
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Size</dt>
        <dd>{formatBytes(doc.size_bytes)}</dd>
        <dt className="text-muted-foreground">Passages</dt>
        <dd>{formatNumber(doc.chunk_count)}</dd>
        <dt className="text-muted-foreground">Characters</dt>
        <dd>{formatNumber(doc.char_count)}</dd>
        <dt className="text-muted-foreground">Updated</dt>
        <dd>{formatDateTime(doc.updated_at)}</dd>
      </dl>

      {canEdit ? (
        <div className="space-y-4">
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (title.trim() && title.trim() !== doc.title) save({ title: title.trim() }, "Title updated");
            }}
          >
            <Field className="flex-1">
              <FieldLabel htmlFor="doc-title">Title</FieldLabel>
              <Input id="doc-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Button type="submit" variant="outline" disabled={!title.trim() || title.trim() === doc.title || update.isPending}>
              Save
            </Button>
          </form>

          <Field>
            <FieldLabel htmlFor="doc-visibility">Who can see it</FieldLabel>
            <Select
              value={doc.visibility}
              onValueChange={(v) =>
                save({ visibility: v as KnowledgeVisibility }, v === "workspace" ? "Shared with the workspace" : "Now private to you")
              }
            >
              <SelectTrigger id="doc-visibility" className="w-full sm:w-72">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="private">Only me</SelectItem>
                <SelectItem value="workspace">Everyone in the workspace</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <div className="flex items-start justify-between gap-3 rounded-md border p-3">
            <div className="space-y-0.5">
              <label htmlFor="doc-ai" className="text-sm font-medium">
                Allow AI processing
              </label>
              <p className="text-xs text-muted-foreground">
                {doc.ai_allowed
                  ? "Turning this off deletes the document's embeddings and keeps it out of AI answers. It stays searchable by keyword."
                  : "Turning this on embeds the passages for search by meaning and lets the AI quote them in answers."}
              </p>
            </div>
            <Switch
              id="doc-ai"
              checked={doc.ai_allowed}
              disabled={update.isPending}
              onCheckedChange={(checked) =>
                save({ ai_allowed: checked }, checked ? "AI processing on: re-embedding" : "AI processing off: embeddings removed")
              }
            />
          </div>
        </div>
      ) : (
        <FieldDescription>Only the person who added this document, or a workspace admin, can change it.</FieldDescription>
      )}

      <div className="flex flex-wrap gap-2">
        {doc.source_type === "file" && (
          <Button
            variant="outline"
            disabled={downloading}
            onClick={async () => {
              setDownloading(true);
              try {
                await knowledgeApi.download(workspaceId, doc.id, doc.filename ?? doc.title);
              } catch (error) {
                toast.error(errorMessage(error));
              } finally {
                setDownloading(false);
              }
            }}
          >
            {downloading ? <Spinner /> : <Download />} Download original
          </Button>
        )}
        {canEdit && (
          <Button variant="outline" className="text-danger hover:text-danger" onClick={() => setConfirmDelete(true)}>
            <Trash2 /> Delete
          </Button>
        )}
      </div>

      <section aria-label="Passages" className="space-y-2">
        <h3 className="text-sm font-semibold">
          Passages{" "}
          <span className="font-normal text-muted-foreground">
            {doc.chunks.length < doc.chunk_count
              ? `(first ${doc.chunks.length} of ${formatNumber(doc.chunk_count)})`
              : `(${doc.chunks.length})`}
          </span>
        </h3>
        {doc.chunks.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {doc.status === "processing" ? "Text is being extracted…" : "No text was extracted from this document."}
          </p>
        ) : (
          <ol className="space-y-2">
            {doc.chunks.map((chunk) => (
              <li key={chunk.id} className="rounded-md border p-3">
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  #{chunk.ordinal + 1}
                  {chunk.location ? ` · ${chunk.location}` : ""}
                </p>
                <p className="line-clamp-6 text-sm whitespace-pre-wrap">{chunk.text}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this document?"
        description="Its file, extracted text, passages and embeddings are deleted permanently. Search and answers stop using it."
        confirmLabel="Delete document"
        destructive
        pending={remove.isPending}
        error={remove.error ? errorMessage(remove.error) : undefined}
        onConfirm={() =>
          remove.mutate(doc.id, {
            onSuccess: () => {
              toast.success("Document deleted");
              setConfirmDelete(false);
              onClose();
            },
          })
        }
      />
    </div>
  );
}
