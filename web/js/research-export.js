/*
 * Proxima Deep Research export helpers.
 * Pure client-side Markdown, PDF, and PptxGenJS deck builders shared by the
 * desktop app, the web app, and Node tests. Nothing here uploads data.
 */
import { buildPptxBlob } from "./local-pptx.js";

const MAX_COLUMNS = 4;
const MAX_ROWS = 6;
const MAX_DECK_BULLETS = 6;

function cleanText(value, limit = 240) {
  const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  return limit ? text.slice(0, limit) : text;
}

function cleanMultiline(value, limit = 4000) {
  const text = String(value == null ? "" : value).replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return limit ? text.slice(0, limit) : text;
}

function safeUrl(value) {
  const raw = String(value == null ? "" : value).trim();
  return /^https?:\/\//i.test(raw) ? raw : "";
}

export function researchFileName(reportOrTitle, ext = "md") {
  const report = reportOrTitle && typeof reportOrTitle === "object" ? reportOrTitle : {};
  const rawTitle = typeof reportOrTitle === "string" ? reportOrTitle : report.title || report.question || "research-report";
  const slug = cleanText(rawTitle, 120)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 52)
    .replace(/-+$/g, "");
  const extension = String(ext || "md").replace(/^\./, "").toLowerCase() || "md";
  return `${slug || "research-report"}.${extension}`;
}

function markdownCell(value) {
  return cleanText(value, 260).replace(/\|/g, "\\|");
}

export function reportMarkdown(report) {
  const data = report && typeof report === "object" ? report : {};
  const title = cleanText(data.title, 180) || "Deep Research report";
  const lines = [`# ${title}`, ""];
  if (cleanText(data.question, 400)) lines.push(`**Research question:** ${cleanText(data.question, 400)}`, "");
  lines.push("## Executive summary", "", cleanMultiline(data.executive_summary, 4000) || "No summary was returned.", "");
  lines.push("## Key findings", "");
  const findings = Array.isArray(data.key_findings) ? data.key_findings : [];
  if (findings.length) {
    findings.forEach((finding, index) => {
      const citations = (Array.isArray(finding && finding.citations) ? finding.citations : [])
        .map((value) => Number(value))
        .filter((value) => Number.isInteger(value) && value > 0);
      const marks = citations.length ? ` ${citations.map((value) => `[${value}]`).join("")}` : "";
      const confidence = cleanText(finding && finding.confidence, 16).toLowerCase();
      const meta = ["high", "medium", "low"].includes(confidence) ? ` _(confidence: ${confidence})_` : "";
      lines.push(`${index + 1}. ${cleanText(finding && finding.text, 600)}${marks}${meta}`);
    });
  } else {
    lines.push("No key findings were returned.");
  }
  lines.push("", "## Comparison table", "");
  const table = data.comparison_table && typeof data.comparison_table === "object" ? data.comparison_table : {};
  const columns = (Array.isArray(table.columns) ? table.columns : []).slice(0, MAX_COLUMNS).map((cell) => markdownCell(cell));
  const rows = (Array.isArray(table.rows) ? table.rows : []).slice(0, MAX_ROWS);
  if (table.title && cleanText(table.title, 120) && cleanText(table.title, 120) !== "Comparison table") {
    lines.push(`**${cleanText(table.title, 120)}**`, "");
  }
  if (columns.length >= 2 && rows.length) {
    lines.push(`| ${columns.join(" | ")} |`);
    lines.push(`| ${columns.map(() => "---").join(" | ")} |`);
    rows.forEach((row) => {
      const cells = Array.from({ length: columns.length }, (_, index) => markdownCell(Array.isArray(row) ? row[index] : ""));
      lines.push(`| ${cells.join(" | ")} |`);
    });
  } else {
    lines.push("No comparison table was returned.");
  }
  lines.push("", "## Sources", "");
  const sources = Array.isArray(data.sources) ? data.sources : [];
  if (sources.length) {
    sources.forEach((source, index) => {
      const sourceTitle = cleanText(source && source.title, 200) || cleanText(source && source.domain, 90) || `Source ${index + 1}`;
      const url = safeUrl(source && source.url);
      const link = url ? `[${sourceTitle}](${url})` : sourceTitle;
      const domain = cleanText(source && source.domain, 90);
      const snippet = cleanText(source && source.snippet, 280);
      const metaParts = [];
      if (domain) metaParts.push(`(${domain})`);
      if (snippet) metaParts.push(`— ${snippet}`);
      lines.push(`${source && Number.isInteger(Number(source.id)) ? Number(source.id) : index + 1}. ${link}${metaParts.length ? ` ${metaParts.join(" ")}` : ""}`);
    });
  } else {
    lines.push("No external source links were returned. Treat the findings as unverified leads.");
  }
  return `${lines.join("\n").trim()}\n`;
}

function summaryPoints(report) {
  const summary = cleanMultiline(report && report.executive_summary, 2500);
  if (!summary) return ["No executive summary was returned."];
  const sentences = summary
    .replace(/\n+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((item) => cleanText(item, 200))
    .filter(Boolean);
  if (!sentences.length) return [cleanText(summary, 200)];
  const points = [];
  for (const sentence of sentences) {
    if (points.length >= MAX_DECK_BULLETS) break;
    points.push(sentence);
  }
  return points;
}

export function buildResearchDeck(report, options = {}) {
  const data = report && typeof report === "object" ? report : {};
  const title = cleanText(data.title, 120) || "Deep Research report";
  const question = cleanText(data.question, 170);
  const subtitle = question ? `Deep Research · ${question}` : "Deep Research report";
  const findings = (Array.isArray(data.key_findings) ? data.key_findings : []).slice(0, MAX_DECK_BULLETS).map((finding) => {
    const citations = (Array.isArray(finding && finding.citations) ? finding.citations : [])
      .map(Number)
      .filter((value) => Number.isInteger(value) && value > 0);
    const marks = citations.length ? ` ${citations.map((value) => `[${value}]`).join("")}` : "";
    return cleanText(`${finding && finding.text ? finding.text : ""}${marks}`, 195);
  });
  const table = data.comparison_table && typeof data.comparison_table === "object" ? data.comparison_table : {};
  const columns = (Array.isArray(table.columns) ? table.columns : []).slice(0, MAX_COLUMNS).map((cell) => cleanText(cell, 70));
  const rows = (Array.isArray(table.rows) ? table.rows : []).slice(0, MAX_ROWS).map((row) =>
    Array.from({ length: columns.length || 3 }, (_, index) => cleanText(Array.isArray(row) ? row[index] : "", 90)),
  );
  const sources = Array.isArray(data.sources) ? data.sources.filter((item) => item && typeof item === "object") : [];
  const slides = [
    {
      layout: "bullets",
      title: "Executive summary",
      kicker: "01 · Summary",
      bullets: summaryPoints(data),
      notes: `Open with the research question: ${question || title}. Summarize only claims supported by the report sources.`,
    },
  ];
  slides.push({
    layout: "bullets",
    title: "Key findings",
    kicker: "02 · Findings",
    bullets: findings.length ? findings : ["No key findings were returned."],
    notes: "Walk through each finding and point to its bracketed source number. Note any low-confidence claims.",
  });
  slides.push({
    layout: "table",
    title: cleanText(table.title, 110) || "Comparison table",
    kicker: "03 · Comparison",
    headers: columns.length >= 2 ? columns : ["Aspect", "What the research shows", "Sources"],
    rows: rows.length ? rows : [["Summary", cleanText(data.executive_summary, 90) || "See report", "—"]],
    notes: "Use this table to compare the options or themes side by side. Mention where the evidence is thin.",
  });
  const chunks = [];
  for (let index = 0; index < sources.length; index += MAX_DECK_BULLETS) {
    chunks.push(sources.slice(index, index + MAX_DECK_BULLETS));
  }
  if (!chunks.length) {
    slides.push({
      layout: "bullets",
      title: "Sources",
      kicker: "04 · Sources",
      bullets: ["No external source links were returned. Treat the findings as unverified leads."],
      notes: "Ask the audience to verify claims independently when no links were returned.",
    });
  } else {
    chunks.forEach((chunk, chunkIndex) => {
      slides.push({
        layout: "bullets",
        title: chunks.length > 1 ? `Sources (${chunkIndex + 1}/${chunks.length})` : "Sources",
        kicker: "04 · Sources",
        bullets: chunk.map((source, index) => {
          const number = Number.isInteger(Number(source.id)) ? Number(source.id) : chunkIndex * MAX_DECK_BULLETS + index + 1;
          const link = safeUrl(source.url);
          return cleanText(`[${number}] ${cleanText(source.title, 120) || "Source"}${source.domain ? ` — ${cleanText(source.domain, 60)}` : link ? ` — ${link}` : ""}`, 195);
        }),
        notes: chunk
          .map((source, index) => cleanText(`[${Number(source.id) || chunkIndex * MAX_DECK_BULLETS + index + 1}] ${safeUrl(source.url) || "No link"}`, 180))
          .join(" · ")
          .slice(0, 780),
      });
    });
  }
  return {
    title,
    subtitle: cleanText(subtitle, 180),
    theme: options.theme || "minimal_dark",
    slides,
  };
}

export async function buildResearchPptx(PptxGenJS, report, options = {}) {
  const deck = buildResearchDeck(report, options);
  const fileName = options.fileName || researchFileName(report, "pptx");
  const result = await buildPptxBlob(PptxGenJS, deck, {
    topic: cleanText(report && report.title, 120) || deck.title,
    theme: options.theme || "minimal_dark",
    fileName,
  });
  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  return { bytes, fileName, deck: result.deck, slideCount: result.slideCount };
}

/* ---- Minimal local PDF writer (no network, no extra dependencies) --------- */

const WIN_ANSI_EXTRA = {
  "\u20ac": 0x80, "\u201a": 0x82, "\u0192": 0x83, "\u201e": 0x84, "\u2026": 0x85, "\u2020": 0x86, "\u2021": 0x87,
  "\u02c6": 0x88, "\u2030": 0x89, "\u0160": 0x8a, "\u2039": 0x8b, "\u0152": 0x8c, "\u017d": 0x8e,
  "\u2018": 0x91, "\u2019": 0x92, "\u201c": 0x93, "\u201d": 0x94, "\u2022": 0x95, "\u2013": 0x96,
  "\u2014": 0x97, "\u02dc": 0x98, "\u2122": 0x99, "\u0161": 0x9a, "\u203a": 0x9b, "\u0153": 0x9c, "\u017e": 0x9e,
  "\u0178": 0x9f, "\u00a0": 0x20, "\u00ad": 0x2d,
};

function winAnsiByte(ch) {
  if (ch === "\n" || ch === "\r" || ch === "\t") return 0x20;
  const cp = ch.codePointAt(0);
  if (cp >= 0x20 && cp <= 0x7e) return cp;
  if (cp >= 0xa0 && cp <= 0xff) return cp;
  return Object.prototype.hasOwnProperty.call(WIN_ANSI_EXTRA, ch) ? WIN_ANSI_EXTRA[ch] : -1;
}

function pdfVectorText(value) {
  let output = "";
  for (const ch of String(value == null ? "" : value).replace(/\r\n?/g, "\n").replace(/\t/g, " ")) {
    output += winAnsiByte(ch) >= 0 ? ch : "?";
  }
  return output;
}

function hasUnsupportedPdfText(blocks) {
  for (const block of blocks) {
    for (const ch of String(block.text == null ? "" : block.text)) {
      if (winAnsiByte(ch) < 0) return true;
    }
  }
  return false;
}

function pdfEscape(text) {
  const source = pdfVectorText(text);
  let output = "";
  for (const ch of source) {
    if (ch === "\\" || ch === "(" || ch === ")") {
      output += "\\" + ch;
      continue;
    }
    const byte = winAnsiByte(ch);
    if (byte >= 0x20 && byte <= 0x7e) output += ch;
    else output += "\\" + Math.max(0, byte).toString(8).padStart(3, "0");
  }
  return output;
}

function wrapPdfText(text, maxChars) {
  const source = pdfVectorText(text);
  const limit = Math.max(12, Math.floor(maxChars));
  const output = [];
  source.split("\n").forEach((paragraph) => {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      output.push("");
      return;
    }
    let line = "";
    words.forEach((word) => {
      let wordText = word;
      while (wordText.length > limit) {
        if (line) {
          output.push(line);
          line = "";
        }
        output.push(wordText.slice(0, limit));
        wordText = wordText.slice(limit);
      }
      if (!wordText) return;
      if (!line) line = wordText;
      else if (line.length + 1 + wordText.length <= limit) line += ` ${wordText}`;
      else {
        output.push(line);
        line = wordText;
      }
    });
    if (line) output.push(line);
  });
  return output.length ? output : [""];
}

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const PAGE_MARGIN = 54;
const PAGE_BOTTOM = 54;

function pdfBlocks(report) {
  const data = report && typeof report === "object" ? report : {};
  const blocks = [];
  const add = (text, style = {}) => blocks.push({ text, ...style });
  add(cleanText(data.title, 180) || "Deep Research report", { size: 18, bold: true, leading: 22, spaceAfter: 8 });
  if (cleanText(data.question, 400)) {
    add(`Research question: ${cleanText(data.question, 400)}`, { size: 10, leading: 14, spaceAfter: 10 });
  }
  add("Executive summary", { size: 13, bold: true, leading: 17, spaceBefore: 4, spaceAfter: 5 });
  cleanMultiline(data.executive_summary, 4000)
    .split(/\n\s*\n/)
    .map((paragraph) => cleanText(paragraph, 4000))
    .filter(Boolean)
    .forEach((paragraph) => add(paragraph, { size: 10.5, leading: 14.5, spaceAfter: 7 }));
  add("Key findings", { size: 13, bold: true, leading: 17, spaceBefore: 6, spaceAfter: 5 });
  const findings = Array.isArray(data.key_findings) ? data.key_findings : [];
  if (findings.length) {
    findings.forEach((finding, index) => {
      const citations = (Array.isArray(finding && finding.citations) ? finding.citations : [])
        .map(Number)
        .filter((value) => Number.isInteger(value) && value > 0);
      const marks = citations.length ? ` ${citations.map((value) => `[${value}]`).join("")}` : "";
      const confidence = cleanText(finding && finding.confidence, 16).toLowerCase();
      const meta = ["high", "medium", "low"].includes(confidence) ? ` (confidence: ${confidence})` : "";
      add(`${index + 1}. ${cleanText(finding && finding.text, 600)}${marks}${meta}`, { size: 10.5, leading: 14.5, spaceAfter: 3, indent: 8 });
    });
  } else {
    add("No key findings were returned.", { size: 10.5, leading: 14.5, spaceAfter: 5 });
  }
  add("Comparison table", { size: 13, bold: true, leading: 17, spaceBefore: 8, spaceAfter: 5 });
  const table = data.comparison_table && typeof data.comparison_table === "object" ? data.comparison_table : {};
  if (table.title && cleanText(table.title, 120) && cleanText(table.title, 120) !== "Comparison table") {
    add(cleanText(table.title, 120), { size: 10.5, bold: true, leading: 14, spaceAfter: 4 });
  }
  const columns = (Array.isArray(table.columns) ? table.columns : []).slice(0, MAX_COLUMNS).map((cell) => cleanText(cell, 70));
  const rows = (Array.isArray(table.rows) ? table.rows : []).slice(0, MAX_ROWS);
  if (columns.length >= 2 && rows.length) {
    const colWidth = Math.max(8, Math.floor(88 / columns.length) - 2);
    const tableRow = (cells, header = false) => {
      const wrapped = columns.map((_, index) => wrapPdfText(Array.isArray(cells) ? cells[index] || "" : "", colWidth));
      const height = Math.max(...wrapped.map((lines) => lines.length));
      for (let lineIndex = 0; lineIndex < height; lineIndex += 1) {
        const line = wrapped
          .map((lines) => cleanText(lines[lineIndex] || "", colWidth).padEnd(colWidth, " "))
          .join(" | ");
        add(line, { size: 8.5, mono: true, bold: header, leading: 11, spaceAfter: 0 });
      }
      add("-".repeat(Math.max(20, Math.min(88, colWidth * columns.length + (columns.length - 1) * 3))), {
        size: 8.5,
        mono: true,
        leading: 10,
        spaceAfter: header ? 1 : 4,
      });
    };
    tableRow(columns, true);
    rows.forEach((row) => tableRow(row, false));
  } else {
    add("No comparison table was returned.", { size: 10.5, leading: 14.5, spaceAfter: 5 });
  }
  add("Sources", { size: 13, bold: true, leading: 17, spaceBefore: 8, spaceAfter: 5 });
  const sources = Array.isArray(data.sources) ? data.sources : [];
  if (sources.length) {
    sources.forEach((source, index) => {
      const number = Number.isInteger(Number(source && source.id)) ? Number(source.id) : index + 1;
      const title = cleanText(source && source.title, 200) || "Source";
      const url = safeUrl(source && source.url);
      const domain = cleanText(source && source.domain, 90);
      const snippet = cleanText(source && source.snippet, 280);
      const parts = [`${number}. ${title}`];
      if (url) parts.push(url);
      if (domain) parts.push(`(${domain})`);
      if (snippet) parts.push(`- ${snippet}`);
      add(parts.join(" "), { size: 10, leading: 13.5, spaceAfter: 3, indent: 8 });
    });
  } else {
    add("No external source links were returned. Treat the findings as unverified leads.", { size: 10.5, leading: 14.5, spaceAfter: 5 });
  }
  return blocks;
}

function buildPdfPages(blocks) {
  const pages = [];
  let current = [];
  let y = PAGE_MARGIN;
  const pushPage = () => {
    if (current.length) pages.push(current);
    current = [];
    y = PAGE_MARGIN;
  };
  blocks.forEach((block) => {
    const size = block.size || 10.5;
    const leading = block.leading || size * 1.35;
    const indent = block.indent || 0;
    const usableWidth = PAGE_WIDTH - PAGE_MARGIN * 2 - indent;
    const maxChars = block.mono ? 88 : Math.floor(usableWidth / (size * 0.505));
    const lines = wrapPdfText(block.text, maxChars);
    const before = block.spaceBefore || 0;
    if (current.length && y + before + leading > PAGE_HEIGHT - PAGE_BOTTOM) pushPage();
    y += before;
    lines.forEach((line) => {
      if (current.length && y + leading > PAGE_HEIGHT - PAGE_BOTTOM) pushPage();
      const font = block.mono ? "F3" : block.bold ? "F2" : "F1";
      current.push({ text: line, font, size, x: PAGE_MARGIN + indent, y });
      y += leading;
    });
    y += block.spaceAfter || 0;
  });
  pushPage();
  return pages.length ? pages : [[]];
}

function pdfBlockFont(block) {
  return block.mono ? "F3" : block.bold ? "F2" : "F1";
}

function canvasFont(block, size) {
  const family = block.mono ? '"Courier New", Courier, monospace' : "Helvetica, Arial, sans-serif";
  return `${block.bold ? "700" : "400"} ${size}px ${family}`;
}

function wrapCanvasText(ctx, text, maxWidth, preserveSpaces = false) {
  const source = String(text == null ? "" : text).replace(/\r\n?/g, "\n");
  const output = [];
  source.split("\n").forEach((paragraph) => {
    if (preserveSpaces) {
      let line = "";
      for (const ch of paragraph) {
        if (ctx.measureText(line + ch).width <= maxWidth || !line) {
          line += ch;
        } else {
          output.push(line);
          line = ch;
        }
      }
      output.push(line);
      return;
    }
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      output.push("");
      return;
    }
    let line = "";
    words.forEach((word) => {
      const attempt = line ? `${line} ${word}` : word;
      if (ctx.measureText(attempt).width <= maxWidth) {
        line = attempt;
        return;
      }
      if (line) {
        output.push(line);
        line = "";
      }
      let rest = word;
      while (rest && ctx.measureText(rest).width > maxWidth) {
        let cut = rest.length;
        while (cut > 1 && ctx.measureText(rest.slice(0, cut)).width > maxWidth) cut -= 1;
        output.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    });
    if (line) output.push(line);
  });
  return output.length ? output : [""];
}

const CANVAS_PDF_SCALE = 2;

function renderCanvasPdfPages(blocks) {
  if (typeof document === "undefined") return null;
  const measureCanvas = document.createElement("canvas");
  const measure = measureCanvas.getContext("2d");
  if (!measure) return null;
  const pages = [];
  let current = [];
  let y = PAGE_MARGIN;
  const pushPage = () => {
    if (current.length) pages.push(current);
    current = [];
    y = PAGE_MARGIN;
  };
  blocks.forEach((block) => {
    const size = block.size || 10.5;
    const leading = block.leading || size * 1.35;
    const indent = block.indent || 0;
    const usableWidth = PAGE_WIDTH - PAGE_MARGIN * 2 - indent;
    measure.font = canvasFont(block, size);
    const lines = wrapCanvasText(measure, block.text, usableWidth, Boolean(block.mono));
    const before = block.spaceBefore || 0;
    if (current.length && y + before + leading > PAGE_HEIGHT - PAGE_BOTTOM) pushPage();
    y += before;
    lines.forEach((line) => {
      if (current.length && y + leading > PAGE_HEIGHT - PAGE_BOTTOM) pushPage();
      current.push({ text: line, font: pdfBlockFont(block), block, size, x: PAGE_MARGIN + indent, y });
      y += leading;
    });
    y += block.spaceAfter || 0;
  });
  pushPage();
  if (!pages.length) pages.push([]);
  const width = PAGE_WIDTH * CANVAS_PDF_SCALE;
  const height = PAGE_HEIGHT * CANVAS_PDF_SCALE;
  return pages.map((lines) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(CANVAS_PDF_SCALE, CANVAS_PDF_SCALE);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    ctx.fillStyle = "#16181d";
    ctx.textBaseline = "top";
    lines.forEach((line) => {
      ctx.font = canvasFont(line.block, line.size);
      ctx.fillText(line.text, line.x, line.y);
    });
    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
    const base64 = dataUrl.split(",")[1] || "";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return { bytes, width, height };
  }).filter(Boolean);
}

function buildImagePdf(imagePages) {
  const objects = [];
  const addObject = (parts) => {
    const chunks = (Array.isArray(parts) ? parts : [parts]).map((part) =>
      typeof part === "string" ? Uint8Array.from(part, (ch) => ch.charCodeAt(0) & 0xff) : part,
    );
    objects.push(chunks);
    return objects.length;
  };
  const catalogId = addObject("");
  const pagesId = addObject("");
  const pageIds = [];
  imagePages.forEach((image) => {
    const imageId = addObject([
      `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>\nstream\n`,
      image.bytes,
      "\nendstream",
    ]);
    const content = `q ${PAGE_WIDTH} 0 0 ${PAGE_HEIGHT} 0 0 cm /Im0 Do Q\n`;
    const contentId = addObject(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  });
  objects[catalogId - 1] = [Uint8Array.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, (ch) => ch.charCodeAt(0))];
  objects[pagesId - 1] = [
    Uint8Array.from(
      `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`,
      (ch) => ch.charCodeAt(0),
    ),
  ];
  const chunks = [Uint8Array.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", (ch) => ch.charCodeAt(0) & 0xff)];
  const offsets = [0];
  let length = chunks[0].length;
  objects.forEach((parts, index) => {
    offsets.push(length);
    const head = Uint8Array.from(`${index + 1} 0 obj\n`, (ch) => ch.charCodeAt(0));
    chunks.push(head);
    length += head.length;
    for (const part of parts) {
      chunks.push(part);
      length += part.length;
    }
    const tail = Uint8Array.from("\nendobj\n", (ch) => ch.charCodeAt(0));
    chunks.push(tail);
    length += tail.length;
  });
  const xrefOffset = length;
  let text = "";
  objects.forEach((_, index) => {
    if (index === 0) text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    text += `${String(offsets[index + 1]).padStart(10, "0")} 00000 n \n`;
  });
  text += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Uint8Array.from(text, (ch) => ch.charCodeAt(0)));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const bytes = new Uint8Array(total);
  let cursor = 0;
  chunks.forEach((chunk) => {
    bytes.set(chunk, cursor);
    cursor += chunk.length;
  });
  return bytes;
}

export function buildResearchPdf(report) {
  const blocks = pdfBlocks(report);
  if (hasUnsupportedPdfText(blocks) && typeof document !== "undefined") {
    const imagePages = renderCanvasPdfPages(blocks);
    if (imagePages && imagePages.length) return buildImagePdf(imagePages);
  }
  const pages = buildPdfPages(blocks);
  const objects = [];
  const addObject = (body) => {
    objects.push(body);
    return objects.length;
  };
  const catalogId = addObject(""); // placeholder
  const pagesId = addObject(""); // placeholder
  const regularFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const boldFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const monoFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
  const pageIds = [];
  pages.forEach((lines) => {
    const streamLines = [];
    lines.forEach((line) => {
      const pdfY = PAGE_HEIGHT - line.y;
      streamLines.push(
        `BT\n/${line.font} ${line.size.toFixed(2)} Tf\n1 0 0 1 ${line.x.toFixed(2)} ${pdfY.toFixed(2)} Tm\n(${pdfEscape(line.text)}) Tj\nET`,
      );
    });
    const stream = `${streamLines.join("\n")}\n`;
    const contentId = addObject(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
    const pageId = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /Font << /F1 ${regularFontId} 0 R /F2 ${boldFontId} 0 R /F3 ${monoFontId} 0 R >> >> ` +
        `/Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  });
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  const chunks = ["%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"];
  const offsets = [0];
  let length = chunks[0].length;
  objects.forEach((body, index) => {
    offsets.push(length);
    const chunk = `${index + 1} 0 obj\n${body}\nendobj\n`;
    chunks.push(chunk);
    length += chunk.length;
  });
  const xrefOffset = length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index < offsets.length; index += 1) {
    xref += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  const binary = chunks.join("") + xref + trailer;
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index) & 0xff;
  return bytes;
}

const ResearchExport = {
  researchFileName,
  reportMarkdown,
  buildResearchDeck,
  buildResearchPptx,
  buildResearchPdf,
};

globalThis.ProximaResearchExport = ResearchExport;
export default ResearchExport;
