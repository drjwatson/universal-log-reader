import { classifyContent } from "./contentClassifier";
import { detectLevel } from "./levelDetector";
import { detectTimestamp } from "./timestampDetector";
import { ParseOptions, ParseResult, ParsedLogEntry } from "../types/logTypes";

interface TitlePickResult {
  title: string;
  titleLineIndex: number;
  tags: string[];
  liftedContextLines: string[];
}

function makeShortTitle(value: string, max: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= max) {
    return normalized;
  }
  const slice = normalized.slice(0, max);
  const breakPoint = slice.lastIndexOf(" ");
  const safe = breakPoint > 40 ? slice.slice(0, breakPoint) : slice;
  return `${safe}...`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripTimestampFromLine(line: string, timestampRaw: string | null): string {
  if (!timestampRaw) {
    return line;
  }
  const escaped = escapeRegExp(timestampRaw.trim());
  const patterns = [
    new RegExp(`\\[\\s*${escaped}\\s*\\]`, "i"),
    new RegExp(`Timestamp\\s*::\\s*${escaped}(?:\\s*[aApP][mM])?`, "i"),
    new RegExp(escaped, "i")
  ];

  let result = line;
  for (const pattern of patterns) {
    result = result.replace(pattern, " ");
  }
  return result.replace(/\s{2,}/g, " ").trim();
}

function looksStructuredContent(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  return (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("<") && /<\/?[A-Za-z]/.test(trimmed)) ||
    /\b(stdClass Object|Array\s*\(|=>)\b/i.test(trimmed)
  );
}

function isTimestampLikeTag(value: string, timestampRaw: string | null): boolean {
  const compact = value.trim().replace(/^[-\s]+|[-\s]+$/g, "");
  if (!compact) {
    return false;
  }

  if (timestampRaw) {
    const raw = timestampRaw.trim().toLowerCase();
    const local = compact.toLowerCase();
    if (raw.includes(local) || local.includes(raw)) {
      return true;
    }
  }

  return (
    /^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\s?[AP]M|Z|[+\-]\d{2}:?\d{2})?$/i.test(compact) ||
    /^\d{2}-[A-Za-z]{3}-\d{4}\s\d{2}:\d{2}:\d{2}(?:\s[A-Za-z]{2,4})?$/i.test(compact) ||
    /^[A-Za-z]{3}\s\d{1,2}\s\d{2}:\d{2}:\d{2}(?:\s[A-Za-z]{2,4})?$/i.test(compact) ||
    /^\d{2}\/[A-Za-z]{3}\/\d{4}:\d{2}:\d{2}:\d{2}\s[+\-]\d{4}$/i.test(compact) ||
    /^[A-Za-z]{3}-\d{4}\s\d{2}:\d{2}:\d{2}(?:\s[A-Za-z]{2,4})?$/i.test(compact)
  );
}

function isProcessTag(value: string): boolean {
  const compact = value.trim();
  if (!compact) {
    return false;
  }

  // Process tags are short human-readable identifiers, not JSON/array fragments.
  if (compact.length > 64) {
    return false;
  }
  if (!/[A-Za-z]/.test(compact)) {
    return false;
  }
  if (/[{}":,]/.test(compact)) {
    return false;
  }

  return true;
}

function sanitizeTitleCandidate(line: string, timestampRaw: string | null): { cleaned: string; tags: string[]; lifted: string[] } {
  const tags: string[] = [];
  const lifted: string[] = [];
  const tagRegex = /\[([^\]]+)\]/g;
  const cleanedWithSelectiveTags = line.replace(tagRegex, (fullMatch, innerValue) => {
    const value = String(innerValue).trim();
    if (isProcessTag(value) && !isTimestampLikeTag(value, timestampRaw)) {
      tags.push(value);
      return " ";
    }
    return fullMatch;
  });

  let cleaned = cleanedWithSelectiveTags.replace(/\s{2,}/g, " ").trim();

  const jsonMatch = cleaned.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (jsonMatch && looksStructuredContent(jsonMatch[1])) {
    lifted.push(jsonMatch[1].trim());
    cleaned = cleaned.replace(jsonMatch[1], " ").replace(/\s{2,}/g, " ").trim();
  }

  const xmlMatch = cleaned.match(/(<[\s\S]+>)/);
  if (xmlMatch && looksStructuredContent(xmlMatch[1])) {
    lifted.push(xmlMatch[1].trim());
    cleaned = cleaned.replace(xmlMatch[1], " ").replace(/\s{2,}/g, " ").trim();
  }

  if (looksStructuredContent(cleaned)) {
    lifted.push(cleaned);
    cleaned = "";
  }

  return { cleaned, tags, lifted };
}

function titleFromJsonCandidate(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const message = parsed.message;
    if (typeof message === "string" && message.trim()) {
      return message.trim();
    }
    const title = parsed.title;
    if (typeof title === "string" && title.trim()) {
      return title.trim();
    }
  } catch {
    return null;
  }

  return null;
}

function extractTitleFromJson(lines: string[]): string | null {
  for (const line of lines) {
    const candidate = titleFromJsonCandidate(line);
    if (candidate) {
      return candidate;
    }
  }

  const joined = lines.join("\n").trim();
  const combined = titleFromJsonCandidate(joined);
  if (combined) {
    return combined;
  }

  const jsonMatch = joined.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return null;
  }

  return titleFromJsonCandidate(jsonMatch[0]);
}

function isSeparator(line: string): boolean {
  return /^[-=*_]{8,}\s*$/.test(line.trim());
}

function isLikelyStart(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) {
    return false;
  }
  if (/^\[?\d{2}-[A-Za-z]{3}-\d{4}\s\d{2}:\d{2}:\d{2}/.test(trimmed)) {
    return true;
  }
  if (/^\[?\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}\]?/.test(trimmed)) {
    return true;
  }
  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}/.test(trimmed)) {
    return true;
  }
  if (/^Timestamp\s*::/i.test(trimmed)) {
    return true;
  }
  if (/^\{\s*"timestamp"\s*:/.test(trimmed)) {
    return true;
  }
  if (/\b(ERROR|WARN(?:ING)?|INFO|DEBUG|CRITICAL|FATAL)\b/i.test(trimmed) && trimmed.length < 300) {
    return true;
  }
  return false;
}

function splitEntries(lines: string[]): Array<{ start: number; end: number; text: string }> {
  const ranges: Array<{ start: number; end: number; text: string }> = [];
  let start = 0;

  const close = (endExclusive: number) => {
    if (endExclusive <= start) {
      return;
    }
    const chunk = lines.slice(start, endExclusive).join("\n").trim();
    if (!chunk) {
      start = endExclusive;
      return;
    }
    ranges.push({
      start,
      end: endExclusive - 1,
      text: chunk
    });
    start = endExclusive;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prev = i > 0 ? lines[i - 1].trim() : "";

    if (isSeparator(line)) {
      close(i);
      start = i + 1;
      continue;
    }

    if (i > start && isLikelyStart(line) && !prev.endsWith(":")) {
      close(i);
    }
  }

  close(lines.length);
  return ranges;
}

function pickTitle(lines: string[], timestampRaw: string | null): TitlePickResult {
  if (lines.length === 0) {
    return {
      title: "(no title)",
      titleLineIndex: -1,
      tags: [],
      liftedContextLines: []
    };
  }

  const tsLineIndex = lines.findIndex((line) => {
    if (!timestampRaw || !line.includes(timestampRaw)) {
      return false;
    }
    const trimmed = line.trim();
    return (
      trimmed.startsWith("[") ||
      /^Timestamp\s*::/i.test(trimmed) ||
      /^\d{4}-\d{2}-\d{2}/.test(trimmed) ||
      /^\d{2}-[A-Za-z]{3}-\d{4}/.test(trimmed)
    );
  });
  const cleanedLines = lines.map((line, index) =>
    index === tsLineIndex ? stripTimestampFromLine(line, timestampRaw) : line.trim()
  );
  const liftedContextLines: string[] = [];
  let tags: string[] = [];

  const attemptLine = (lineIndex: number): { title: string; tags: string[]; lifted: string[] } => {
    const source = cleanedLines[lineIndex]?.trim() ?? "";
    if (!source) {
      return { title: "", tags: [], lifted: [] };
    }
    const result = sanitizeTitleCandidate(source, timestampRaw);
    return {
      title: result.cleaned,
      tags: result.tags,
      lifted: result.lifted
    };
  };

  if (tsLineIndex >= 0) {
    const attempted = attemptLine(tsLineIndex);
    tags = attempted.tags;
    liftedContextLines.push(...attempted.lifted);
    if (attempted.title) {
      return {
        title: attempted.title,
        titleLineIndex: tsLineIndex,
        tags: Array.from(new Set(tags)),
        liftedContextLines
      };
    }
  }

  for (let i = 0; i < cleanedLines.length; i += 1) {
    if (i === tsLineIndex) {
      continue;
    }
    const attempted = attemptLine(i);
    if (!attempted.title) {
      liftedContextLines.push(...attempted.lifted);
      continue;
    }
    tags = tags.concat(attempted.tags);
    return {
      title: attempted.title,
      titleLineIndex: i,
      tags: Array.from(new Set(tags)),
      liftedContextLines
    };
  }

  return {
    title: "(no title)",
    titleLineIndex: -1,
    tags: Array.from(new Set(tags)),
    liftedContextLines
  };
}

export function parseLog(content: string, options: ParseOptions): ParseResult {
  const lines = content.split(/\r?\n/);
  const chunks = splitEntries(lines);
  const limited = chunks.slice(0, options.maxEntries);

  const entries: ParsedLogEntry[] = limited.map((chunk, index) => {
    const levelInfo = detectLevel(chunk.text);
    const ts = detectTimestamp(chunk.text);
    const entryLines = chunk.text.split(/\r?\n/);
    const titlePick = pickTitle(entryLines, ts.raw);
    let title = titlePick.title;

    const timestampLineIndex = entryLines.findIndex((line) => !!ts.raw && line.includes(ts.raw));
    const cleanedLines = entryLines.map((line, lineIndex) => {
      if (lineIndex !== timestampLineIndex) {
        return line.trim();
      }
      return stripTimestampFromLine(line, ts.raw);
    });
    const contextLines = cleanedLines.filter((line, lineIndex) => {
      if (lineIndex !== titlePick.titleLineIndex) {
        return true;
      }
      return false;
    });
    const context = [...titlePick.liftedContextLines, ...contextLines].join("\n").trim();

    if (title === "(no title)") {
      const jsonTitle = extractTitleFromJson(contextLines);
      if (jsonTitle) {
        title = jsonTitle;
      }
    }

    const shortTitle = makeShortTitle(title, options.titleMaxLength);

    return {
      id: `entry-${index}`,
      index,
      lineStart: chunk.start + 1,
      lineEnd: chunk.end + 1,
      raw: chunk.text,
      level: levelInfo.level,
      levelConfidence: levelInfo.confidence,
      title,
      shortTitle,
      tags: titlePick.tags,
      timestamp: ts,
      context,
      blocks: classifyContent(context || chunk.text)
    };
  });

  return {
    entries,
    totalEntries: chunks.length,
    truncated: chunks.length > options.maxEntries
  };
}
