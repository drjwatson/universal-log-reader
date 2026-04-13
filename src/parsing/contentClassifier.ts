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

function isJsonStart(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

function isXmlStart(line: string): boolean {
  return /^\s*</.test(line.trim()) && /<\/?[A-Za-z]/.test(line);
}

function isPhpStart(line: string): boolean {
  return /\b(stdClass Object|Array\s*\(|object\()\b/i.test(line) || /=>/.test(line);
}

function isPhpContinuation(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) {
    return false;
  }
  return (
    /\b(stdClass Object|Array\s*\(|object\()\b/i.test(trimmed) ||
    /=>/.test(trimmed) ||
    /^\[[^\]]+\]\s*=>/.test(trimmed) ||
    /^[(){}]+$/.test(trimmed)
  );
}

function isSqlStart(line: string): boolean {
  return /^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|WITH)\b/i.test(line);
}

function isStackLine(line: string): boolean {
  return /^\s*#\d+\s+/.test(line) || /stack trace/i.test(line);
}

function captureBalanced(lines: string[], start: number): { text: string; end: number } {
  let i = start;
  let depth = 0;
  let started = false;
  const out: string[] = [];

  while (i < lines.length) {
    const line = lines[i];
    out.push(line);
    for (const ch of line) {
      if (ch === "{" || ch === "[") {
        depth += 1;
        started = true;
      } else if (ch === "}" || ch === "]") {
        depth = Math.max(0, depth - 1);
      }
    }
    if (started && depth === 0) {
      break;
    }
    i += 1;
  }

  return { text: out.join("\n"), end: i };
}

function capturePhp(lines: string[], start: number): { text: string; end: number } {
  let i = start;
  let parenDepth = 0;
  let braceDepth = 0;
  const out: string[] = [];

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (i > start && !trimmed && parenDepth === 0 && braceDepth === 0) {
      break;
    }
    if (i > start && isLikelyBoundary(trimmed) && parenDepth === 0 && braceDepth === 0) {
      break;
    }

    out.push(line);
    for (const ch of line) {
      if (ch === "(") {
        parenDepth += 1;
      } else if (ch === ")") {
        parenDepth = Math.max(0, parenDepth - 1);
      } else if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      }
    }

    if (i > start && parenDepth === 0 && braceDepth === 0) {
      const next = lines[i + 1]?.trim() ?? "";
      if (!next || isLikelyBoundary(next)) {
        break;
      }
      if (!isPhpContinuation(next)) {
        break;
      }
    }

    i += 1;
  }

  return { text: out.join("\n"), end: i };
}

function captureWhile(lines: string[], start: number, predicate: (line: string) => boolean): { text: string; end: number } {
  let i = start;
  const out: string[] = [];
  while (i < lines.length) {
    const line = lines[i];
    if (i > start && !predicate(line)) {
      break;
    }
    out.push(line);
    i += 1;
  }
  return { text: out.join("\n"), end: i - 1 };
}

function isLikelyBoundary(trimmed: string): boolean {
  if (!trimmed) {
    return false;
  }
  return (
    /^\[?\d{2}-[A-Za-z]{3}-\d{4}\s\d{2}:\d{2}:\d{2}/.test(trimmed) ||
    /^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}/.test(trimmed) ||
    /^Timestamp\s*::/i.test(trimmed)
  );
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

  if (/^\s*#\d+\s+/m.test(raw) || /stack trace/i.test(raw)) {
    return [{ type: "stack", raw, formatted: raw.trim() }];
  }

  const lines = raw.split(/\r?\n/);
  const blocks: ContentBlock[] = [];
  let textBuffer: string[] = [];

  const pushText = () => {
    const joined = textBuffer.join("\n").trim();
    if (joined) {
      blocks.push({ type: "text", raw: joined, formatted: joined });
    }
    textBuffer = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      textBuffer.push(line);
      continue;
    }

    if (isJsonStart(line)) {
      const captured = captureBalanced(lines, i);
      const pretty = prettyJson(captured.text);
      if (pretty !== captured.text || classifyType(captured.text) === "json") {
        pushText();
        blocks.push({ type: "json", raw: captured.text, formatted: pretty });
        i = captured.end;
        continue;
      }
    }

    if (isXmlStart(line)) {
      const captured = captureWhile(lines, i, (candidate) => candidate.trim().length > 0 && !isLikelyBoundary(candidate.trim()));
      pushText();
      blocks.push({ type: "xml", raw: captured.text, formatted: prettyXml(captured.text) });
      i = captured.end;
      continue;
    }

    if (isPhpStart(line)) {
      const captured = capturePhp(lines, i);
      pushText();
      blocks.push({ type: "php", raw: captured.text, formatted: prettyPhp(captured.text) });
      i = captured.end;
      continue;
    }

    if (isSqlStart(line)) {
      const captured = captureWhile(lines, i, (candidate) => {
        const local = candidate.trim();
        if (!local) {
          return false;
        }
        if (isLikelyBoundary(local)) {
          return false;
        }
        return !isJsonStart(local) && !isXmlStart(local);
      });
      pushText();
      blocks.push({ type: "sql", raw: captured.text, formatted: prettySql(captured.text) });
      i = captured.end;
      continue;
    }

    if (isStackLine(line)) {
      const captured = captureWhile(lines, i, (candidate) => {
        const local = candidate.trim();
        return local.length > 0 && (isStackLine(candidate) || /^\s+/.test(candidate));
      });
      pushText();
      blocks.push({ type: "stack", raw: captured.text, formatted: captured.text });
      i = captured.end;
      continue;
    }

    textBuffer.push(line);
  }

  pushText();
  return blocks;
}
