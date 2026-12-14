import { z } from "zod";
import type { RequestSchemas } from "../middlewares/validate.js";
import { LEAD_NAME_MAX, SALESPERSON_MAX } from "../utils/leadRow.js";
import { listQuery } from "../utils/pagination.js";
import { idParams, phoneSchema } from "./common.js";

/**
 * Sales leads (Module 19, DEC-343, DEC-344). The upload rows are checked one by one in the
 * service (utils/leadRow.ts), so a bad row goes to the report instead of failing the upload.
 */

export const MAX_IMPORT_ROWS = 2000;

const text = (label: string, max: number) =>
  z
    .string(`${label} is required`)
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be ${max} characters or fewer`);

/** Optional note; "" clears it. */
const note = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Note must be ${max} characters or fewer`)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional();

/** A visit day "YYYY-MM-DD" (India calendar day); not in the future is checked in the service. */
const day = (label: string) => z.iso.date(`${label} must be a date like 2026-12-05`);

const bool = (label: string) =>
  z
    .enum(["true", "false"], { message: `${label} must be true or false` })
    .transform((value) => value === "true");

const handStatuses = ["new", "contacted", "interested", "not_interested"] as const;

/** GET /api/leads */
export const listLeadsSchemas = {
  query: listQuery({
    sortFields: ["lastVisitOn", "name", "createdAt"],
    defaultSort: "-lastVisitOn",
  }).extend({
    /** Part of the name, or of the phone's digits. */
    search: z.string().trim().max(100).optional(),
    status: z
      .enum([...handStatuses, "converted"], {
        message: "status must be one of: new, contacted, interested, not_interested, converted",
      })
      .optional(),
    /** The lead's latest salesperson, exactly (from GET /leads/salespeople). */
    salesperson: z.string().trim().max(SALESPERSON_MAX).optional(),
    visitedFrom: day("visitedFrom").optional(),
    visitedTo: day("visitedTo").optional(),
    archived: bool("archived").default(false),
  }),
} satisfies RequestSchemas;
export type ListLeadsQuery = z.output<typeof listLeadsSchemas.query>;

export const leadIdSchemas = { params: idParams } satisfies RequestSchemas;

/** POST /api/leads — a lead and its first visit, typed in the panel. */
export const createLeadSchemas = {
  body: z.strictObject({
    phone: phoneSchema,
    name: text("Name", LEAD_NAME_MAX),
    visitedOn: day("visitedOn"),
    salesperson: text("Salesperson", SALESPERSON_MAX),
    note: note(1000),
  }),
} satisfies RequestSchemas;
export type CreateLeadInput = z.output<typeof createLeadSchemas.body>;

/** PATCH /api/leads/:id — name and note only; the phone never changes (DEC-344). */
export const updateLeadSchemas = {
  params: idParams,
  body: z
    .strictObject({ name: text("Name", LEAD_NAME_MAX).optional(), note: note(1000) })
    .refine((body) => body.name !== undefined || body.note !== undefined, {
      message: "Send name or note",
    }),
} satisfies RequestSchemas;
export type UpdateLeadInput = z.output<typeof updateLeadSchemas.body>;

/** POST /api/leads/:id/visits */
export const addVisitSchemas = {
  params: idParams,
  body: z.strictObject({
    visitedOn: day("visitedOn"),
    salesperson: text("Salesperson", SALESPERSON_MAX),
    note: note(1000),
  }),
} satisfies RequestSchemas;
export type AddVisitInput = z.output<typeof addVisitSchemas.body>;

/** POST /api/leads/:id/status — Converted only through Convert (DEC-344). */
export const setStatusSchemas = {
  params: idParams,
  body: z.strictObject({
    status: z.enum(handStatuses, {
      message: "status must be one of: new, contacted, interested, not_interested",
    }),
    note: note(500),
  }),
} satisfies RequestSchemas;
export type SetStatusInput = z.output<typeof setStatusSchemas.body>;

/** POST /api/leads/imports — the rows as the panel read them from the CSV (DEC-344). */
const cell = z.string().max(500, "A cell must be 500 characters or fewer");
export const importLeadsSchemas = {
  body: z.strictObject({
    fileName: text("fileName", 255),
    rows: z
      .array(
        z.strictObject({
          row: z.number().int().min(1),
          serialNo: cell.optional(),
          date: cell,
          name: cell,
          salesperson: cell,
          phone: cell,
        })
      )
      .min(1, "The file has no rows")
      .max(MAX_IMPORT_ROWS, `At most ${MAX_IMPORT_ROWS} rows per upload`),
  }),
} satisfies RequestSchemas;
export type ImportLeadsInput = z.output<typeof importLeadsSchemas.body>;

/** GET /api/leads/imports */
export const listImportsSchemas = {
  query: listQuery({ sortFields: ["createdAt"], defaultSort: "-createdAt" }),
} satisfies RequestSchemas;
export type ListImportsQuery = z.output<typeof listImportsSchemas.query>;
