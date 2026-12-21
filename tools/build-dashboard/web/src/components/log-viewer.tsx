import { Button, buttonVariants } from "@airwave/ui/components/button";
import { Input } from "@airwave/ui/components/input";
import { cn } from "@airwave/ui/lib/utils";
import { useVirtualizer } from "@tanstack/react-virtual";
import { DownloadIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { jobLogDownloadUrl } from "@/lib/api";

interface Line {
  n: number;
  time: string;
  text: string;
  kind: "error" | "warning" | "group" | "command" | "plain";
}

const STAMP = /^(\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}:\d{2})\.\d+Z) ?/;

export function parseLog(raw: string): Line[] {
  return raw.split(/\r?\n/).map((line, i) => {
    const m = STAMP.exec(line);
    const text = m ? line.slice(m[0].length) : line;
    const kind: Line["kind"] = /##\[error\]|::error::|^Error: /.test(text)
      ? "error"
      : /##\[warning\]|::warning::/.test(text)
        ? "warning"
        : /^##\[group\]/.test(text)
          ? "group"
          : /^##\[command\]|^\[command\]/.test(text)
            ? "command"
            : "plain";
    return { n: i + 1, time: m?.[2] ?? "", text: text.replace(/^##\[(group|endgroup|command|error|warning)\]/, ""), kind };
  });
}

const KIND_CLASS: Record<Line["kind"], string> = {
  error: "text-destructive",
  warning: "text-warning",
  group: "font-semibold text-foreground",
  command: "text-info",
  plain: "",
};

/** A virtualised, searchable view of one finished job's log. */
export function LogViewer({ raw, jobId }: { raw: string; jobId: number }) {
  const lines = useMemo(() => parseLog(raw), [raw]);
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? lines.filter((l) => l.text.toLowerCase().includes(q)) : lines;
  }, [lines, query]);
  const firstError = useMemo(() => shown.findIndex((l) => l.kind === "error"), [shown]);

  const parent = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({ count: shown.length, getScrollElement: () => parent.current, estimateSize: () => 19, overscan: 30 });

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the log" aria-label="Search the log" className="h-7 max-w-64" />
        <span role="status" className="text-muted-foreground text-xs">
          {shown.length.toLocaleString()} {query ? "matching " : ""}lines
        </span>
        <div className="ms-auto flex gap-2">
          <Button size="sm" variant="outline" disabled={firstError < 0} onClick={() => virtual.scrollToIndex(firstError, { align: "center" })}>
            Jump to first error
          </Button>
          <a href={jobLogDownloadUrl(jobId)} className={buttonVariants({ size: "sm", variant: "outline" })}>
            <DownloadIcon aria-hidden />
            Raw log
          </a>
        </div>
      </div>
      <div ref={parent} className="h-96 overflow-auto bg-black/30 font-mono text-[12px] leading-[19px]" tabIndex={0} aria-label="Job log">
        <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
          {virtual.getVirtualItems().map((item) => {
            const line = shown[item.index];
            if (!line) return null;
            return (
              <div
                key={item.key}
                className={cn("absolute inset-x-0 flex gap-3 whitespace-pre px-4 hover:bg-white/5", KIND_CLASS[line.kind])}
                style={{ top: item.start, height: item.size }}
              >
                <span className="w-10 shrink-0 select-none text-right text-muted-foreground/60">{line.n}</span>
                <span className="w-16 shrink-0 select-none text-muted-foreground/70">{line.time}</span>
                <span>{line.text}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
