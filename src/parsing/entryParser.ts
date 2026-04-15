import { classifyContent } from "./contentClassifier";
import { detectLevel } from "./levelDetector";
import { detectTimestamp } from "./timestampDetector";
import {
  LogLevel,
  ParseOptions,
  ParseResult,
  ParsedLogEntry,
  ParserType,
  SummaryChip,
  TimestampInfo
} from "../types/logTypes";

interface TitlePickResult {
  title: string;
  titleLineIndex: number;
  tags: string[];
  liftedContextLines: string[];
}

interface KnownEntryParse {
  parserType: ParserType;
  parserLabel: string;
  parserConfidence: number;
  title: string;
  level: LogLevel;
  levelConfidence: number;
  timestamp: TimestampInfo;
  context: string;
  summaryChips: SummaryChip[];
  summaryFields: Record<string, string>;
  tags: string[];
}

const apacheLikeRegex =
  /^(\S+)\s+(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+"([^"]*)"\s+(\d{3})\s+(\S+)(?:\s+"([^"]*)"\s+"([^"]*)")?/;
const laravelRegex =
  /^\[([^\]]+)\]\s+([A-Za-z0-9_.-]+)\.([A-Za-z]+):\s*(.*)$/;
const nginxErrorRegex =
  /^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})\s+\[([^\]]+)\]\s+(\d+#\d+):\s*(.*)$/;

function isLaravelStart(line: string): boolean {
  return laravelRegex.test(line.trim());
}

function isApacheLikeStart(line: string): boolean {
  return apacheLikeRegex.test(line.trim());
}

function isNginxErrorStart(line: string): boolean {
  return nginxErrorRegex.test(line.trim());
}

function detectDominantParser(lines: string[]): ParserType {
  const counts: Record<ParserType, number> = {
    "generic": 0,
    "apache-combined": 0,
    "nginx-access": 0,
    "nginx-error": 0,
    "laravel-monolog": 0
  };

  const sample = lines.slice(0, 400);
  let inspected = 0;

  for (const rawLine of sample) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    inspected += 1;
    if (isLaravelStart(line)) {
      counts["laravel-monolog"] += 1;
      continue;
    }
    if (isNginxErrorStart(line)) {
      counts["nginx-error"] += 1;
      continue;
    }
    if (isApacheLikeStart(line)) {
      const match = line.match(apacheLikeRegex);
      if (match?.[2] === "-" && match?.[3] === "-") {
        counts["nginx-access"] += 1;
      } else {
        counts["apache-combined"] += 1;
      }
      continue;
    }
  }

  if (inspected === 0) {
    return "generic";
  }

  let best: ParserType = "generic";
  let maxCount = 0;
  for (const parserType of ["apache-combined", "nginx-access", "nginx-error", "laravel-monolog"] as const) {
    if (counts[parserType] > maxCount) {
      maxCount = counts[parserType];
      best = parserType;
    }
  }

  const ratio = maxCount / inspected;
  return ratio >= 0.35 && maxCount >= 3 ? best : "generic";
}

function mapWordToLevel(raw: string): { level: LogLevel; confidence: number } {
  const value = raw.trim().toLowerCase();
  if (["emerg", "emergency", "alert", "crit", "critical", "fatal", "panic"].includes(value)) {
    return { level: "critical", confidence: 0.98 };
  }
  if (["error", "err", "exception", "fail", "failed"].includes(value)) {
    return { level: "error", confidence: 0.95 };
  }
  if (["warn", "warning", "notice"].includes(value)) {
    return { level: "warn", confidence: 0.9 };
  }
  if (["debug", "trace", "verbose"].includes(value)) {
    return { level: "debug", confidence: 0.86 };
  }
  if (["info", "information"].includes(value)) {
    return { level: "info", confidence: 0.88 };
  }
  return { level: "unknown", confidence: 0.2 };
}

function mapHttpStatusToLevel(statusCode: number): { level: LogLevel; confidence: number } {
  if (statusCode >= 500) {
    return { level: "error", confidence: 0.95 };
  }
  if (statusCode >= 400) {
    return { level: "warn", confidence: 0.9 };
  }
  if (statusCode >= 100 && statusCode < 400) {
    return { level: "info", confidence: 0.86 };
  }
  return { level: "unknown", confidence: 0.2 };
}

function extractTrailingJson(text: string): { prefix: string; json: string } | null {
  const trimmed = text.trim();
  if (!trimmed.endsWith("}")) {
    return null;
  }

  let cursor = trimmed.lastIndexOf("{");
  while (cursor >= 0) {
    const jsonCandidate = trimmed.slice(cursor).trim();
    try {
      JSON.parse(jsonCandidate);
      const prefix = trimmed.slice(0, cursor).trim();
      return { prefix, json: jsonCandidate };
    } catch {
      cursor = trimmed.lastIndexOf("{", cursor - 1);
    }
  }

  return null;
}

function parseLaravelEntry(raw: string): KnownEntryParse | null {
  const lines = raw.split(/\r?\n/);
  const firstLine = lines[0]?.trim() ?? "";
  const match = firstLine.match(laravelRegex);
  if (!match) {
    return null;
  }

  const timestamp = detectTimestamp(`[${match[1]}]`);
  const level = mapWordToLevel(match[3]);
  const channel = match[2];
  const trailingJson = extractTrailingJson(match[4] ?? "");
  let title = (trailingJson?.prefix ?? match[4] ?? "").trim();
  let correlationId = "";

  if (trailingJson?.json) {
    try {
      const parsed = JSON.parse(trailingJson.json) as Record<string, unknown>;
      const requestId = parsed.request_id;
      const correlation = parsed.correlation_id;
      if (typeof requestId === "string") {
        correlationId = requestId;
      } else if (typeof correlation === "string") {
        correlationId = correlation;
      }
    } catch {
      // Ignore correlation extraction if context JSON is malformed.
    }
  }

  const contextParts: string[] = [];
  if (trailingJson?.json) {
    contextParts.push(trailingJson.json);
  }

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line) {
      contextParts.push(line);
    }
  }

  if (!title) {
    title = contextParts[0] ?? "(no title)";
  }

  return {
    parserType: "laravel-monolog",
    parserLabel: "Laravel/Monolog",
    parserConfidence: 0.98,
    title,
    level: level.level,
    levelConfidence: level.confidence,
    timestamp,
    context: contextParts.join("\n").trim(),
    summaryChips: [
      { key: "channel", value: channel }
    ],
    summaryFields: {
      channel,
      module: channel,
      correlation: correlationId || "-",
      message: title
    },
    tags: []
  };
}

function parseApacheLikeEntry(raw: string): KnownEntryParse | null {
  const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? "";
  const match = firstLine.match(apacheLikeRegex);
  if (!match) {
    return null;
  }

  const ip = match[1];
  const ident = match[2];
  const user = match[3];
  const date = match[4];
  const request = match[5] || "";
  const status = Number(match[6]);
  const bytes = match[7];
  const referrer = match[8] || "";
  const userAgent = match[9] || "";
  const requestParts = request.split(/\s+/);
  const method = requestParts[0] || "?";
  const path = requestParts[1] || request || "(request)";
  const httpLevel = mapHttpStatusToLevel(status);

  const parserType: ParserType = ident === "-" && user === "-" ? "nginx-access" : "apache-combined";
  const parserLabel = parserType === "nginx-access" ? "Nginx Access" : "Apache Combined";

  const details = {
    bytes,
    referrer,
    userAgent,
    ident,
    user
  };

  return {
    parserType,
    parserLabel,
    parserConfidence: 0.96,
    title: `${method} ${path}`.trim(),
    level: httpLevel.level,
    levelConfidence: httpLevel.confidence,
    timestamp: detectTimestamp(`[${date}]`),
    context: JSON.stringify(details, null, 2),
    summaryChips: [
      { key: "method", value: method },
      { key: "path", value: path },
      { key: "status", value: String(status) },
      { key: "ip", value: ip }
    ],
    summaryFields: {
      method,
      path,
      status: String(status),
      latency: "-",
      clientIp: ip,
      userAgent: userAgent || "-",
      message: `${method} ${path}`.trim()
    },
    tags: []
  };
}

function parseNginxErrorEntry(raw: string): KnownEntryParse | null {
  const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? "";
  const match = firstLine.match(nginxErrorRegex);
  if (!match) {
    return null;
  }

  const date = match[1];
  const severityRaw = match[2];
  const pid = match[3];
  const message = match[4] || "";
  const level = mapWordToLevel(severityRaw);
  const requestPath = message.match(/request:\s*"([^"]+)"/i)?.[1] || "";
  const upstream = message.match(/upstream:\s*"([^"]+)"/i)?.[1] || "";
  const errno = message.match(/\(\d+:\s*[^)]+\)/)?.[0] || "";
  const title = message.split(/,\s*client:/i)[0].trim() || message;

  return {
    parserType: "nginx-error",
    parserLabel: "Nginx Error",
    parserConfidence: 0.95,
    title,
    level: level.level,
    levelConfidence: level.confidence,
    timestamp: detectTimestamp(date.replace(/\//g, "-")),
    context: raw,
    summaryChips: [
      { key: "severity", value: severityRaw },
      { key: "request", value: requestPath || "-" },
      { key: "upstream", value: upstream || "-" },
      { key: "pid", value: pid }
    ],
    summaryFields: {
      severity: severityRaw,
      module: pid,
      requestPath: requestPath || "-",
      upstream: upstream || "-",
      errno: errno || "-",
      message: title
    },
    tags: []
  };
}

function parseKnownEntry(raw: string, preferredParser: ParserType): KnownEntryParse | null {
  if (preferredParser === "laravel-monolog") {
    return parseLaravelEntry(raw) || parseNginxErrorEntry(raw) || parseApacheLikeEntry(raw);
  }
  if (preferredParser === "nginx-error") {
    return parseNginxErrorEntry(raw) || parseLaravelEntry(raw) || parseApacheLikeEntry(raw);
  }
  if (preferredParser === "apache-combined" || preferredParser === "nginx-access") {
    return parseApacheLikeEntry(raw) || parseLaravelEntry(raw) || parseNginxErrorEntry(raw);
  }

  return parseLaravelEntry(raw) || parseNginxErrorEntry(raw) || parseApacheLikeEntry(raw);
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

function splitEntryRanges(lines: string[], preferredParser: ParserType): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  let start = 0;
  let hasContent = false;

  const close = (endExclusive: number) => {
    if (endExclusive <= start) {
      return;
    }
    if (!hasContent) {
      start = endExclusive;
      return;
    }
    ranges.push({
      start,
      end: endExclusive - 1
    });
    start = endExclusive;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const prev = i > 0 ? lines[i - 1].trim() : "";

    if (isSeparator(line)) {
      close(i);
      start = i + 1;
      hasContent = false;
      continue;
    }

    const isParserBoundary =
      preferredParser === "laravel-monolog"
        ? isLaravelStart(line)
        : preferredParser === "nginx-error"
          ? isNginxErrorStart(line)
          : preferredParser === "apache-combined" || preferredParser === "nginx-access"
            ? isApacheLikeStart(line)
            : false;

    if (i > start && (isParserBoundary || isLikelyStart(line)) && !prev.endsWith(":")) {
      close(i);
      hasContent = false;
    }

    if (line.trim()) {
      hasContent = true;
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
  const preferredParser = detectDominantParser(lines);
  const ranges = splitEntryRanges(lines, preferredParser);
  const startIndex = Math.max(0, ranges.length - options.maxEntries);
  const limitedRanges = ranges.slice(startIndex);

  const entries: ParsedLogEntry[] = limitedRanges.map((range, index) => {
    const chunkText = lines.slice(range.start, range.end + 1).join("\n").trim();
    if (!chunkText) {
      return null;
    }

    const known = parseKnownEntry(chunkText, preferredParser);
    if (known) {
      const shortTitleKnown = makeShortTitle(known.title, options.titleMaxLength);
      return {
        id: `entry-${index}`,
        index,
        lineStart: range.start + 1,
        lineEnd: range.end + 1,
        raw: chunkText,
        parserType: known.parserType,
        parserLabel: known.parserLabel,
        parserConfidence: known.parserConfidence,
        level: known.level,
        levelConfidence: known.levelConfidence,
        title: known.title,
        shortTitle: shortTitleKnown,
        tags: known.tags,
        summaryChips: known.summaryChips,
        summaryFields: known.summaryFields,
        timestamp: known.timestamp,
        context: known.context,
        blocks: classifyContent(known.context || chunkText)
      };
    }

    const levelInfo = detectLevel(chunkText);
    const ts = detectTimestamp(chunkText);
    const entryLines = chunkText.split(/\r?\n/);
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
      lineStart: range.start + 1,
      lineEnd: range.end + 1,
      raw: chunkText,
      parserType: "generic",
      parserLabel: "Generic",
      parserConfidence: 0.45,
      level: levelInfo.level,
      levelConfidence: levelInfo.confidence,
      title,
      shortTitle,
      tags: titlePick.tags,
      summaryChips: [],
      summaryFields: {
        message: shortTitle
      },
      timestamp: ts,
      context,
      blocks: classifyContent(context || chunkText)
    };
  }).filter((entry): entry is ParsedLogEntry => entry !== null);

  const parserCounts = new Map<ParserType, number>();
  for (const entry of entries) {
    parserCounts.set(entry.parserType, (parserCounts.get(entry.parserType) ?? 0) + 1);
  }

  let dominantType: ParserType = preferredParser;
  let dominantCount = 0;
  for (const [parserType, count] of parserCounts) {
    if (count > dominantCount) {
      dominantType = parserType;
      dominantCount = count;
    }
  }

  const dominantEntry = entries.find((entry) => entry.parserType === dominantType);

  return {
    entries,
    totalEntries: ranges.length,
    truncated: ranges.length > options.maxEntries,
    parserType: dominantType,
    parserLabel: dominantEntry?.parserLabel ?? "Generic",
    parserConfidence: dominantEntry?.parserConfidence ?? 0.2
  };
}
