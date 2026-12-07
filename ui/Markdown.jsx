import { ui, uiFormat } from "./i18n.js";
import { TERM_SOURCE } from "./term-marker.js";
import { citeKey, MARK } from "../lib/footnote-syntax.js";
import { closesFence, fenceMask, fenceOpening } from "../lib/contexts/notes/markdown-fences.js";
import { Button } from "./components/Button.jsx";
import Tooltip from "./components/Tooltip.jsx";
import { createEdgeTracker } from "./components/scroll-edges.js";
import React from "react";
import { prepareStudyMath, STUDY_IMAGE_PATTERN } from "./study-media.js";
import { useCopyFeedback } from "./use-copy-feedback.js";
import StudyMath from "./StudyMath.jsx";
import StudyImage from "./StudyImage.jsx";
import StudyDiagram from "./StudyDiagram.jsx";

const NO_TABLE_EDGES = { left: false, right: false };
const tableEdgesX = (element) => ({
  left: element.scrollLeft > 2,
  right: element.scrollLeft + element.clientWidth < element.scrollWidth - 2,
});
const useIsoLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

/** Wraps a horizontally scrollable table with edge state attributes (`data-edge-left`, `data-edge-right`) for scroll-shadow cues. */
export function ScrollEdgeWrap({ className = "", scrollClassName = "", children }) {
  const nodeRef = React.useRef(null);
  const [edges, setEdges] = React.useState(NO_TABLE_EDGES);
  const trackerRef = React.useRef(null);
  trackerRef.current ??= createEdgeTracker(tableEdgesX, setEdges, NO_TABLE_EDGES);
  const measure = React.useCallback(() => {
    if (nodeRef.current) trackerRef.current(nodeRef.current);
  }, []);
  const observerRef = React.useRef(null);
  const ref = React.useCallback((element) => {
    nodeRef.current = element;
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!element || typeof ResizeObserver === "undefined") return;
    observerRef.current = new ResizeObserver(measure);
    observerRef.current.observe(element);
    if (element.firstElementChild) observerRef.current.observe(element.firstElementChild);
  }, [measure]);
  useIsoLayoutEffect(() => { measure(); }, [measure, children]);
  return (
    <div
      className={className}
      data-edge-left={edges.left ? "true" : undefined}
      data-edge-right={edges.right ? "true" : undefined}
    >
      <div ref={ref} className={scrollClassName} onScroll={measure}>
        {children}
      </div>
    </div>
  );
}

function CodeBlock({ lang, content }) {
  const { copied, copy } = useCopyFeedback(() => content);
  const copyLabel = copied ? ui("已复制") : ui("复制代码");
  return (
    <div className="md-code-block">
      {(lang || content) && (
        <div className="md-code-head">
          {lang && <span className="md-code-lang">{lang}</span>}
          {content && (
            <Button
              size="sm"
              variant="quiet"
              className="md-code-copy"
              data-copied={copied ? "true" : undefined}
              icon={copied ? "check" : undefined}
              aria-label={copyLabel}
              onClick={(event) => {
                event.stopPropagation();
                copy();
              }}
            >
              {copied ? ui("已复制") : ui("复制")}
            </Button>
          )}
        </div>
      )}
      <pre className="md-code">
        <code>{content}</code>
      </pre>
    </div>
  );
}

/**
 * Safe Markdown for study text: builds React elements (source HTML is never
 * parsed or injected). Formula markup comes only from local untrusted KaTeX.
 * Single newlines are line breaks, matching chat-style model output.
 */
const COLOR_OPEN = "c",
  COLOR_MID = "",
  COLOR_CLOSE = "/c";
const EM_CORE = String.raw`\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)`;
const URL_CORE = String.raw`https?:\/\/[^\s<>()（）]+[^\s<>()（）.,;:!?，。；：！？]`;
const INLINE = [
  ["code", /`([^`\n]+)`/],
  ["term", new RegExp(TERM_SOURCE)],
  ["cite", MARK],
  ["math", /\uE000(\d+)\uE001/],
  ["image", STUDY_IMAGE_PATTERN],
  ["color", /c(#[0-9a-fA-F]{3,8})([\s\S]*?)\/c/],
  ["strong", /\*\*(?=\S)([\s\S]*?\S)\*\*/],
  ["strong", /__(?=\S)([\s\S]*?\S)__/],
  ["del", /~~(?=\S)([\s\S]*?\S)~~/],
  ["em", new RegExp(`(?<![*\\w])${EM_CORE}`)],
  ["link", /\[([^\]\n]+)\]\(([^)\s]+)\)/],
  ["url", new RegExp(`\\b${URL_CORE}`)],
];
const INLINE_GLOBAL = INLINE.map(([type, re]) => [type, new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`)]);
const EM_AT_POS_Y = new RegExp(EM_CORE, "y");
const URL_AT_POS_Y = new RegExp(URL_CORE, "y");
const safeHref = (href) => (/^(https?:|mailto:)/i.test(href) ? href : null);
const ENTITIES = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };
const STRIP = /<\/?(?:span|font|u|mark|small|big|center|sup|sub|a|abbr|ins|div|p)(?:\s[^<>]*)?>/gi;
const COLORED_SPAN =
  /<span\s[^<>]*?style\s*=\s*["'][^"']*?color\s*:\s*(#[0-9a-fA-F]{3,8})\b[^"']*["'][^<>]*>([^<]*?)<\/span>/gi;
const DETAILS_OPEN = /^\s*<details\b[^<>]*>\s*$/i,
  DETAILS_CLOSE = /^\s*<\/details>\s*$/i,
  SUMMARY = /^\s*<summary[^<>]*>(.*?)<\/summary>\s*$/i;

/**
 * Notes often carry light HTML (colored spans, <b>, <br>, <details>). Map an
 * allowlist onto Markdown; every other tag stays visible as plain text. Only a
 * validated hex color survives, applied later as a React style value.
 */
function tidyHtml(line) {
  return line
    .split(/(`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/[-]/g, "")
            .replace(/<br\s*\/?>/gi, "")
            .replace(COLORED_SPAN, (_, color, body) => COLOR_OPEN + color + COLOR_MID + body + COLOR_CLOSE)
            .replace(/<(b|strong)(?:\s[^<>]*)?>([^<]*?)<\/\1>/gi, "**$2**")
            .replace(/<(i|em)(?:\s[^<>]*)?>([^<]*?)<\/\1>/gi, "*$2*")
            .replace(/<code>([^<`]*)<\/code>/gi, "`$1`")
            .replace(STRIP, "")
            .replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/g, (_, name) => ENTITIES[name]),
    )
    .join("");
}

const CITE_CLOSING_Y = /[。，、；：！？．,.;:!?)）」』】”’]+/y;
const GRAPHEMES = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
/** The last character (grapheme) of `text`. */
function lastGrapheme(text) {
  if (!text) return "";
  if (GRAPHEMES) {
    const segments = GRAPHEMES.segment(text);
    if (typeof segments.containing === "function") return segments.containing(text.length - 1)?.segment ?? "";
    let last = "";
    for (const part of segments) last = part.segment;
    return last;
  }
  return Array.from(text).pop() ?? "";
}
function inline(text, options, key = "i") {
  const out = [];
  const src = text.replace(//g, " ");
  let pos = 0,
    n = 0;
  const cached = new Array(INLINE_GLOBAL.length);
  while (pos < src.length) {
    let best = null;
    for (let r = 0; r < INLINE_GLOBAL.length; r++) {
      const [type, re] = INLINE_GLOBAL[r];
      // `[[term]]` is a button only where a handler is given; elsewhere it stays the text it was written as.
      if (type === "term" && !options.onTerm) continue;
      // A `[^n]` cite mark (the review book's 角标) is a button only where a handler is given.
      if (type === "cite" && !options.onCite) continue;
      let m = cached[r];
      if (m === undefined || (m !== null && m.index < pos)) {
        re.lastIndex = pos;
        m = cached[r] = re.exec(src);
      }
      if (pos > 0 && (!m || m.index > pos)) {
        if (type === "em" && src.charCodeAt(pos) === 42) {
          EM_AT_POS_Y.lastIndex = pos;
          const atPos = EM_AT_POS_Y.exec(src);
          if (atPos) m = atPos;
        } else if (type === "url" && src.charCodeAt(pos) === 104) {
          URL_AT_POS_Y.lastIndex = pos;
          const atPos = URL_AT_POS_Y.exec(src);
          if (atPos) m = atPos;
        }
      }
      if (m && (!best || m.index < best.m.index)) {
        best = { type, m };
        if (m.index === pos) break;
      }
    }
    if (!best) {
      out.push(src.slice(pos));
      break;
    }
    const { type, m } = best,
      k = `${key}.${n++}`;
    let before = src.slice(pos, m.index),
      lead = "",
      skip = 0;
    // The character before a 角标 goes into its no-wrap unit (below), so a line never starts on the mark. Right after an inline element (bold, a link, code,
    // a formula, another mark) there is no character to take: a WORD JOINER (U+2060) starts the unit instead and forbids the break before it.
    if (type === "cite" && before) {
      lead = lastGrapheme(before);
      before = before.slice(0, before.length - lead.length);
    } else if (type === "cite" && out.length) lead = "⁠";
    if (before) out.push(before);
    if (type === "code") out.push(<code key={k}>{m[1]}</code>);
    else if (type === "math") out.push(<StudyMath key={k} formula={options.formulas[Number(m[1])]} copyable={options.links !== false} />);
    else if (type === "image") out.push(<StudyImage key={k} alt={m[1]} src={m[2] || m[3]} interactive={options.mediaInteractive} />);
    else if (type === "cite") {
      const citation = citeKey(m[1]);
      const citeButton = (
        <Button variant="link" size="sm" className="md-cite__mark" aria-label={uiFormat("看原文 {0}", [m[1]])} onClick={() => options.onCite(citation)}>
          {m[1]}
        </Button>
      );
      const tip = options.citePreview?.(citation);
      const mark = (
        <sup key={k} className="md-cite">
          {tip ? <Tooltip layer content={tip}>{citeButton}</Tooltip> : citeButton}
        </sup>
      );
      // The character before the mark and a full stop or closing mark right after it stay with it on one line (a button is a box the line may break around).
      CITE_CLOSING_Y.lastIndex = m.index + m[0].length;
      const closing = CITE_CLOSING_Y.exec(src)?.[0] ?? "";
      if (lead || closing) {
        out.push(<span key={k} className="md-cite-keep">{lead}{mark}{closing}</span>);
        skip = closing.length;
      } else out.push(mark);
    }
    else if (type === "term") {
      const term = m[1],
        asked = options.askedTerms?.includes(term);
      out.push(
        <Tooltip key={k} layer group="ask-help" content={ui("只用选中的这段原文解释这个词；答案会开在这条回答下面。点击前不会提问。")}>
          <Button
            variant="link"
            size="sm"
            className={asked ? "md-term md-term--asked" : "md-term"}
            aria-label={uiFormat("追问「{0}」", [term])}
            onClick={() => options.onTerm(term)}
          >
            {term}
          </Button>
        </Tooltip>,
      );
    } else if (type === "color")
      out.push(
        <span key={k} className="md-color" style={{ color: m[1] }}>
          {inline(m[2], options, k)}
        </span>,
      );
    else if (type === "strong" || type === "em" || type === "del")
      out.push(React.createElement(type, { key: k }, inline(m[1], options, k)));
    else if (type === "link" && options.resolveLink && m[2].startsWith("studyhub://")) {
      const label = inline(m[1], options, k);
      out.push(options.resolveLink(m[2], label, k, m[1]) ?? <span key={k} className="md-link">{label}</span>);
    } else {
      const label = type === "link" ? inline(m[1], options, k) : m[0],
        href = safeHref(type === "link" ? m[2] : m[0]);
      out.push(
        options.links && href ? (
          <a key={k} href={href} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        ) : (
          <span key={k} className="md-link">
            {label}
          </span>
        ),
      );
    }
    pos = m.index + m[0].length + skip;
  }
  return out;
}
function lines(text, options, key) {
  // Newlines and <br> (marked ) are both line breaks inside a block.
  return text
    .split(/[\n]/)
    .flatMap((line, i) =>
      i
        ? [<br key={`${key}.br${i}`} />, ...inline(line, options, `${key}.${i}`)]
        : inline(line, options, `${key}.${i}`),
    );
}

const LIST = /^(\s*)([-*+•]|\d{1,3}[.)、])\s+(.*)$/;
const cells = (row) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

/** Normalize line endings and convert allowed HTML outside code fences. */
function prepare(src) {
  const rows = src.replace(/\r\n?/g, "\n").split("\n"), fenced = fenceMask(rows);
  return rows.map((row, at) => (fenced[at] ? row : tidyHtml(row)));
}

function blocks(rows, options) {
  const out = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i],
      key = "b" + out.length;
    if (!row.trim()) {
      i++;
      continue;
    }
    const fence = fenceOpening(row);
    if (fence) {
      const info = row.trimStart().slice(fence.length).trim();
      const lang = info ? info.split(/\s+/)[0].toLowerCase() : "";
      const body = [];
      for (i++; i < rows.length && !closesFence(rows[i], fence); i++)
        body.push(rows[i]);
      i++;
      const raw = body.join("\n");
      const codeFallback =
        options.links !== false ? (
          <CodeBlock key={key} lang={lang} content={raw} />
        ) : (
          <pre key={key} className="md-code">
            <code>{raw}</code>
          </pre>
        );
      out.push(
        lang === "mermaid" || lang === "diagram" ? (
          <StudyDiagram key={key} content={raw} interactive={options.links !== false} fallback={codeFallback} />
        ) : (
          codeFallback
        ),
      );
      continue;
    }
    if (DETAILS_OPEN.test(row)) {
      const body = [];
      let depth = 1,
        summary = "";
      for (i++; i < rows.length; i++) {
        if (DETAILS_OPEN.test(rows[i])) depth++;
        if (DETAILS_CLOSE.test(rows[i]) && !--depth) break;
        const s = depth === 1 && !summary && rows[i].match(SUMMARY);
        if (s) summary = s[1];
        else body.push(rows[i]);
      }
      i++;
      out.push(
        <details key={key} className="md-details">
          <summary>{inline(summary || ui("详情"), options, key + "s")}</summary>
          {blocks(body, options)}
        </details>,
      );
      continue;
    }
    if (DETAILS_CLOSE.test(row)) {
      i++;
      continue;
    }
    const heading = row.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = Math.min(6, heading[1].length + 2);
      // A page that keeps ids on its headings (the review book's `<!-- sh:id … -->`) reads them here: the id goes on the element, the marker off the text.
      const anchor = options.headingAnchor?.(heading[2]) || null;
      out.push(
        React.createElement(
          "h" + level,
          { key, className: "md-heading", ...(anchor?.props || {}) },
          inline(anchor ? anchor.text : heading[2], options, key),
        ),
      );
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(row)) {
      out.push(<hr key={key} />);
      i++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(row) && /^\s*\|?\s*:?-{2,}/.test(rows[i + 1] || "")) {
      const head = cells(row),
        body = [];
      for (i += 2; i < rows.length && /^\s*\|.*\|\s*$/.test(rows[i]); i++)
        body.push(cells(rows[i]));
      out.push(
        <ScrollEdgeWrap key={key} className="md-table-wrap" scrollClassName="md-table">
          <table>
            <thead>
              <tr>
                {head.map((c, j) => (
                  <th key={j}>{inline(c, options, `${key}.h${j}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, y) => (
                <tr key={y}>
                  {head.map((_, j) => (
                    <td key={j}>{inline(r[j] || "", options, `${key}.${y}.${j}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollEdgeWrap>,
      );
      continue;
    }
    if (/^\s*>/.test(row)) {
      const body = [];
      for (; i < rows.length && /^\s*>/.test(rows[i]); i++)
        body.push(rows[i].replace(/^\s*>\s?/, ""));
      out.push(<blockquote key={key}>{blocks(body, options)}</blockquote>);
      continue;
    }
    if (LIST.test(row)) {
      const items = [];
      for (; i < rows.length; i++) {
        const m = rows[i].match(LIST);
        if (m) items.push({ indent: m[1].length, ordered: /\d/.test(m[2]), number: parseInt(m[2], 10), text: m[3] });
        else if (rows[i].trim() && items.length && /^\s+/.test(rows[i]))
          items.at(-1).text += "\n" + rows[i].trim();
        else break;
      }
      out.push(list(items, options, key));
      continue;
    }
    const para = [];
    for (
      ;
      i < rows.length &&
      rows[i].trim() &&
      !LIST.test(rows[i]) &&
      !/^\s*(#{1,6}\s|>)/.test(rows[i]) &&
      !fenceOpening(rows[i]) &&
      !DETAILS_OPEN.test(rows[i]) &&
      !DETAILS_CLOSE.test(rows[i]);
      i++
    )
      para.push(rows[i]);
    // Every block takes at least its own line: a line no rule above knows is a paragraph line, never a reason to stand still.
    if (!para.length) para.push(rows[i++]);
    out.push(<p key={key}>{lines(para.join("\n"), options, key)}</p>);
  }
  return out;
}
// An ordered list starts at its first item's number (as CommonMark does): items cut apart by a paragraph are separate lists and still read 1, 2, 3.
function list(items, options, key) {
  const base = items[0].indent,
    Tag = items[0].ordered ? "ol" : "ul",
    start = items[0].ordered && items[0].number !== 1 && Number.isInteger(items[0].number) ? items[0].number : undefined,
    children = [];
  for (let j = 0; j < items.length; j++) {
    const nested = [];
    while (j + 1 < items.length && items[j + 1].indent > base + 1) nested.push(items[++j]);
    children.push({ item: items[nested.length ? j - nested.length : j], nested });
  }
  return (
    <Tag key={key} start={start}>
      {children.map(({ item, nested }, y) => (
        <li key={y}>
          {lines(item.text, options, `${key}.${y}`)}
          {nested.length > 0 && list(nested, options, `${key}.${y}n`)}
        </li>
      ))}
    </Tag>
  );
}

/** Renders study text as Markdown; `links={false}` inside clickable surfaces such as cards and options. `onCite(n)`: `[^n]` marks become buttons.
    `resolveLink(href, label, key, text)`: a `studyhub://` link is drawn by the page that knows it (the review book's question links, ui/book/BookLinks.jsx);
    null leaves it plain text. Any other link stays as before. `headingAnchor(text)` -> { text, props } | null: a heading's own attributes (its id) and
    the text to show. */
const Markdown = React.memo(function Markdown({ text, links = true, mediaInteractive = links, className = "", onTerm, askedTerms, onCite, citePreview, resolveLink, headingAnchor, rootRef }) {
  const content = React.useMemo(() => {
    const { value, formulas } = prepareStudyMath(typeof text === "string" ? text : "");
    return blocks(prepare(value), { links, mediaInteractive, formulas, onTerm, askedTerms, onCite, citePreview, resolveLink, headingAnchor });
  }, [text, links, mediaInteractive, onTerm, askedTerms, onCite, citePreview, resolveLink, headingAnchor]);
  return <div ref={rootRef} className={("md " + className).trim()}>{content}</div>;
});

export default Markdown;
