import { TimestampInfo } from "../types/logTypes";

interface Pattern {
  format: string;
  regex: RegExp;
  parse: (match: RegExpMatchArray) => Date | null;
  confidence: number;
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11
};

function toDisplayLocal(date: Date): string {
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function isValidDate(date: Date): boolean {
  const time = date.getTime();
  if (Number.isNaN(time)) {
    return false;
  }
  const min = new Date("1970-01-01T00:00:00.000Z").getTime();
  const max = Date.now() + 24 * 60 * 60 * 1000;
  return time >= min && time <= max;
}

function buildDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): Date | null {
  const date = new Date(Date.UTC(year, month, day, hour, minute, second));
  if (!isValidDate(date)) {
    return null;
  }
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

const patterns: Pattern[] = [
  {
    format: "iso8601",
    regex:
      /(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+\-]\d{2}:?\d{2})?)/,
    parse: (match) => {
      const value = match[1];
      const normalized = /[zZ]|[+\-]\d{2}:?\d{2}$/.test(value)
        ? value
        : `${value}Z`;
      const date = new Date(normalized);
      return isValidDate(date) ? date : null;
    },
    confidence: 0.97
  },
  {
    format: "dd-mmm-yyyy-hms",
    regex:
      /(\d{2})-([A-Za-z]{3})-(\d{4})\s(\d{2}):(\d{2}):(\d{2})(?:\s([A-Za-z]{2,4}))?/,
    parse: (match) => {
      const day = Number(match[1]);
      const month = MONTHS[match[2].toLowerCase()];
      const year = Number(match[3]);
      const hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = Number(match[6]);
      if (month === undefined) {
        return null;
      }
      return buildDate(year, month, day, hour, minute, second);
    },
    confidence: 0.92
  },
  {
    format: "timestamp-prefix-12h",
    regex:
      /Timestamp\s*::\s*(\d{4})-(\d{2})-(\d{2})\s(\d{2}):(\d{2}):(\d{2})\s([aApP][mM])/,
    parse: (match) => {
      const year = Number(match[1]);
      const month = Number(match[2]) - 1;
      const day = Number(match[3]);
      let hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = Number(match[6]);
      const ampm = match[7].toLowerCase();
      if (hour === 12) {
        hour = ampm === "am" ? 0 : 12;
      } else if (ampm === "pm") {
        hour += 12;
      }
      return buildDate(year, month, day, hour, minute, second);
    },
    confidence: 0.91
  },
  {
    format: "apache-common",
    regex:
      /\[(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})\s([+\-]\d{4})\]/,
    parse: (match) => {
      const day = Number(match[1]);
      const month = MONTHS[match[2].toLowerCase()];
      const year = Number(match[3]);
      const hour = Number(match[4]);
      const minute = Number(match[5]);
      const second = Number(match[6]);
      if (month === undefined) {
        return null;
      }
      const utcDate = buildDate(year, month, day, hour, minute, second);
      if (!utcDate) {
        return null;
      }
      const offsetRaw = match[7];
      const sign = offsetRaw.startsWith("-") ? -1 : 1;
      const offsetHours = Number(offsetRaw.slice(1, 3));
      const offsetMinutes = Number(offsetRaw.slice(3, 5));
      const offsetMs = sign * (offsetHours * 60 + offsetMinutes) * 60 * 1000;
      return new Date(utcDate.getTime() - offsetMs);
    },
    confidence: 0.9
  },
  {
    format: "unix-milliseconds",
    regex: /(^|\D)(\d{13})(?=\D|$)/,
    parse: (match) => {
      const date = new Date(Number(match[2]));
      return isValidDate(date) ? date : null;
    },
    confidence: 0.89
  },
  {
    format: "syslog",
    regex: /([A-Za-z]{3})\s+(\d{1,2})\s(\d{2}):(\d{2}):(\d{2})/,
    parse: (match) => {
      const now = new Date();
      const month = MONTHS[match[1].toLowerCase()];
      const day = Number(match[2]);
      const hour = Number(match[3]);
      const minute = Number(match[4]);
      const second = Number(match[5]);
      if (month === undefined) {
        return null;
      }
      return buildDate(now.getUTCFullYear(), month, day, hour, minute, second);
    },
    confidence: 0.75
  }
];

export function detectTimestamp(line: string): TimestampInfo {
  for (const pattern of patterns) {
    const match = line.match(pattern.regex);
    if (!match) {
      continue;
    }

    const date = pattern.parse(match);
    if (!date) {
      continue;
    }

    return {
      raw: match[1] ?? match[0],
      normalized: date.toISOString(),
      display: toDisplayLocal(date),
      format: pattern.format,
      confidence: pattern.confidence
    };
  }

  return {
    raw: null,
    normalized: null,
    display: null,
    format: null,
    confidence: 0
  };
}
