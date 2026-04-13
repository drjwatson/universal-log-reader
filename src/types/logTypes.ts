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
  raw: string;
  level: LogLevel;
  levelConfidence: number;
  title: string;
  shortTitle: string;
  tags: string[];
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

export interface WebviewInboundReadyMessage {
  type: "ready";
}

export type WebviewInboundMessage =
  | WebviewInboundFilterMessage
  | WebviewInboundCopySqlMessage
  | WebviewInboundCopyEntryMessage
  | WebviewInboundOpenRangeMessage
  | WebviewInboundReadyMessage;
