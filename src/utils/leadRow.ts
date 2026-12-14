import { todayInIst } from "./istDate.js";
import { normalizePhone } from "./phone.js";

/**
 * Reading one row of the sales leads sheet (Module 19, DEC-343, DEC-344). Pure functions, so
 * the rules can be checked on the client's sample without a database.
 */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const pad = (value: number) => String(value).padStart(2, "0");

/** A real calendar day as "YYYY-MM-DD", or null. */
function isoDay(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * The visit date, in the 3 formats agreed (DEC-344): "05-Dec-2026" (the sheet), "05/12/2026"
 * (day first) and "2026-12-05". Not after today in India.
 */
export function parseLeadDate(
  input: string,
  today: string = todayInIst()
): { day: string } | { problem: string } {
  const text = input.trim();
  let day: string | null = null;

  let match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(text);
  if (match) {
    const month = MONTHS[match[2]!.toLowerCase()];
    day = month ? isoDay(Number(match[3]), month, Number(match[1])) : null;
  } else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text))) {
    day = isoDay(Number(match[3]), Number(match[2]), Number(match[1]));
  } else if ((match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text))) {
    day = isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
  }

  if (!text) return { problem: "Date is missing" };
  if (!day) return { problem: "Date must be like 05-Dec-2026, 05/12/2026 or 2026-12-05" };
  if (day > today) return { problem: "Date is in the future" };
  return { day };
}

/** "  Mahendra   Singh " → "Mahendra Singh" (stray spaces in the sheet, DEC-343). */
export function cleanSalesperson(input: string): string {
  return input.trim().replace(/\s+/g, " ");
}

/** The "same visit" key: lower case, single spaces (DEC-344). */
export function salespersonKey(cleaned: string): string {
  return cleaned.toLowerCase();
}

/** One row as the panel sends it (text as read from the CSV). */
export interface RawLeadRow {
  /** The row's line in the file (for the report). */
  row: number;
  serialNo?: string | undefined;
  date: string;
  name: string;
  salesperson: string;
  phone: string;
}

export interface CleanLeadRow {
  row: number;
  serialNo: string | null;
  visitedOn: string;
  name: string;
  salesperson: string;
  salespersonKey: string;
  phone: string;
}

export const LEAD_NAME_MAX = 300;
export const SALESPERSON_MAX = 100;

/**
 * Checks one row. "ignore": a row with no name, no salesperson and no phone (the sheet's empty
 * numbered rows, even with a date). "problem": a message for the report. "ok": the clean row.
 */
export function readLeadRow(
  raw: RawLeadRow,
  today: string = todayInIst()
):
  | { kind: "ignore" }
  | { kind: "problem"; message: string }
  | { kind: "ok"; row: CleanLeadRow } {
  const name = raw.name.trim();
  const salesperson = cleanSalesperson(raw.salesperson);
  const phoneText = raw.phone.trim();
  if (!name && !salesperson && !phoneText) return { kind: "ignore" };

  if (!phoneText) return { kind: "problem", message: "Phone is missing" };
  const phone = normalizePhone(phoneText);
  if (!phone) return { kind: "problem", message: "Phone must be a 10-digit mobile number" };
  if (!name) return { kind: "problem", message: "Name is missing" };
  if (name.length > LEAD_NAME_MAX) {
    return { kind: "problem", message: `Name must be ${LEAD_NAME_MAX} characters or fewer` };
  }
  if (!salesperson) return { kind: "problem", message: "Salesperson is missing" };
  if (salesperson.length > SALESPERSON_MAX) {
    return {
      kind: "problem",
      message: `Salesperson must be ${SALESPERSON_MAX} characters or fewer`,
    };
  }
  const date = parseLeadDate(raw.date, today);
  if ("problem" in date) return { kind: "problem", message: date.problem };

  return {
    kind: "ok",
    row: {
      row: raw.row,
      serialNo: raw.serialNo?.trim() || null,
      visitedOn: date.day,
      name,
      salesperson,
      salespersonKey: salespersonKey(salesperson),
      phone,
    },
  };
}
