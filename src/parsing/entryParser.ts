import { classifyContent } from "./contentClassifier";
import { detectLevel } from "./levelDetector";
import { detectTimestamp } from "./timestampDetector";
import { ParseOptions, ParseResult, ParsedLogEntry } from "../types/logTypes";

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

function extractTitle(entry: string): string {
  const lines = entry.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) {
    return "(empty entry)";
  }

  const jsonMessageMatch = entry.match(/"message"\s*:\s*"([^"]+)"/i);
  if (jsonMessageMatch) {
    return jsonMessageMatch[1];
  }

  for (const line of lines) {
    if (line.length > 5) {
      return line;
    }
  }

  return lines[0];
}

export function parseLog(content: string, options: ParseOptions): ParseResult {
  const lines = content.split(/\r?\n/);
  const chunks = splitEntries(lines);
  const limited = chunks.slice(0, options.maxEntries);

  const entries: ParsedLogEntry[] = limited.map((chunk, index) => {
    const levelInfo = detectLevel(chunk.text);
    const ts = detectTimestamp(chunk.text);
    const title = extractTitle(chunk.text);
    const shortTitle = makeShortTitle(title, options.titleMaxLength);

    let context = chunk.text;
    if (title && context.startsWith(title)) {
      context = context.slice(title.length).trim();
    }

    return {
      id: `entry-${index}`,
      index,
      lineStart: chunk.start + 1,
      lineEnd: chunk.end + 1,
      level: levelInfo.level,
      levelConfidence: levelInfo.confidence,
      title,
      shortTitle,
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
