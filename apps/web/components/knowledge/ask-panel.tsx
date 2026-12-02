"use client";

import { ArrowRight, Check, FileSearch, Filter, MessageCircleQuestion, Sparkles } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type KeyboardEvent } from "react";
import type { Components } from "react-markdown";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Markdown } from "@/components/assistant/markdown";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { isApiError } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import type { AskResult, AskSource } from "@/lib/api/types";
import { useAsk, useReadyDocuments } from "@/lib/knowledge-queries";
import { cn } from "@/lib/utils";
import { MATCH_LABELS } from "./knowledge-shared";

/** `[1]`, `[2][3]` → markdown links `#cite-1` that the renderer turns into citation chips. */
export function linkCitations(answer: string, sources: AskSource[]): string {
  const known = new Set(sources.map((s) => s.n));
  return answer.replace(/\[(\d{1,3})\](?!\()/g, (whole, digits: string) =>
    known.has(Number(digits)) ? `[${digits}](#cite-${digits})` : whole,
  );
}

export function AskPanel({ onOpenDocument }: { onOpenDocument: (documentId: string) => void }) {
  const { workspaceId } = useWorkspaceContext();
  const ask = useAsk(workspaceId);
  const docs = useReadyDocuments(workspaceId);
  const [question, setQuestion] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [asked, setAsked] = useState<string | null>(null);

  const submit = () => {
    const q = question.trim();
    if (!q || ask.isPending) return;
    setAsked(q);
    ask.mutate({ question: q, ...(selected.length ? { document_ids: selected } : {}) });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="space-y-4">
      <form
        className="space-y-2 rounded-lg border bg-card p-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor="ask-question" className="sr-only">
          Your question
        </label>
        <Textarea
          id="ask-question"
          rows={3}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Ask a question about your documents, e.g. “What is our refund policy for annual plans?”"
          className="resize-none border-0 p-1 shadow-none focus-visible:ring-0"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DocumentFilter
            documents={docs.data ?? []}
            selected={selected}
            onChange={setSelected}
            loading={docs.isPending}
          />
          <Button type="submit" disabled={!question.trim() || ask.isPending}>
            {ask.isPending ? <Spinner /> : <Sparkles />} Ask
          </Button>
        </div>
      </form>

      {ask.isPending && (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground" role="status">
          <Spinner /> Finding relevant passages and writing an answer…
        </div>
      )}

      {ask.isError && <AskError error={ask.error} />}

      {ask.data && !ask.isPending && asked && (
        <AnswerCard question={asked} result={ask.data} onOpenDocument={onOpenDocument} />
      )}

      {!ask.data && !ask.isPending && !ask.isError && (
        <div className="flex items-start gap-3 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <MessageCircleQuestion className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            Answers come only from passages you&apos;re allowed to see, with numbered sources. Documents with AI
            processing turned off are never sent to the AI.
          </p>
        </div>
      )}
    </div>
  );
}

function AskError({ error }: { error: unknown }) {
  const { workspaceId } = useWorkspaceContext();
  const code = isApiError(error) ? error.code : null;
  return (
    <div role="alert" className="space-y-2 rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm">
      <p>{errorMessage(error)}</p>
      {code === "ai_credit_limit" && (
        <Button asChild size="sm" variant="outline">
          <Link href={`/w/${workspaceId}/billing`}>
            See plans <ArrowRight />
          </Link>
        </Button>
      )}
      {code === "assistant_not_configured" && (
        <p className="text-muted-foreground">You can still search your documents by keyword.</p>
      )}
    </div>
  );
}

function DocumentFilter({
  documents,
  selected,
  onChange,
  loading,
}: {
  documents: { id: string; title: string }[];
  selected: string[];
  onChange: (ids: string[]) => void;
  loading: boolean;
}) {
  const label = selected.length === 0 ? "All documents" : `${selected.length} document${selected.length === 1 ? "" : "s"}`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={`Limit to documents: ${label}`}>
          <Filter /> {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-1">
        {loading ? (
          <p className="p-2 text-sm text-muted-foreground">Loading…</p>
        ) : documents.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">No ready documents yet.</p>
        ) : (
          <ul className="max-h-64 overflow-y-auto" aria-label="Documents to ask about">
            <li>
              <button
                type="button"
                onClick={() => onChange([])}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
              >
                <Check className={cn("size-4", selected.length === 0 ? "opacity-100" : "opacity-0")} aria-hidden />
                All documents
              </button>
            </li>
            {documents.map((doc) => {
              const checked = selected.includes(doc.id);
              return (
                <li key={doc.id}>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={checked}
                    onClick={() => onChange(checked ? selected.filter((id) => id !== doc.id) : [...selected, doc.id])}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                  >
                    <Check className={cn("size-4 shrink-0", checked ? "opacity-100" : "opacity-0")} aria-hidden />
                    <span className="truncate">{doc.title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

function AnswerCard({
  question,
  result,
  onOpenDocument,
}: {
  question: string;
  result: AskResult;
  onOpenDocument: (documentId: string) => void;
}) {
  const byNumber = useMemo(() => new Map(result.sources.map((s) => [s.n, s])), [result.sources]);
  const overrides: Components = useMemo(
    () => ({
      a: ({ href, children }) => {
        const match = /^#cite-(\d+)$/.exec(href ?? "");
        const source = match ? byNumber.get(Number(match[1])) : undefined;
        if (source) return <CitationChip source={source} onOpenDocument={onOpenDocument} />;
        return (
          <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-primary underline underline-offset-2">
            {children}
          </a>
        );
      },
    }),
    [byNumber, onOpenDocument],
  );

  return (
    <article className="space-y-4 rounded-lg border bg-card p-4" aria-label="Answer">
      <p className="text-sm font-medium text-muted-foreground">{question}</p>
      {!result.grounded ? (
        <div className="flex items-start gap-3 rounded-md border border-dashed p-3 text-sm">
          <FileSearch className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="space-y-1">
            <p className="font-medium">No relevant passages found</p>
            <p className="text-muted-foreground">
              None of the documents you can see seem to answer this, so no AI answer was generated. Try different words
              or add the document that has the answer.
            </p>
          </div>
        </div>
      ) : (
        <Markdown text={linkCitations(result.answer, result.sources)} overrides={overrides} />
      )}
      {result.sources.length > 0 && (
        <section aria-label="Sources" className="space-y-2 border-t pt-3">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Sources</h3>
          <ol className="space-y-1.5">
            {result.sources.map((source) => (
              <li key={source.n} className="flex items-start gap-2 text-sm">
                <span className="mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-primary/10 px-1 text-[11px] font-semibold text-primary">
                  {source.n}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenDocument(source.document_id)}
                  className="min-w-0 text-left hover:underline"
                >
                  <span className="font-medium">{source.document_title}</span>
                  {source.location && <span className="text-muted-foreground"> · {source.location}</span>}
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}

function CitationChip({ source, onOpenDocument }: { source: AskSource; onOpenDocument: (documentId: string) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Source ${source.n}: ${source.document_title}${source.location ? `, ${source.location}` : ""}`}
          className="mx-0.5 inline-flex h-5 min-w-5 -translate-y-px items-center justify-center rounded bg-primary/10 px-1 align-middle text-[11px] font-semibold text-primary hover:bg-primary/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {source.n}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-2" align="start">
        <div className="space-y-0.5">
          <p className="text-sm font-medium">{source.document_title}</p>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {source.location && <span>{source.location}</span>}
            <Pill tone="neutral">{MATCH_LABELS[source.match]}</Pill>
          </div>
        </div>
        <blockquote className="max-h-48 overflow-y-auto border-l-2 pl-2 text-sm whitespace-pre-wrap text-muted-foreground">
          {source.snippet}
        </blockquote>
        <Button size="sm" variant="outline" onClick={() => onOpenDocument(source.document_id)}>
          Open document <ArrowRight />
        </Button>
      </PopoverContent>
    </Popover>
  );
}
