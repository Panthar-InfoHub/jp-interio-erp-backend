import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import type { AuthUser } from "../middlewares/auth.js";
import { NotFoundError } from "../utils/errors.js";
import { dateFromIso, todayInIst } from "../utils/istDate.js";
import { readLeadRow, type CleanLeadRow } from "../utils/leadRow.js";
import { pageMeta, toPrismaOrderBy, toPrismaPaging } from "../utils/pagination.js";
import type { ImportLeadsInput, ListImportsQuery } from "../validators/lead.schema.js";
import { recordAudit } from "./audit.service.js";
import { refreshLeadCounters } from "./lead.service.js";

/**
 * Uploading the sales leads sheet (Module 19, DEC-343, DEC-344). The panel reads the CSV and
 * sends the rows; each row is checked here (utils/leadRow.ts):
 *   - empty rows (no name, salesperson or phone) are ignored;
 *   - bad rows go to the report (row number, serial number, message);
 *   - a new phone → a new lead (named after its first row in the file, status New);
 *   - every good row → a visit; one already recorded (same phone + date + salesperson, also
 *     twice in the same file) is skipped.
 * Everything is saved in one transaction with the upload's record and one audit row (R5, R8).
 * Sending the same rows again adds nothing (R9).
 */

const IMPORT_TX_OPTIONS = { maxWait: 10_000, timeout: 60_000 } as const;

export interface ImportProblem {
  row: number;
  serialNo: string | null;
  message: string;
  /** The row's values as sent, for "Download problem rows" (DEC-345). Older uploads lack them. */
  date?: string;
  name?: string;
  salesperson?: string;
  phone?: string;
}

const cut = (value: string) => value.slice(0, 300);

export async function importLeads(actor: AuthUser, input: ImportLeadsInput) {
  const today = todayInIst();
  const problems: ImportProblem[] = [];
  const good: CleanLeadRow[] = [];
  let ignored = 0;

  for (const raw of input.rows) {
    const result = readLeadRow(raw, today);
    if (result.kind === "ignore") ignored += 1;
    else if (result.kind === "problem") {
      problems.push({
        row: raw.row,
        serialNo: raw.serialNo?.trim() || null,
        message: result.message,
        date: cut(raw.date),
        name: cut(raw.name),
        salesperson: cut(raw.salesperson),
        phone: cut(raw.phone),
      });
    } else good.push(result.row);
  }

  // The first row of each phone in the file names a new lead (DEC-344).
  const firstByPhone = new Map<string, CleanLeadRow>();
  for (const row of good) if (!firstByPhone.has(row.phone)) firstByPhone.set(row.phone, row);
  const phones = [...firstByPhone.keys()];

  const saved = await prisma.$transaction(async (tx) => {
    const upload = await tx.leadImport.create({
      data: {
        fileName: input.fileName,
        uploadedById: actor.id,
        rowsReceived: input.rows.length,
        leadsAdded: 0,
        visitsAdded: 0,
        rowsSkipped: 0,
        rowsWithProblems: problems.length,
        problems: problems as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    // New leads for the phones not seen before.
    const before = await tx.lead.findMany({
      where: { phone: { in: phones } },
      select: { phone: true },
    });
    const known = new Set(before.map((lead) => lead.phone));
    const newPhones = phones.filter((phone) => !known.has(phone));
    const createdLeads = await tx.lead.createMany({
      data: newPhones.map((phone) => ({
        phone,
        name: firstByPhone.get(phone)!.name,
        source: "upload" as const,
        createdById: actor.id,
      })),
      skipDuplicates: true,
    });

    const leads = await tx.lead.findMany({
      where: { phone: { in: phones } },
      select: { id: true, phone: true },
    });
    const idByPhone = new Map(leads.map((lead) => [lead.phone, lead.id]));
    const newLeadIds = newPhones.flatMap((phone) => {
      const id = idByPhone.get(phone);
      return id ? [id] : [];
    });

    if (newLeadIds.length > 0) {
      await tx.leadStatusChange.createMany({
        data: newLeadIds.map((leadId) => ({
          leadId,
          fromStatus: null,
          toStatus: "new" as const,
          actorId: actor.id,
        })),
      });
    }

    // Every good row is a visit; the unique (lead, day, salesperson) skips repeats.
    const visits = await tx.leadVisit.createMany({
      data: good.map((row) => ({
        leadId: idByPhone.get(row.phone)!,
        visitedOn: dateFromIso(row.visitedOn),
        salesperson: row.salesperson,
        salespersonKey: row.salespersonKey,
        nameAsWritten: row.name,
        source: "upload" as const,
        importId: upload.id,
        rowNumber: row.row,
        createdById: actor.id,
      })),
      skipDuplicates: true,
    });

    await refreshLeadCounters(tx, [...new Set(idByPhone.values())]);

    const counts = {
      leadsAdded: createdLeads.count,
      visitsAdded: visits.count,
      rowsSkipped: good.length - visits.count,
      rowsWithProblems: problems.length,
    };
    await tx.leadImport.update({ where: { id: upload.id }, data: counts });
    await recordAudit(tx, {
      actorId: actor.id,
      action: "lead.import",
      entity: { type: "lead_import", id: upload.id },
      after: { fileName: input.fileName, rowsReceived: input.rows.length, rowsIgnored: ignored, ...counts },
    });
    return { id: upload.id, ...counts };
  }, IMPORT_TX_OPTIONS);

  return { ...(await getImport(saved.id)), rowsIgnored: ignored };
}

const importSelect = {
  id: true,
  fileName: true,
  rowsReceived: true,
  leadsAdded: true,
  visitsAdded: true,
  rowsSkipped: true,
  rowsWithProblems: true,
  createdAt: true,
  uploadedBy: { select: { id: true, name: true } },
} satisfies Prisma.LeadImportSelect;

/** The Uploads list, newest first (without the problem rows). */
export async function listImports(query: ListImportsQuery) {
  const [items, total] = await Promise.all([
    prisma.leadImport.findMany({
      select: importSelect,
      orderBy: toPrismaOrderBy(query.sort),
      ...toPrismaPaging(query.page, query.limit),
    }),
    prisma.leadImport.count(),
  ]);
  return { items, meta: pageMeta(query.page, query.limit, total) };
}

/** One upload with its problem rows. */
export async function getImport(id: string) {
  const upload = await prisma.leadImport.findUnique({
    where: { id },
    select: { ...importSelect, problems: true },
  });
  if (!upload) throw new NotFoundError("Upload not found");
  return { ...upload, problems: upload.problems as unknown as ImportProblem[] };
}
