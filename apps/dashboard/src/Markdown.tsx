import { useMemo, useState, type ReactNode } from "react";

interface Section {
  title: string;
  id: string;
  lines: string[];
}

function split(source: string): { intro: string[]; sections: Section[] } {
  const intro: string[] = [];
  const sections: Section[] = [];
  let current: Section | null = null;
  for (const line of source.split("\n")) {
    const m = /^## (.+)$/.exec(line);
    if (m?.[1]) {
      current = { title: m[1], id: m[1].toLowerCase().replace(/[^a-z0-9]+/g, "-"), lines: [] };
      sections.push(current);
    } else if (current) current.lines.push(line);
    else intro.push(line);
  }
  return { intro, sections };
}

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    out.push(tok.startsWith("`") ? <code key={i++}>{tok.slice(1, -1)}</code> : <strong key={i++}>{tok.slice(2, -2)}</strong>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function blocks(lines: string[]): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").startsWith("```")) code.push(lines[i++] ?? "");
      i++;
      out.push(<pre key={key++} tabIndex={0}>{code.join("\n")}</pre>);
    } else if (/^!\[[^\]]*\]\(images\/[A-Za-z0-9_.-]+\)$/.test(line)) {
      const m = /^!\[([^\]]*)\]\((images\/[A-Za-z0-9_.-]+)\)$/.exec(line)!;
      out.push(<p key={key++}><img className="guide-img" src={`/${m[2]}`} alt={m[1]} /></p>);
      i++;
    } else if (/^### /.test(line)) {
      out.push(<h4 key={key++}>{inline(line.slice(4))}</h4>);
      i++;
    } else if (/^(\d+\.|-) /.test(line)) {
      const ordered = /^\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^(\d+\.|-) /.test(lines[i] ?? "")) items.push((lines[i++] ?? "").replace(/^(\d+\.|-) /, ""));
      const li = items.map((t, n) => <li key={n}>{inline(t)}</li>);
      out.push(ordered ? <ol key={key++}>{li}</ol> : <ul key={key++}>{li}</ul>);
    } else if (line.trim() === "") {
      i++;
    } else {
      const para: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim() !== "" && !/^(```|### |!\[|\d+\. |- )/.test(lines[i] ?? "")) para.push(lines[i++] ?? "");
      out.push(<p key={key++}>{inline(para.join(" "))}</p>);
    }
  }
  return out;
}

/** Renders the user guide with a table of contents and search. Text is rendered as React nodes, never as HTML. */
export function Markdown({ source }: { source: string }) {
  const [query, setQuery] = useState("");
  const { intro, sections } = useMemo(() => split(source), [source]);
  const q = query.trim().toLowerCase();
  const shown = q ? sections.filter((s) => (s.title + " " + s.lines.join(" ")).toLowerCase().includes(q)) : sections;
  return (
    <div className="help">
      <h2>Help &amp; User Guide</h2>
      <label className="search">Search the guide<input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. restore, port, upstream" /></label>
      {!q && <>{blocks(intro.filter((l) => !/^# /.test(l)))}</>}
      <nav aria-label="Table of contents" className="toc">
        <strong>Contents</strong>
        <ul>{shown.map((s) => <li key={s.id}><a href={`#${s.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth" }); }}>{s.title}</a></li>)}</ul>
      </nav>
      {shown.length === 0 && <p>No topics match "{query}".</p>}
      {shown.map((s) => (
        <section key={s.id} id={s.id} className="card"><h3>{s.title}</h3>{blocks(s.lines)}</section>
      ))}
    </div>
  );
}
