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
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours24 = date.getHours();
  const hour12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const hour = String(hour12).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  const second = String(date.getSeconds()).padStart(2, "0");
  const meridian = hours24 >= 12 ? "PM" : "AM";
  return `${year}-${month}-${day} ${hour}:${minute}:${second} ${meridian}`;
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

function buildDateUtc(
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

function buildDateLocal(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): Date | null {
  const date = new Date(year, month, day, hour, minute, second);
  if (!isValidDate(date)) {
    return null;
  }
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

const patterns: Pattern[] = [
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
      return buildDateLocal(year, month, day, hour, minute, second);
    },
    confidence: 0.94
  },
  {
    format: "iso8601",
    regex:
      /(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+\-]\d{2}:?\d{2})?)/,
    parse: (match) => {
      const value = match[1];
      if (/[zZ]|[+\-]\d{2}:?\d{2}$/.test(value)) {
        const date = new Date(value);
        return isValidDate(date) ? date : null;
      }

      const local = value.match(
        /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2}):(\d{2})/
      );
      if (!local) {
        return null;
      }

      return buildDateLocal(
        Number(local[1]),
        Number(local[2]) - 1,
        Number(local[3]),
        Number(local[4]),
        Number(local[5]),
        Number(local[6])
      );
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
      const zone = (match[7] || "").toUpperCase();
      if (month === undefined) {
        return null;
      }
      if (zone === "UTC" || zone === "GMT" || zone === "Z") {
        return buildDateUtc(year, month, day, hour, minute, second);
      }
      return buildDateLocal(year, month, day, hour, minute, second);
    },
    confidence: 0.92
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
      const utcDate = buildDateUtc(year, month, day, hour, minute, second);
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
    regex: /(\d{13})(?=\D|$)/,
    parse: (match) => {
      const date = new Date(Number(match[1]));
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
      return buildDateLocal(now.getFullYear(), month, day, hour, minute, second);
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
      raw: match[0].trim(),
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
