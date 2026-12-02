"use client";

import { BookOpen, Lock, Plus, Search, Sparkles, Users } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useDeferredValue, useState } from "react";
import { PermissionButton } from "@/components/common/guard";
import { PageHeader } from "@/components/common/page-header";
import { RelativeTime } from "@/components/common/relative-time";
import { EmptyState, ErrorState, TableSkeleton } from "@/components/common/states";
import { Pill } from "@/components/common/status";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { KnowledgeDocument, KnowledgeStatus } from "@/lib/api/types";
import { useKnowledgeDocuments } from "@/lib/knowledge-queries";
import { AddDocumentDialog } from "./add-document-dialog";
import { AskPanel } from "./ask-panel";
import { DocumentSheet } from "./document-sheet";
import { DocumentIcon, DocumentStatusPill, documentTypeLabel, formatBytes, SemanticPill } from "./knowledge-shared";

type StatusFilter = KnowledgeStatus | "all";

export function KnowledgePage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openDocId = params.get("doc");
  const [tab, setTab] = useState<"documents" | "ask">(params.get("tab") === "ask" ? "ask" : "documents");
  const [adding, setAdding] = useState(false);

  const setDoc = useCallback(
    (id: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (id) next.set("doc", id);
      else next.delete("doc");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Base"
        description="Documents, web pages and notes your assistant and searches can draw on. Answers cite their sources, and every result respects who may see each document."
        actions={
          <PermissionButton permission="knowledge.create" onClick={() => setAdding(true)}>
            <Plus /> Add document
          </PermissionButton>
        }
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as "documents" | "ask")} className="space-y-4">
        <TabsList>
          <TabsTrigger value="documents">
            <BookOpen /> Documents
          </TabsTrigger>
          <TabsTrigger value="ask">
            <Sparkles /> Ask your documents
          </TabsTrigger>
        </TabsList>
        <TabsContent value="documents">
          <DocumentList onOpen={setDoc} onAdd={() => setAdding(true)} />
        </TabsContent>
        <TabsContent value="ask">
          <AskPanel onOpenDocument={setDoc} />
        </TabsContent>
      </Tabs>
      <AddDocumentDialog open={adding} onOpenChange={setAdding} />
      <DocumentSheet documentId={openDocId} onClose={() => setDoc(null)} />
    </div>
  );
}

function DocumentList({ onOpen, onAdd }: { onOpen: (id: string) => void; onAdd: () => void }) {
  const { workspaceId, can } = useWorkspaceContext();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const q = useDeferredValue(query.trim());
  const docs = useKnowledgeDocuments(workspaceId, q, status === "all" ? "" : status);
  const filtered = Boolean(q) || status !== "all";

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by title…"
            aria-label="Filter documents"
            className="pl-8"
          />
        </div>
        <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
          <SelectTrigger className="w-full sm:w-40" aria-label="Filter by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="ready">Ready</SelectItem>
            <SelectItem value="processing">Processing</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {docs.isPending ? (
        <TableSkeleton rows={4} columns={4} />
      ) : docs.isError ? (
        <ErrorState error={docs.error} onRetry={() => docs.refetch()} />
      ) : docs.data.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title={filtered ? "No documents match" : "Your knowledge base is empty"}
          description={
            filtered
              ? "Try another title or status."
              : "Upload a PDF, Word or Excel file, import a web page, or paste text. Then search it or ask questions with cited answers."
          }
          action={
            !filtered && can("knowledge.create") ? (
              <PermissionButton permission="knowledge.create" onClick={onAdd}>
                <Plus /> Add your first document
              </PermissionButton>
            ) : undefined
          }
        />
      ) : (
        <ul className="divide-y rounded-lg border" aria-label="Documents">
          {docs.data.map((doc) => (
            <DocumentRow key={doc.id} doc={doc} onOpen={() => onOpen(doc.id)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function DocumentRow({ doc, onOpen }: { doc: KnowledgeDocument; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-start gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none"
        aria-label={`Open ${doc.title}`}
      >
        <DocumentIcon doc={doc} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 truncate font-medium">{doc.title}</span>
            <DocumentStatusPill status={doc.status} error={doc.error} />
            <SemanticPill doc={doc} />
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span>{documentTypeLabel(doc)}</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              {doc.visibility === "workspace" ? (
                <>
                  <Users className="size-3" aria-hidden /> Workspace
                </>
              ) : (
                <>
                  <Lock className="size-3" aria-hidden /> Only {doc.is_mine ? "me" : (doc.owner?.full_name ?? "owner")}
                </>
              )}
            </span>
            {!doc.ai_allowed && (
              <>
                <span aria-hidden>·</span>
                <Pill tone="neutral">AI off</Pill>
              </>
            )}
            <span aria-hidden>·</span>
            <span>{doc.owner?.full_name ?? "Former member"}</span>
            <span aria-hidden>·</span>
            <span>{formatBytes(doc.size_bytes)}</span>
            <span aria-hidden>·</span>
            <RelativeTime value={doc.created_at} />
          </div>
          {doc.status === "failed" && doc.error && <p className="text-xs text-danger">{doc.error}</p>}
        </div>
      </button>
    </li>
  );
}
