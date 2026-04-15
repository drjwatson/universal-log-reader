export type LogLevel = "critical" | "error" | "warn" | "info" | "debug" | "unknown";

export type ContentType = "json" | "xml" | "php" | "sql" | "stack" | "text";

export type ParserType =
  | "generic"
  | "apache-combined"
  | "nginx-access"
  | "nginx-error"
  | "laravel-monolog";

export interface SummaryChip {
  key: string;
  value: string;
}

export interface TimestampInfo {
  raw: string | null;
  normalized: string | null;
  display: string | null;
  format: string | null;
  confidence: number;
}

export interface ContentBlock {
  type: ContentType;
  raw: string;
  formatted: string;
}

export interface ParsedLogEntry {
  id: string;
  index: number;
  lineStart: number;
  lineEnd: number;
  raw: string;
  parserType: ParserType;
  parserLabel: string;
  parserConfidence: number;
  level: LogLevel;
  levelConfidence: number;
  title: string;
  shortTitle: string;
  tags: string[];
  summaryChips: SummaryChip[];
  summaryFields: Record<string, string>;
  timestamp: TimestampInfo;
  context: string;
  blocks: ContentBlock[];
}

export interface ParseOptions {
  titleMaxLength: number;
  maxEntries: number;
}

export interface ParseResult {
  entries: ParsedLogEntry[];
  totalEntries: number;
  truncated: boolean;
  parserType: ParserType;
  parserLabel: string;
  parserConfidence: number;
}

export interface WebviewOutboundMessage {
  type: "loadEntries";
  payload: ParseResult;
}

export interface WebviewOutboundErrorMessage {
  type: "loadError";
  payload: {
    message: string;
  };
}

export interface WebviewInboundFilterMessage {
  type: "filter";
  payload: {
    query: string;
    level: LogLevel | "all";
    parserType: ParserType | "all";
    readerMode: "curated" | "standard";
    summaryLayout: "chips" | "table";
    statusClass: "all" | "2xx" | "3xx" | "4xx" | "5xx";
    method: string;
    channel: string;
    severity: string;
    from: string;
    to: string;
  };
}

export interface WebviewInboundCopySqlMessage {
  type: "copySql";
  payload: {
    entryId: string;
    blockIndex: number;
  };
}

export interface WebviewInboundCopyEntryMessage {
  type: "copyEntry";
  payload: {
    entryId: string;
  };
}

export interface WebviewInboundOpenRangeMessage {
  type: "openRange";
  payload: {
    lineStart: number;
    lineEnd: number;
  };
}

export interface WebviewInboundOpenStandardMessage {
  type: "openStandard";
}

export interface WebviewInboundLoadPreviousMessage {
  type: "loadPrevious";
}

export interface WebviewInboundReadyMessage {
  type: "ready";
}

export type WebviewInboundMessage =
  | WebviewInboundFilterMessage
  | WebviewInboundCopySqlMessage
  | WebviewInboundCopyEntryMessage
  | WebviewInboundOpenRangeMessage
  | WebviewInboundOpenStandardMessage
  | WebviewInboundLoadPreviousMessage
  | WebviewInboundReadyMessage;
