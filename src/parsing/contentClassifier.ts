import { ContentBlock, ContentType } from "../types/logTypes";

function classifyType(content: string): ContentType {
  const trimmed = content.trim();
  if (!trimmed) {
    return "text";
  }
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    return "json";
  }
  if (trimmed.startsWith("<") && /<\/?[A-Za-z]/.test(trimmed)) {
    return "xml";
  }
  if (/\b(stdClass Object|Array\s*\()/i.test(trimmed) || /=>/.test(trimmed)) {
    return "php";
  }
  if (/\b(select|insert|update|delete|create|drop|alter|from|where|join)\b/i.test(trimmed)) {
    return "sql";
  }
  if (/^#\d+\s+/m.test(trimmed) || /stack trace/i.test(trimmed)) {
    return "stack";
  }
  return "text";
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function prettyXml(raw: string): string {
  const normalized = raw.replace(/>\s+</g, "><");
  const tokens = normalized.split(/(?=<)|(?<=>)/g).filter(Boolean);
  let indent = 0;
  const lines: string[] = [];

  for (const token of tokens) {
    const piece = token.trim();
    if (!piece) {
      continue;
    }
    const isClose = /^<\//.test(piece);
    const isSelfClosing = /\/>$/.test(piece);
    if (isClose) {
      indent = Math.max(0, indent - 1);
    }
    lines.push(`${"  ".repeat(indent)}${piece}`);
    const isOpen = /^<[^!?/][^>]*>$/.test(piece);
    if (isOpen && !isSelfClosing) {
      indent += 1;
    }
  }

  return lines.join("\n") || raw;
}

function prettySql(raw: string): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  const keywords = [
    "SELECT",
    "FROM",
    "WHERE",
    "LEFT JOIN",
    "RIGHT JOIN",
    "INNER JOIN",
    "OUTER JOIN",
    "GROUP BY",
    "ORDER BY",
    "HAVING",
    "LIMIT",
    "INSERT INTO",
    "VALUES",
    "UPDATE",
    "SET",
    "DELETE",
    "AND",
    "OR"
  ];

  let formatted = ` ${normalized} `;
  for (const keyword of keywords) {
    const regex = new RegExp(`\\s${keyword.replace(/ /g, "\\s+")}\\s`, "gi");
    formatted = formatted.replace(regex, `\n${keyword}\n`);
  }

  return formatted.replace(/\n{2,}/g, "\n").trim();
}

function prettyPhp(raw: string): string {
  return raw
    .replace(/\(/g, "(\n")
    .replace(/\)/g, "\n)")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function classifyContent(raw: string): ContentBlock[] {
  if (!raw.trim()) {
    return [];
  }

  const type = classifyType(raw);
  let formatted = raw;

  if (type === "json") {
    formatted = prettyJson(raw);
  } else if (type === "xml") {
    formatted = prettyXml(raw);
  } else if (type === "sql") {
    formatted = prettySql(raw);
  } else if (type === "php") {
    formatted = prettyPhp(raw);
  }

  return [{ type, raw, formatted }];
}
