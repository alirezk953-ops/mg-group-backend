import fs from "fs";
import path from "path";
import bidiFactory from "bidi-js";

const bidi = bidiFactory();

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const BIDI_CONTROL_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

/**
 * Sequences that must stay as one left-to-right run inside Arabic text:
 * Latin words, numbers, phone numbers, codes, dates and URLs.
 */
const LTR_SEQUENCE_RE =
  /[A-Za-z0-9+@._/:#%$&*()\[\]{}<>=\-]+(?:[ \t]+[A-Za-z0-9+@._/:#%$&*()\[\]{}<>=\-]+)*/g;

export const PDF_COLORS = {
  ink: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  faint: "#94a3b8",
  border: "#e2e8f0",
  panel: "#f8fafc",
  brand: "#4f46e5",
  brandDark: "#1e1b4b",
  brandSoft: "#e0e7ff",
  totalSoft: "#eef2ff",
  totalBorder: "#c7d2fe",
  success: "#15803d",
  successSoft: "#dcfce7",
  warn: "#b45309",
  warnSoft: "#fef3c7",
};

let fontCache: { regular: string; bold: string } | null = null;

function firstExisting(candidates: string[]): string | null {
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* ignore */
    }
  }
  return null;
}

function resolveFontFiles(): { regular: string; bold: string } | null {
  if (fontCache) return fontCache;
  const roots = [
    path.join(__dirname, "..", "..", "fonts"),
    path.join(__dirname, "..", "fonts"),
    path.join(process.cwd(), "fonts"),
  ];
  const regular = firstExisting(roots.map((root) => path.join(root, "arial.ttf")));
  const bold = firstExisting(roots.map((root) => path.join(root, "arialbd.ttf")));
  if (!regular) return null;
  fontCache = { regular, bold: bold || regular };
  return fontCache;
}

/** Registers Arabic-capable fonts on a document. Falls back to built-in fonts. */
export function setupArabicFonts(doc: PDFKit.PDFDocument): { hasArabicFont: boolean } {
  const files = resolveFontFiles();
  if (!files) {
    doc.registerFont("Arabic", "Helvetica");
    doc.registerFont("ArabicBold", "Helvetica-Bold");
    return { hasArabicFont: false };
  }
  try {
    doc.registerFont("Arabic", files.regular);
    doc.registerFont("ArabicBold", files.bold);
    return { hasArabicFont: true };
  } catch {
    doc.registerFont("Arabic", "Helvetica");
    doc.registerFont("ArabicBold", "Helvetica-Bold");
    return { hasArabicFont: false };
  }
}

export function hasArabic(text: string): boolean {
  return ARABIC_RE.test(text || "");
}

function latinFontFor(font: string): string {
  return /Bold/i.test(font) ? "Helvetica-Bold" : "Helvetica";
}

function fontForRun(run: VisualRun, baseFont: string): string {
  // Even-level runs that still contain Arabic code points (Arabic-Indic digits)
  // need the Arabic font, otherwise plain Latin/digits use a pristine LTR font.
  if (run.rtl || hasArabic(run.text)) return baseFont;
  return latinFontFor(baseFont);
}

function displayText(run: VisualRun): string {
  const text = run.text;
  if (!run.rtl && hasArabic(text)) {
    // fontkit always applies the RTL glyph reversal to Arabic-script runs;
    // pre-reversing Arabic-Indic digits cancels that reversal for numbers.
    return Array.from(text).reverse().join("");
  }
  return text;
}

interface VisualRun {
  text: string;
  rtl: boolean;
  /** Draw one space-width gap after this run (spaces are not kept in the text). */
  gapAfter: boolean;
}

/**
 * Splits logical text into bidi runs.
 *
 * PDFKit/fontkit already shapes Arabic and reverses RTL glyph runs, so the
 * Arabic text itself must stay in logical order. We only lay the runs out in
 * visual order, and keep LTR chunks (phones, codes, URLs) intact.
 *
 * Boundary spaces are removed from the run text and re-added as explicit gaps:
 * PDFKit trims a leading space from every text fragment, which otherwise
 * glues Arabic words to numbers.
 */
function buildRuns(text: string): VisualRun[] {
  if (!text) return [];
  const marked = String(text).replace(LTR_SEQUENCE_RE, (match) => `\u202A${match}\u202C`);
  const levels = bidi.getEmbeddingLevels(marked, "rtl").levels;
  const raw: VisualRun[] = [];
  let current: VisualRun | null = null;

  for (let i = 0; i < marked.length; i++) {
    const char = marked[i];
    if (BIDI_CONTROL_RE.test(char)) continue;
    const rtl = (levels[i] & 1) === 1;
    if (current && current.rtl === rtl) {
      current.text += char;
    } else {
      if (current && current.text) raw.push(current);
      current = { text: char, rtl, gapAfter: false };
    }
  }
  if (current && current.text) raw.push(current);

  const runs: VisualRun[] = [];
  for (const run of raw) {
    const hadLeadingSpace = /^\s/.test(run.text);
    const hadTrailingSpace = /\s$/.test(run.text);
    const trimmed = run.text.replace(/^\s+|\s+$/g, "");
    if (!trimmed) {
      if (runs.length) runs[runs.length - 1].gapAfter = true;
      continue;
    }
    if (runs.length && hadLeadingSpace) runs[runs.length - 1].gapAfter = true;
    // PDFKit splits text at regular spaces before shaping; fontkit then reverses
    // each chunk and moves the trailing space to the wrong side. A non-breaking
    // space keeps the run as one shaped unit while still looking like a space.
    runs.push({
      text: trimmed.replace(/ /g, "\u00A0"),
      rtl: run.rtl,
      gapAfter: hadTrailingSpace,
    });
  }

  // Arabic-dominant lines read right-to-left, so the run order is reversed.
  // Gap flags travel with the boundary, not with the run.
  if (hasArabic(text)) {
    runs.reverse();
    const gaps = runs.slice(1).map((run) => run.gapAfter);
    runs.forEach((run, index) => {
      run.gapAfter = index < gaps.length ? gaps[index] : false;
    });
  }
  return runs;
}

function spaceWidth(doc: PDFKit.PDFDocument, font: string, size: number): number {
  doc.font(font).fontSize(size);
  return doc.widthOfString(" ");
}

/** Width of a logical line once shaped into its visual runs. */
export function measureText(
  doc: PDFKit.PDFDocument,
  text: string,
  font: string,
  size: number
): number {
  const gap = spaceWidth(doc, font, size);
  let width = 0;
  for (const run of buildRuns(text)) {
    const runFont = fontForRun(run, font);
    doc.font(runFont).fontSize(size);
    width += doc.widthOfString(displayText(run));
    if (run.gapAfter) width += gap;
  }
  return width;
}

export interface DrawOptions {
  font?: string;
  size?: number;
  color?: string;
  align?: "left" | "center" | "right";
  lineGap?: number;
  maxLines?: number;
  width?: number;
}

function drawRuns(
  doc: PDFKit.PDFDocument,
  runs: VisualRun[],
  x: number,
  y: number,
  options: DrawOptions
): number {
  const font = options.font || "Arabic";
  const size = options.size || 10;
  const width = options.width;
  const align = options.align || "right";
  const gap = spaceWidth(doc, font, size);

  const measured = runs.map((run) => {
    const runFont = fontForRun(run, font);
    doc.font(runFont).fontSize(size);
    return {
      run,
      font: runFont,
      text: displayText(run),
      width: doc.widthOfString(displayText(run)),
    };
  });
  const total = measured.reduce(
    (sum, item) => sum + item.width + (item.run.gapAfter ? gap : 0),
    0
  );

  let cursor = x;
  if (width != null) {
    if (align === "right") cursor = x + width - total;
    else if (align === "center") cursor = x + (width - total) / 2;
  } else if (align === "right") {
    cursor = x - total;
  }

  for (const item of measured) {
    doc
      .font(item.font)
      .fontSize(size)
      .fillColor(options.color || PDF_COLORS.body)
      .text(item.text, cursor, y, { lineBreak: false });
    cursor += item.width + (item.run.gapAfter ? gap : 0);
  }
  return total;
}

/** Wraps logical text into lines that fit `maxWidth` (measured after shaping). */
export function wrapVisualLines(
  doc: PDFKit.PDFDocument,
  text: string,
  maxWidth: number,
  font: string,
  size: number,
  maxLines = 0
): string[] {
  const words = String(text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || measureText(doc, candidate, font, size) <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (maxLines > 0 && lines.length > maxLines) {
    const clipped = lines.slice(0, maxLines);
    clipped[maxLines - 1] = `${clipped[maxLines - 1]}…`;
    return clipped;
  }
  return lines;
}

/**
 * Draws a (possibly multi-line) text block. Arabic text stays logical and is
 * shaped by PDFKit once; only the run order is handled here. Returns next Y.
 */
export function drawTextBlock(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  width: number,
  options: DrawOptions = {}
): number {
  const font = options.font || "Arabic";
  const size = options.size || 10;
  const lineGap = options.lineGap ?? 3;
  const lineHeight = size * 1.32 + lineGap;

  const lines = wrapVisualLines(doc, text, width, font, size, options.maxLines);
  let cursor = y;
  for (const line of lines) {
    drawRuns(doc, buildRuns(line), x, cursor, {
      ...options,
      font,
      size,
      width,
      align: options.align || "right",
    });
    cursor += lineHeight;
  }
  return lines.length === 0 ? y : cursor - lineGap;
}

/** Draws a single line without wrapping. */
export function drawTextLine(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  options: DrawOptions = {}
): void {
  drawRuns(doc, buildRuns(text), x, y, options);
}

export interface InlineRun {
  text: string;
  font?: string;
  size?: number;
  color?: string;
  gapBefore?: number;
}

/**
 * Lays out explicit runs from right to left. Arabic runs are drawn in their
 * logical order (PDFKit shapes them); LTR runs stay verbatim.
 */
export function drawRunsRightAligned(
  doc: PDFKit.PDFDocument,
  runs: InlineRun[],
  rightEdge: number,
  y: number
): number {
  let cursor = rightEdge;
  for (const run of runs) {
    const font = run.font || "Arabic";
    const size = run.size ?? 9;
    const text = run.text.replace(/ /g, "\u00A0");
    doc.font(font).fontSize(size);
    const width = doc.widthOfString(text);
    cursor -= (run.gapBefore || 0) + width;
    doc
      .fillColor(run.color || PDF_COLORS.body)
      .font(font)
      .fontSize(size)
      .text(text, cursor, y, { lineBreak: false });
  }
  return cursor;
}

export function drawDivider(doc: PDFKit.PDFDocument, y: number, color = PDF_COLORS.border): void {
  const left = 40;
  const right = doc.page.width - 40;
  doc.strokeColor(color).lineWidth(1).moveTo(left, y).lineTo(right, y).stroke();
}

export function money(value: number): string {
  const n = Number(value || 0);
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`;
}
