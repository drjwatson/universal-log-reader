import { LogLevel } from "../types/logTypes";

interface LevelMatch {
  level: LogLevel;
  confidence: number;
}

const levelMap: Array<{ level: LogLevel; aliases: string[] }> = [
  { level: "critical", aliases: ["critical", "fatal", "panic", "emergency", "alert", "crit"] },
  { level: "error", aliases: ["error", "err", "exception", "failure", "failed"] },
  { level: "warn", aliases: ["warn", "warning", "caution", "deprecated", "notice"] },
  { level: "info", aliases: ["info", "information", "message", "success", "processed"] },
  { level: "debug", aliases: ["debug", "trace", "verbose", "diagnostic", "var_dump", "print_r"] }
];

const negativeContext = ["no error", "without error", "ignoring error", "not an error"];

export function detectLevel(content: string): LevelMatch {
  const lower = content.toLowerCase();

  for (const negative of negativeContext) {
    if (lower.includes(negative)) {
      return { level: "info", confidence: 0.45 };
    }
  }

  for (const item of levelMap) {
    for (const alias of item.aliases) {
      const regex = new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}\\b`, "i");
      if (regex.test(content)) {
        const base = item.level === "critical" ? 0.96 : item.level === "error" ? 0.92 : item.level === "warn" ? 0.86 : item.level === "info" ? 0.8 : 0.74;
        return { level: item.level, confidence: base };
      }
    }
  }

  // Stack traces usually imply exception/error context even when the keyword is absent.
  if (/^#\d+\s+/m.test(content) || /stack trace/i.test(content)) {
    return { level: "error", confidence: 0.68 };
  }

  return { level: "unknown", confidence: 0 };
}
