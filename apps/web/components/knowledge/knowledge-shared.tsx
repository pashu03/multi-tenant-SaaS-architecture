"use client";

import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FileType2,
  Globe,
  Loader2,
  NotebookText,
  Sparkles,
  Type,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Pill } from "@/components/common/status";
import type { KnowledgeDocument, KnowledgeMatch, KnowledgeStatus } from "@/lib/api/types";
import { cn } from "@/lib/utils";

/** Accepted upload types: extension → label. Mirrors docs/KNOWLEDGE.md. */
export const ACCEPTED_EXTENSIONS: Record<string, string> = {
  pdf: "PDF",
  docx: "Word",
  xlsx: "Excel",
  csv: "CSV",
  md: "Markdown",
  txt: "Text",
};
export const ACCEPT_ATTRIBUTE = Object.keys(ACCEPTED_EXTENSIONS)
  .map((ext) => `.${ext}`)
  .join(",");
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

/** Client-side check before uploading; the server re-checks by content. */
export function checkFile(file: File): string | null {
  if (!ACCEPTED_EXTENSIONS[fileExtension(file.name)]) {
    return "Unsupported type. Use PDF, Word (.docx), Excel (.xlsx), CSV, Markdown or text.";
  }
  if (file.size > MAX_UPLOAD_BYTES) return `Too large (${formatBytes(file.size)}). The limit is 20 MB.`;
  if (file.size === 0) return "This file is empty.";
  return null;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function documentIconElement(doc: Pick<KnowledgeDocument, "source_type" | "filename">): ReactNode {
  const className = "size-4";
  if (doc.source_type === "url") return <Globe className={className} />;
  if (doc.source_type === "text") return <Type className={className} />;
  const ext = fileExtension(doc.filename ?? "");
  if (ext === "xlsx" || ext === "csv") return <FileSpreadsheet className={className} />;
  if (ext === "md") return <NotebookText className={className} />;
  if (ext === "pdf") return <FileType2 className={className} />;
  return <FileText className={className} />;
}

export function documentTypeLabel(doc: Pick<KnowledgeDocument, "source_type" | "filename">): string {
  if (doc.source_type === "url") return "Web page";
  if (doc.source_type === "text") return "Text";
  return ACCEPTED_EXTENSIONS[fileExtension(doc.filename ?? "")] ?? "File";
}

export function DocumentIcon({ doc, className }: { doc: KnowledgeDocument; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/50 text-muted-foreground", className)}
    >
      {documentIconElement(doc)}
    </span>
  );
}

export function DocumentStatusPill({ status, error }: { status: KnowledgeStatus; error?: string | null }) {
  if (status === "processing") {
    return (
      <Pill tone="info" icon={Loader2} spin>
        Processing
      </Pill>
    );
  }
  if (status === "failed") {
    return (
      <Pill tone="danger" icon={AlertTriangle} title={error ?? undefined}>
        Failed
      </Pill>
    );
  }
  return (
    <Pill tone="success" icon={CheckCircle2}>
      Ready
    </Pill>
  );
}

export function SemanticPill({ doc }: { doc: KnowledgeDocument }) {
  if (doc.status !== "ready") return null;
  if (!doc.ai_allowed) {
    return (
      <Pill tone="neutral" title="AI processing is off: keyword search only">
        Keyword only
      </Pill>
    );
  }
  return doc.semantic ? (
    <Pill tone="brand" icon={Sparkles} title="Embeddings exist: search by meaning works for this document">
      Search by meaning
    </Pill>
  ) : (
    <Pill tone="neutral" title="No embeddings yet: keyword search only">
      Keyword only
    </Pill>
  );
}

export const MATCH_LABELS: Record<KnowledgeMatch, string> = {
  keyword: "Keyword match",
  semantic: "Meaning match",
  both: "Keyword + meaning",
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Highlights query terms in untrusted text. Everything is rendered as React text nodes (escaped);
 * no HTML from the server is ever interpreted.
 */
export function Highlight({ text, query, className }: { text: string; query: string; className?: string }) {
  const terms = Array.from(
    new Set(
      query
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.replace(/["'()]/g, ""))
        .filter((t) => t.length >= 2),
    ),
  ).slice(0, 8);
  if (terms.length === 0 || !text) return <span className={className}>{text}</span>;
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  const parts = text.split(pattern);
  const nodes: ReactNode[] = parts.map((part, index) =>
    index % 2 === 1 ? (
      <mark key={index} className="rounded-sm bg-warning/25 px-0.5 text-foreground">
        {part}
      </mark>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    ),
  );
  return <span className={className}>{nodes}</span>;
}
