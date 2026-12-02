"use client";

import { ArrowRight, CheckCircle2, Globe, Lock, Type, Upload, Users, XCircle } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { useWorkspaceContext } from "@/components/app-shell/workspace-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { fieldErrorMap, isApiError } from "@/lib/api/client";
import { knowledgeApi } from "@/lib/api/endpoints";
import { errorMessage } from "@/lib/api/errors";
import type { KnowledgeVisibility } from "@/lib/api/types";
import { useCreateTextDocument, useImportUrl, useInvalidateKnowledgeDocs } from "@/lib/knowledge-queries";
import { cn } from "@/lib/utils";
import { ACCEPT_ATTRIBUTE, ACCEPTED_EXTENSIONS, checkFile, formatBytes } from "./knowledge-shared";

type Tab = "upload" | "url" | "text";

export function AddDocumentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">{open && <AddDocumentBody done={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function AddDocumentBody({ done }: { done: () => void }) {
  const [tab, setTab] = useState<Tab>("upload");
  const [visibility, setVisibility] = useState<KnowledgeVisibility>("private");
  const [aiAllowed, setAiAllowed] = useState(true);
  const shared = { visibility, ai_allowed: aiAllowed };

  const options = (
    <SharedOptions
      visibility={visibility}
      onVisibility={setVisibility}
      aiAllowed={aiAllowed}
      onAiAllowed={setAiAllowed}
    />
  );

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle>Add to the knowledge base</DialogTitle>
        <DialogDescription>
          OmniDesk extracts the text, splits it into passages and indexes them so you can search and ask questions.
        </DialogDescription>
      </DialogHeader>
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="space-y-4">
        <TabsList className="w-full">
          <TabsTrigger value="upload" className="flex-1">
            <Upload /> Upload
          </TabsTrigger>
          <TabsTrigger value="url" className="flex-1">
            <Globe /> Web page
          </TabsTrigger>
          <TabsTrigger value="text" className="flex-1">
            <Type /> Paste text
          </TabsTrigger>
        </TabsList>
        <TabsContent value="upload">
          <UploadTab shared={shared} options={options} done={done} />
        </TabsContent>
        <TabsContent value="url">
          <UrlTab shared={shared} options={options} done={done} />
        </TabsContent>
        <TabsContent value="text">
          <TextTab shared={shared} options={options} done={done} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

interface SharedValues {
  visibility: KnowledgeVisibility;
  ai_allowed: boolean;
}

function SharedOptions({
  visibility,
  onVisibility,
  aiAllowed,
  onAiAllowed,
}: {
  visibility: KnowledgeVisibility;
  onVisibility: (v: KnowledgeVisibility) => void;
  aiAllowed: boolean;
  onAiAllowed: (v: boolean) => void;
}) {
  return (
    <div className="space-y-4 rounded-md border bg-muted/30 p-3">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Who can see it</legend>
        <RadioGroup
          value={visibility}
          onValueChange={(v) => onVisibility(v as KnowledgeVisibility)}
          className="grid gap-2 sm:grid-cols-2"
        >
          <VisibilityOption value="private" icon={<Lock className="size-4" />} title="Only me" hint="Private to you." />
          <VisibilityOption
            value="workspace"
            icon={<Users className="size-4" />}
            title="Everyone in the workspace"
            hint="All members can search it."
          />
        </RadioGroup>
      </fieldset>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <label htmlFor="ai-allowed" className="text-sm font-medium">
            Allow AI processing
          </label>
          <p className="text-xs text-muted-foreground">
            When on, passages are embedded for search by meaning and may be sent to the AI to answer questions. Turn it
            off for content whose terms forbid AI processing: it stays searchable by keyword only.
          </p>
        </div>
        <Switch id="ai-allowed" checked={aiAllowed} onCheckedChange={onAiAllowed} />
      </div>
    </div>
  );
}

function VisibilityOption({ value, icon, title, hint }: { value: string; icon: ReactNode; title: string; hint: string }) {
  const id = `visibility-${value}`;
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-2 rounded-md border bg-background p-2.5 text-sm has-[[data-state=checked]]:border-primary"
    >
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <span className="space-y-0.5">
        <span className="flex items-center gap-1.5 font-medium">
          {icon}
          {title}
        </span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

function GeneralError({ error, done }: { error: unknown; done: () => void }) {
  const { workspaceId } = useWorkspaceContext();
  if (!error) return null;
  return (
    <div role="alert" className="space-y-2 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-sm">
      <p>{errorMessage(error)}</p>
      {isApiError(error) && error.code === "plan_limit" && (
        <Button asChild size="sm" variant="outline">
          <Link href={`/w/${workspaceId}/billing`} onClick={done}>
            See plans <ArrowRight />
          </Link>
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- upload

interface QueuedFile {
  key: string;
  file: File;
  state: "queued" | "uploading" | "done" | "error";
  progress: number;
  error: string | null;
}

function UploadTab({ shared, options, done }: { shared: SharedValues; options: ReactNode; done: () => void }) {
  const { workspaceId } = useWorkspaceContext();
  const invalidate = useInvalidateKnowledgeDocs(workspaceId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<QueuedFile[]>([]);
  const [title, setTitle] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState<unknown>(null);

  const add = (list: FileList | null) => {
    if (!list) return;
    const next: QueuedFile[] = Array.from(list).map((file, i) => {
      const problem = checkFile(file);
      return {
        key: `${file.name}-${file.size}-${file.lastModified}-${Date.now()}-${i}`,
        file,
        state: problem ? "error" : "queued",
        progress: 0,
        error: problem,
      };
    });
    setFiles((prev) => [...prev.filter((f) => f.state !== "done"), ...next]);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    add(event.dataTransfer.files);
  };

  const update = (key: string, patch: Partial<QueuedFile>) =>
    setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, ...patch } : f)));

  const queued = files.filter((f) => f.state === "queued");
  const single = files.length === 1;

  const start = async () => {
    setBusy(true);
    setFatal(null);
    let uploaded = 0;
    for (const item of queued) {
      update(item.key, { state: "uploading", progress: 0, error: null });
      try {
        await knowledgeApi.upload(
          workspaceId,
          item.file,
          { ...shared, ...(single && title.trim() ? { title: title.trim() } : {}) },
          { onProgress: (fraction) => update(item.key, { progress: Math.round(fraction * 100) }) },
        );
        update(item.key, { state: "done", progress: 100 });
        uploaded += 1;
      } catch (error) {
        update(item.key, { state: "error", error: errorMessage(error) });
        if (isApiError(error) && error.code === "plan_limit") {
          setFatal(error);
          break;
        }
      }
    }
    setBusy(false);
    if (uploaded > 0) {
      void invalidate();
      toast.success(`${uploaded} document${uploaded === 1 ? "" : "s"} added`, {
        description: "Processing has started. It's ready to search in a moment.",
      });
      // Close when everything went through; otherwise stay open so the failures are visible.
      if (uploaded === queued.length) done();
    }
  };

  return (
    <div className="space-y-4">
      <div
        role="button"
        tabIndex={0}
        aria-label="Choose files to upload, or drop them here"
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          dragging ? "border-primary bg-primary/5" : "hover:bg-muted/40",
        )}
      >
        <Upload className="size-5 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">Drop files here or click to choose</p>
        <p className="text-xs text-muted-foreground">
          {Object.values(ACCEPTED_EXTENSIONS).join(", ")} · up to 20 MB each
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          data-testid="knowledge-file-input"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {files.length > 0 && (
        <ul className="space-y-2" aria-label="Files to upload">
          {files.map((item) => (
            <li key={item.key} className="rounded-md border px-3 py-2 text-sm">
              <div className="flex items-center gap-2">
                {item.state === "done" ? (
                  <CheckCircle2 className="size-4 shrink-0 text-success" aria-label="Uploaded" />
                ) : item.state === "error" ? (
                  <XCircle className="size-4 shrink-0 text-danger" aria-label="Failed" />
                ) : item.state === "uploading" ? (
                  <Spinner className="size-4 shrink-0" />
                ) : null}
                <span className="min-w-0 flex-1 truncate">{item.file.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(item.file.size)}</span>
                {!busy && item.state !== "uploading" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs"
                    onClick={() => setFiles((prev) => prev.filter((f) => f.key !== item.key))}
                    aria-label={`Remove ${item.file.name}`}
                  >
                    Remove
                  </Button>
                )}
              </div>
              {item.state === "uploading" && (
                <Progress value={item.progress} className="mt-2 h-1.5" aria-label={`Uploading ${item.file.name}`} />
              )}
              {item.error && <p className="mt-1 text-xs text-danger">{item.error}</p>}
            </li>
          ))}
        </ul>
      )}

      {single && (
        <Field>
          <FieldLabel htmlFor="upload-title">Title (optional)</FieldLabel>
          <Input
            id="upload-title"
            value={title}
            maxLength={200}
            placeholder={files[0].file.name}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
      )}

      {options}
      <GeneralError error={fatal} done={done} />

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={done}>
          Cancel
        </Button>
        <Button type="button" onClick={() => void start()} disabled={busy || queued.length === 0}>
          {busy && <Spinner />} Upload {queued.length > 1 ? `${queued.length} files` : ""}
        </Button>
      </DialogFooter>
    </div>
  );
}

// ---------------------------------------------------------------- URL

function UrlTab({ shared, options, done }: { shared: SharedValues; options: ReactNode; done: () => void }) {
  const { workspaceId } = useWorkspaceContext();
  const importUrl = useImportUrl(workspaceId);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const error = importUrl.error;
  const fields = isApiError(error) ? fieldErrorMap(error) : {};
  const urlError =
    isApiError(error) && (error.code === "url_not_allowed" || fields.url) ? (fields.url ?? errorMessage(error)) : null;
  const general = error && !urlError ? error : null;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        importUrl.mutate(
          { url: url.trim(), ...(title.trim() ? { title: title.trim() } : {}), ...shared },
          {
            onSuccess: (doc) => {
              toast.success(`Importing “${doc.title}”`, { description: "The page is being fetched and indexed." });
              done();
            },
          },
        );
      }}
    >
      <Field data-invalid={Boolean(urlError)}>
        <FieldLabel htmlFor="import-url">Page URL</FieldLabel>
        <Input
          id="import-url"
          type="url"
          inputMode="url"
          required
          placeholder="https://example.com/handbook"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={Boolean(urlError)}
        />
        <FieldDescription>
          A public https page. OmniDesk fetches it once through its secure gateway; private and internal addresses are
          blocked.
        </FieldDescription>
        {urlError && <FieldError>{urlError}</FieldError>}
      </Field>
      <Field>
        <FieldLabel htmlFor="import-title">Title (optional)</FieldLabel>
        <Input id="import-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      {options}
      <GeneralError error={general} done={done} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={done}>
          Cancel
        </Button>
        <Button type="submit" disabled={importUrl.isPending || !url.trim()}>
          {importUrl.isPending && <Spinner />} Import page
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------- pasted text

function TextTab({ shared, options, done }: { shared: SharedValues; options: ReactNode; done: () => void }) {
  const { workspaceId } = useWorkspaceContext();
  const create = useCreateTextDocument(workspaceId);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const fields = isApiError(create.error) ? fieldErrorMap(create.error) : {};
  const fieldError = fields.title || fields.text;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate(
          { title: title.trim(), text, ...shared },
          {
            onSuccess: (doc) => {
              toast.success(`“${doc.title}” added`, { description: "It's being indexed now." });
              done();
            },
          },
        );
      }}
    >
      <Field data-invalid={Boolean(fields.title)}>
        <FieldLabel htmlFor="text-title">Title</FieldLabel>
        <Input id="text-title" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        {fields.title && <FieldError>{fields.title}</FieldError>}
      </Field>
      <Field data-invalid={Boolean(fields.text)}>
        <FieldLabel htmlFor="text-body">Text</FieldLabel>
        <Textarea
          id="text-body"
          required
          rows={8}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste notes, a policy, meeting minutes…"
          className="max-h-72"
        />
        {fields.text && <FieldError>{fields.text}</FieldError>}
      </Field>
      {options}
      <GeneralError error={create.error && !fieldError ? create.error : null} done={done} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={done}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending || !title.trim() || !text.trim()}>
          {create.isPending && <Spinner />} Add text
        </Button>
      </DialogFooter>
    </form>
  );
}
