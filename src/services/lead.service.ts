import { ROLE } from "../config/roles.js";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import type { AuthUser } from "../middlewares/auth.js";
import { AppError, NotFoundError, ValidationError } from "../utils/errors.js";
import { dateFromIso, isoFromDate, todayInIst } from "../utils/istDate.js";
import { cleanSalesperson, salespersonKey } from "../utils/leadRow.js";
import { pageMeta, toPrismaOrderBy, toPrismaPaging } from "../utils/pagination.js";
import type {
  AddVisitInput,
  CreateLeadInput,
  ListLeadsQuery,
  SetStatusInput,
  UpdateLeadInput,
} from "../validators/lead.schema.js";
import { recordAudit } from "./audit.service.js";

/**
 * Sales leads (Module 19, DEC-343, DEC-344): dealers / distributors from the sales team's sheet,
 * not yet partners. One lead per phone; each sheet row or hand entry is a visit.
 *
 * Who: Admin and every Sub-Admin see and work on leads (`leads.view`, `leads.manage`); only
 * the Admin uploads (`leads.import`, leadImport.service.ts). Leads have no zone, so there is
 * no scope filter: everyone allowed sees every lead.
 *
 * Converted only through Convert → Add partner → "Add & verify" (adminOnboarding.service.ts);
 * it is final. Nothing is ever deleted (R6): archive hides a lead.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-10" → "10 Dec 2026" (for messages). */
const dayInWords = (iso: string) =>
  `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

function assertNotFuture(day: string): void {
  if (day > todayInIst()) {
    throw new ValidationError("Invalid request data", [
      { path: "body.visitedOn", message: "The visit date can't be in the future" },
    ]);
  }
}

const listSelect = {
  id: true,
  phone: true,
  name: true,
  status: true,
  visitCount: true,
  firstVisitOn: true,
  lastVisitOn: true,
  lastSalesperson: true,
  partnerId: true,
  convertedAt: true,
  archivedAt: true,
  createdAt: true,
} satisfies Prisma.LeadSelect;

type LeadRow = Prisma.LeadGetPayload<{ select: typeof listSelect }>;

/**
 * Per lead: who the phone already belongs to ("Already a partner", DEC-344), and where a
 * Convert stands. "Converting": linked to a partner whose Add-partner draft is still open;
 * a removed draft counts as no link (Convert can start again).
 */
async function describeLeads(leads: LeadRow[]) {
  const phones = leads.map((lead) => lead.phone);
  const partnerIds = leads.flatMap((lead) => (lead.partnerId ? [lead.partnerId] : []));

  const [users, linked] = await Promise.all([
    phones.length
      ? prisma.user.findMany({
          where: { phone: { in: phones } },
          select: {
            id: true,
            phone: true,
            name: true,
            roleId: true,
            partnerProfile: { select: { businessName: true, draftRemovedAt: true } },
          },
        })
      : [],
    partnerIds.length
      ? prisma.partnerProfile.findMany({
          where: { userId: { in: partnerIds } },
          select: {
            userId: true,
            kycState: true,
            onboardingStep: true,
            draftRemovedAt: true,
            businessName: true,
            onboardingStartedAt: true,
            onboardedBy: { select: { id: true, name: true } },
            user: { select: { name: true } },
          },
        })
      : [],
  ]);

  const byPhone = new Map(users.map((user) => [user.phone, user]));
  const byPartner = new Map(linked.map((profile) => [profile.userId, profile]));

  return leads.map((lead) => {
    const user = byPhone.get(lead.phone);
    // A removed draft frees its phone (DEC-097): not "known" any more.
    const known =
      user && !(user.roleId === ROLE.PARTNER && user.partnerProfile?.draftRemovedAt)
        ? {
            kind: user.roleId === ROLE.PARTNER ? ("partner" as const) : ("staff" as const),
            id: user.id,
            name: user.name ?? user.partnerProfile?.businessName ?? null,
          }
        : null;

    const profile = lead.partnerId ? byPartner.get(lead.partnerId) : undefined;
    let conversion: {
      state: "converting" | "converted";
      partnerId: string;
      partnerName: string | null;
      /** Converting: who started Add partner and when; only they can continue it (DEC-345). */
      startedBy?: { id: string; name: string | null } | null;
      startedAt?: Date;
    } | null = null;
    if (lead.status === "converted" && lead.partnerId) {
      conversion = {
        state: "converted",
        partnerId: lead.partnerId,
        partnerName: profile?.user.name ?? profile?.businessName ?? null,
      };
    } else if (
      profile &&
      !profile.draftRemovedAt &&
      profile.kycState === "not_submitted" &&
      profile.onboardingStep !== "submitted"
    ) {
      conversion = {
        state: "converting",
        partnerId: profile.userId,
        partnerName: profile.user.name ?? null,
        startedBy: profile.onboardedBy,
        startedAt: profile.onboardingStartedAt,
      };
    }

    return {
      id: lead.id,
      phone: lead.phone,
      name: lead.name,
      status: lead.status,
      visitCount: lead.visitCount,
      firstVisitOn: isoFromDate(lead.firstVisitOn),
      lastVisitOn: isoFromDate(lead.lastVisitOn),
      lastSalesperson: lead.lastSalesperson,
      archived: lead.archivedAt !== null,
      archivedAt: lead.archivedAt,
      createdAt: lead.createdAt,
      /** The phone already belongs to a partner or staff member (DEC-344 badge). */
      knownAs: known,
      conversion,
    };
  });
}

// ---- List ----

export async function listLeads(query: ListLeadsQuery) {
  const digits = query.search?.replace(/\D/g, "") ?? "";
  const where: Prisma.LeadWhereInput = {
    archivedAt: query.archived ? { not: null } : null,
    ...(query.status && { status: query.status }),
    ...(query.salesperson && {
      lastSalesperson: { equals: cleanSalesperson(query.salesperson), mode: "insensitive" },
    }),
    ...((query.visitedFrom || query.visitedTo) && {
      lastVisitOn: {
        ...(query.visitedFrom && { gte: dateFromIso(query.visitedFrom) }),
        ...(query.visitedTo && { lte: dateFromIso(query.visitedTo) }),
      },
    }),
    ...(query.search && {
      OR: [
        { name: { contains: query.search, mode: "insensitive" } },
        ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
      ],
    }),
  };

  const [rows, total] = await Promise.all([
    prisma.lead.findMany({
      where,
      select: listSelect,
      orderBy: toPrismaOrderBy(query.sort),
      ...toPrismaPaging(query.page, query.limit),
    }),
    prisma.lead.count({ where }),
  ]);

  return { items: await describeLeads(rows), meta: pageMeta(query.page, query.limit, total) };
}

/** Every salesperson name on a lead's latest visit, A → Z (the list's filter). */
export async function listSalespeople() {
  const rows = await prisma.lead.findMany({
    where: { lastSalesperson: { not: null } },
    distinct: ["lastSalesperson"],
    select: { lastSalesperson: true },
    orderBy: { lastSalesperson: "asc" },
  });
  return rows.flatMap((row) => (row.lastSalesperson ? [row.lastSalesperson] : []));
}

// ---- One lead ----

async function loadLead(id: string) {
  const lead = await prisma.lead.findUnique({ where: { id }, select: { ...listSelect, note: true } });
  if (!lead) throw new NotFoundError("Lead not found");
  return lead;
}

export async function getLead(id: string) {
  const lead = await loadLead(id);
  const [described] = await describeLeads([lead]);
  const [visits, history] = await Promise.all([
    prisma.leadVisit.findMany({
      where: { leadId: id },
      select: {
        id: true,
        visitedOn: true,
        salesperson: true,
        nameAsWritten: true,
        note: true,
        source: true,
        rowNumber: true,
        importId: true,
        createdAt: true,
        createdBy: { select: { id: true, name: true } },
      },
      orderBy: [{ visitedOn: "desc" }, { createdAt: "desc" }],
    }),
    prisma.leadStatusChange.findMany({
      where: { leadId: id },
      select: {
        id: true,
        fromStatus: true,
        toStatus: true,
        note: true,
        createdAt: true,
        actor: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  return {
    ...described!,
    note: lead.note,
    visits: visits.map((visit) => ({ ...visit, visitedOn: isoFromDate(visit.visitedOn) })),
    statusHistory: history,
  };
}

// ---- Counters (kept in step with the visits) ----

/**
 * Recomputes visit count, first / last visit day and the latest salesperson of the given
 * leads from their visits, inside the caller's transaction.
 */
export async function refreshLeadCounters(
  tx: Prisma.TransactionClient,
  leadIds: string[]
): Promise<void> {
  if (leadIds.length === 0) return;
  await tx.$executeRaw`
    UPDATE leads AS l
    SET visit_count = v.visit_count,
        first_visit_on = v.first_visit_on,
        last_visit_on = v.last_visit_on,
        last_salesperson = v.last_salesperson,
        updated_at = NOW()
    FROM (
      SELECT lead_id,
             COUNT(*)::int AS visit_count,
             MIN(visited_on) AS first_visit_on,
             MAX(visited_on) AS last_visit_on,
             (ARRAY_AGG(salesperson ORDER BY visited_on DESC, created_at DESC))[1] AS last_salesperson
      FROM lead_visits
      WHERE lead_id = ANY(${leadIds}::uuid[])
      GROUP BY lead_id
    ) AS v
    WHERE l.id = v.lead_id`;
}

function isUniqueError(error: unknown, field: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002" &&
    JSON.stringify(error.meta ?? {}).includes(field)
  );
}

function visitExists(salesperson: string, day: string): AppError {
  return new AppError(
    `A visit by ${salesperson} on ${dayInWords(day)} is already recorded.`,
    409,
    "VISIT_EXISTS"
  );
}

// ---- Add by hand ----

/** A lead and its first visit, typed in the panel (DEC-344). A known phone → 409. */
export async function createLead(actor: AuthUser, input: CreateLeadInput) {
  assertNotFuture(input.visitedOn);
  const existing = await prisma.lead.findUnique({
    where: { phone: input.phone },
    select: { id: true, name: true },
  });
  if (existing) throw leadExists(existing);

  const salesperson = cleanSalesperson(input.salesperson);
  const id = await prisma.$transaction(async (tx) => {
    const lead = await tx.lead.create({
      data: {
        phone: input.phone,
        name: input.name,
        note: input.note ?? null,
        source: "manual",
        createdById: actor.id,
      },
      select: { id: true },
    });
    await tx.leadVisit.create({
      data: {
        leadId: lead.id,
        visitedOn: dateFromIso(input.visitedOn),
        salesperson,
        salespersonKey: salespersonKey(salesperson),
        nameAsWritten: input.name,
        source: "manual",
        createdById: actor.id,
      },
    });
    await tx.leadStatusChange.create({
      data: { leadId: lead.id, fromStatus: null, toStatus: "new", actorId: actor.id },
    });
    await refreshLeadCounters(tx, [lead.id]);
    await recordAudit(tx, {
      actorId: actor.id,
      action: "lead.create",
      entity: { type: "lead", id: lead.id },
      after: {
        phone: input.phone,
        name: input.name,
        note: input.note ?? null,
        visitedOn: input.visitedOn,
        salesperson,
        source: "manual",
      },
    });
    return lead.id;
  }).catch(async (error: unknown) => {
    // Two people adding the same phone at the same moment: the unique phone stops one.
    if (isUniqueError(error, "phone")) {
      const other = await prisma.lead.findUnique({
        where: { phone: input.phone },
        select: { id: true, name: true },
      });
      if (other) throw leadExists(other);
    }
    throw error;
  });

  return getLead(id);
}

function leadExists(lead: { id: string; name: string }): AppError {
  return new AppError(`This number is already a lead: ${lead.name}.`, 409, "LEAD_EXISTS", {
    leadId: lead.id,
    name: lead.name,
  });
}

/** Name and / or note; send only what changes. The phone never changes (DEC-344). */
export async function updateLead(actor: AuthUser, id: string, input: UpdateLeadInput) {
  const lead = await loadLead(id);
  const changes: { name?: string; note?: string | null } = {};
  if (input.name !== undefined && input.name !== lead.name) changes.name = input.name;
  if (input.note !== undefined && (input.note ?? null) !== lead.note) changes.note = input.note ?? null;
  if (Object.keys(changes).length === 0) return { changed: false, lead: await getLead(id) };

  await prisma.$transaction(async (tx) => {
    await tx.lead.update({ where: { id }, data: changes });
    await recordAudit(tx, {
      actorId: actor.id,
      action: "lead.update",
      entity: { type: "lead", id },
      before: Object.fromEntries(
        Object.keys(changes).map((key) => [key, lead[key as keyof typeof changes]])
      ),
      after: changes,
    });
  });
  return { changed: true, lead: await getLead(id) };
}

/** A visit typed in the panel. Same date + salesperson already recorded → 409 (DEC-344). */
export async function addVisit(actor: AuthUser, id: string, input: AddVisitInput) {
  const lead = await loadLead(id);
  assertNotFuture(input.visitedOn);
  const salesperson = cleanSalesperson(input.salesperson);

  await prisma
    .$transaction(async (tx) => {
      const visit = await tx.leadVisit.create({
        data: {
          leadId: id,
          visitedOn: dateFromIso(input.visitedOn),
          salesperson,
          salespersonKey: salespersonKey(salesperson),
          nameAsWritten: lead.name,
          note: input.note ?? null,
          source: "manual",
          createdById: actor.id,
        },
        select: { id: true },
      });
      await refreshLeadCounters(tx, [id]);
      await recordAudit(tx, {
        actorId: actor.id,
        action: "lead.visit_add",
        entity: { type: "lead", id },
        after: {
          visitId: visit.id,
          visitedOn: input.visitedOn,
          salesperson,
          note: input.note ?? null,
        },
      });
    })
    .catch((error: unknown) => {
      if (isUniqueError(error, "salesperson_key") || isUniqueError(error, "salespersonKey")) {
        throw visitExists(salesperson, input.visitedOn);
      }
      throw error;
    });

  return getLead(id);
}

/** Status by hand: any order except Converted, which is final (DEC-344). */
export async function setStatus(actor: AuthUser, id: string, input: SetStatusInput) {
  const lead = await loadLead(id);
  if (lead.status === "converted") {
    throw new AppError("This lead is converted; its status can't change.", 409, "LEAD_CONVERTED");
  }
  if (lead.status === input.status) return { changed: false, lead: await getLead(id) };

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // Guarded on the status read above: a Convert finishing at the same moment wins.
    const { count } = await tx.lead.updateMany({
      where: { id, status: lead.status },
      data: { status: input.status, statusChangedAt: now },
    });
    if (count === 0) {
      throw new AppError("This lead changed meanwhile. Please refresh.", 409, "LEAD_CHANGED");
    }
    await tx.leadStatusChange.create({
      data: {
        leadId: id,
        fromStatus: lead.status,
        toStatus: input.status,
        note: input.note ?? null,
        actorId: actor.id,
      },
    });
    await recordAudit(tx, {
      actorId: actor.id,
      action: "lead.status",
      entity: { type: "lead", id },
      before: { status: lead.status },
      after: { status: input.status, note: input.note ?? null },
    });
  });
  return { changed: true, lead: await getLead(id) };
}

/** Archive hides a lead; unarchive brings it back. Already so → "No change". */
export async function setArchived(actor: AuthUser, id: string, archived: boolean) {
  const lead = await loadLead(id);
  if ((lead.archivedAt !== null) === archived) return { changed: false, lead: await getLead(id) };

  await prisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id },
      data: archived
        ? { archivedAt: new Date(), archivedById: actor.id }
        : { archivedAt: null, archivedById: null },
    });
    await recordAudit(tx, {
      actorId: actor.id,
      action: archived ? "lead.archive" : "lead.unarchive",
      entity: { type: "lead", id },
      before: { archived: !archived },
      after: { archived },
    });
  });
  return { changed: true, lead: await getLead(id) };
}
