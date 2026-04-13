export type LogLevel = "critical" | "error" | "warn" | "info" | "debug" | "unknown";

export type ContentType = "json" | "xml" | "php" | "sql" | "stack" | "text";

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
  level: LogLevel;
  levelConfidence: number;
  title: string;
  shortTitle: string;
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
}

export interface WebviewOutboundMessage {
  type: "loadEntries";
  payload: ParseResult;
}

export interface WebviewInboundFilterMessage {
  type: "filter";
  payload: {
    query: string;
    level: LogLevel | "all";
  };
}

export interface WebviewInboundCopySqlMessage {
  type: "copySql";
  payload: {
    entryId: string;
    blockIndex: number;
  };
}

export interface WebviewInboundReadyMessage {
  type: "ready";
}

export type WebviewInboundMessage =
  | WebviewInboundFilterMessage
  | WebviewInboundCopySqlMessage
  | WebviewInboundReadyMessage;
