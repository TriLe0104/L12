"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import { api } from "@/lib/api";
import { cueMona, docCue } from "@/lib/monaCue";

import "./knowledge.css";

type DocIndex = { id: string; title: string; summary: string; filename: string };
type Doc = DocIndex & { text: string };

function blocks(text: string) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: { kind: string; text: string }[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith("```")) {
        buf.push(lines[i]);
        i += 1;
      }
      out.push({ kind: "code", text: buf.join("\n") });
      i += 1;
      continue;
    }
    if (line.startsWith("|")) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].startsWith("|")) {
        if (!/^\|\s*-+/.test(lines[i])) buf.push(lines[i]);
        i += 1;
      }
      out.push({ kind: "table", text: buf.join("\n") });
      continue;
    }
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const buf = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !lines[i].startsWith("#") && !lines[i].startsWith("|") && !lines[i].startsWith("```") && !lines[i].startsWith("- ")) {
      buf.push(lines[i]);
      i += 1;
    }
    out.push({ kind: "p", text: buf.join(" ") });
  }
  return out;
}

function plain(text: string) {
  return text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

function Inline({ text }: { text: string }) {
  const parts = plain(text).split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
        if (part.startsWith("*") && part.endsWith("*")) return <em key={i}>{part.slice(1, -1)}</em>;
        if (part.startsWith("`") && part.endsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

function Rich({ text, hit }: { text: string; hit: string }) {
  const needle = hit.trim().toLowerCase();
  return (
    <div className="knowledge-body">
      {blocks(text).map((block, i) => {
        const marked = Boolean(needle) && plain(block.text.replace(/^#{1,3}\s+/, "")).trim().toLowerCase() === needle;
        if (block.kind === "code") return <pre key={i}>{block.text}</pre>;
        if (block.kind === "table") {
          const rows = block.text.split("\n").map((row) => row.split("|").slice(1, -1).map((cell) => cell.trim()));
          return (
            <table key={i}>
              <tbody>
                {rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) =>
                      r === 0 ? (
                        <th key={c}>
                          <Inline text={cell} />
                        </th>
                      ) : (
                        <td key={c}>
                          <Inline text={cell} />
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          );
        }
        if (block.text.startsWith("# ")) return <h1 key={i} data-hit={marked ? "true" : undefined}>{plain(block.text.slice(2))}</h1>;
        if (block.text.startsWith("## ")) return <h2 key={i} data-hit={marked ? "true" : undefined}>{plain(block.text.slice(3))}</h2>;
        if (block.text.startsWith("### ")) return <h3 key={i} data-hit={marked ? "true" : undefined}>{plain(block.text.slice(4))}</h3>;
        if (block.text.startsWith("- ")) {
          return (
            <ul key={i}>
              {block.text
                .split(/\n|(?= - )/)
                .map((item) => item.replace(/^- /, "").trim())
                .filter(Boolean)
                .map((item, n) => (
                  <li key={n}>
                    <Inline text={item} />
                  </li>
                ))}
            </ul>
          );
        }
        return (
          <p key={i}>
            <Inline text={block.text} />
          </p>
        );
      })}
    </div>
  );
}

export default function KnowledgePage() {
  return (
    <Suspense fallback={<section className="knowledge-page" />}>
      <KnowledgeInner />
    </Suspense>
  );
}

function KnowledgeInner() {
  const params = useSearchParams();
  const chunk = params.get("chunk") || "";
  const docId = params.get("doc") || "";
  const [docs, setDocs] = useState<DocIndex[]>([]);
  const [note, setNote] = useState("");
  const [gitlab, setGitlab] = useState("");
  const [current, setCurrent] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    let stop = false;
    api
      .knowledge()
      .then((row) => {
        if (stop) return;
        setDocs(row.docs);
        setNote(row.note || "");
        setGitlab(row.gitlab || "");
        const first = row.docs.find((doc) => doc.id !== "00-index") || row.docs[0];
        if (first) {
          return api.knowledgeDoc(first.id).then((full) => {
            if (stop) return;
            setCurrent({ ...first, ...full, summary: full.summary || first.summary });
          });
        }
      })
      .catch((err: Error) => {
        if (!stop) setError(err.message);
      });
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    if (!docId) return;
    const known = docs.find((doc) => doc.id === docId);
    if (!known && !docs.length) return;
    let stop = false;
    api
      .knowledgeDoc(docId)
      .then((full) => {
        if (stop) return;
        const row = {
          ...full,
          id: docId,
          title: full.title || known?.title || docId,
          summary: full.summary || known?.summary || "",
          filename: known?.filename || "",
        };
        setCurrent(row);
      })
      .catch((err: Error) => {
        if (!stop) setError(err.message);
      });
    return () => {
      stop = true;
    };
  }, [docId, docs]);

  useEffect(() => {
    if (!chunk) return;
    const el = document.querySelector('.knowledge-body [data-hit="true"]');
    el?.scrollIntoView({ block: "center" });
  }, [chunk, current?.id, current?.text]);

  const needle = q.trim().toLowerCase();
  const shown = needle
    ? docs.filter((doc) => `${doc.title} ${doc.summary} ${doc.filename}`.toLowerCase().includes(needle))
    : docs;

  function openDoc(doc: DocIndex) {
    api
      .knowledgeDoc(doc.id)
      .then((full) => {
        const row = { ...doc, ...full, summary: full.summary || doc.summary };
        setCurrent(row);
        cueMona(docCue(row));
      })
      .catch((err: Error) => setError(err.message));
  }

  return (
    <section className="knowledge-page" data-mona="knowledge">
      <header className="knowledge-head">
        <div>
          <div className="knowledge-kicker">Info</div>
          <h1>Knowledge</h1>
        </div>
        <p>{note}</p>
        {gitlab ? (
          <a href={gitlab} target="_blank" rel="noreferrer">
            GitLab tree
          </a>
        ) : null}
      </header>
      {error ? <p className="knowledge-error">{error}</p> : null}
      <div className="knowledge-grid">
        <nav aria-label="Documents">
          <input
            className="knowledge-search"
            value={q}
            placeholder="Search documents"
            aria-label="Search documents"
            onChange={(e) => setQ(e.target.value)}
          />
          {shown.length === 0 ? <p className="knowledge-empty">No matching documents.</p> : null}
          {shown.map((doc) => (
            <button
              key={doc.id}
              type="button"
              data-active={current?.id === doc.id}
              onClick={() => openDoc(doc)}
            >
              <b>{doc.title}</b>
              <span>{doc.summary}</span>
            </button>
          ))}
        </nav>
        <article>{current ? <Rich text={current.text} hit={chunk} /> : <p>Loading documents…</p>}</article>
      </div>
    </section>
  );
}
