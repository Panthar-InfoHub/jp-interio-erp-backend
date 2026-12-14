import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import type { AuthUser } from "../middlewares/auth.js";
import { AppError, NotFoundError, ValidationError } from "../utils/errors.js";
import { recordAudit } from "./audit.service.js";

/**
 * Convert a sales lead into a partner (Module 19, DEC-344), through Add partner (Module 5W):
 *   1. `POST /partners/onboarding` with `leadId`: the lead's phone is used (locked) and the
 *      new partner account is linked to the lead, in the account's transaction;
 *   2. "Add & verify" (`submit`): the linked lead becomes Converted, in the same transaction.
 * Converted is final. A link to a removed draft (clean-up, Remove draft) counts as no link.
 */

/** Checks the lead can start a Convert; returns its phone and the link it may replace. */
export async function prepareConvert(leadId: string, sentPhone: string | undefined) {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true,
      phone: true,
      status: true,
      archivedAt: true,
      partnerId: true,
      partner: {
        select: {
          partnerProfile: {
            select: { kycState: true, onboardingStep: true, draftRemovedAt: true },
          },
        },
      },
    },
  });
  if (!lead) throw new NotFoundError("Lead not found");
  if (lead.status === "converted") {
    throw new AppError("This lead is already converted.", 409, "LEAD_CONVERTED");
  }
  if (lead.archivedAt) {
    throw new AppError(
      "This lead is archived. Bring it back before converting it.",
      409,
      "LEAD_ARCHIVED"
    );
  }
  const draft = lead.partner?.partnerProfile;
  if (lead.partnerId && draft && !draft.draftRemovedAt) {
    throw new AppError(
      "This lead is already being added as a partner. Continue that one.",
      409,
      "LEAD_CONVERTING",
      { partnerId: lead.partnerId }
    );
  }
  if (sentPhone !== undefined && sentPhone !== lead.phone) {
    throw new ValidationError("Invalid request data", [
      { path: "body.phone", message: "The phone must be the lead's phone" },
    ]);
  }
  return { leadId: lead.id, phone: lead.phone, previousPartnerId: lead.partnerId };
}

/** Links the lead to the new partner account, inside the account's transaction. */
export async function linkLeadInTx(
  tx: Prisma.TransactionClient,
  actor: AuthUser,
  prepared: { leadId: string; previousPartnerId: string | null },
  partnerId: string
): Promise<void> {
  // Guarded on what was checked: another Convert or a status change meanwhile → refused.
  const { count } = await tx.lead.updateMany({
    where: {
      id: prepared.leadId,
      partnerId: prepared.previousPartnerId,
      status: { not: "converted" },
      archivedAt: null,
    },
    data: { partnerId },
  });
  if (count === 0) {
    throw new AppError("This lead changed meanwhile. Please refresh.", 409, "LEAD_CHANGED");
  }
  await recordAudit(tx, {
    actorId: actor.id,
    action: "lead.convert_start",
    entity: { type: "lead", id: prepared.leadId },
    before: { partnerId: prepared.previousPartnerId },
    after: { partnerId },
  });
}

/** At "Add & verify": a lead linked to this partner becomes Converted (final). */
export async function convertLinkedLeadInTx(
  tx: Prisma.TransactionClient,
  actor: AuthUser,
  partnerId: string
): Promise<void> {
  const lead = await tx.lead.findUnique({
    where: { partnerId },
    select: { id: true, status: true },
  });
  if (!lead || lead.status === "converted") return;

  const now = new Date();
  await tx.lead.update({
    where: { id: lead.id },
    data: { status: "converted", statusChangedAt: now, convertedAt: now },
  });
  await tx.leadStatusChange.create({
    data: {
      leadId: lead.id,
      fromStatus: lead.status,
      toStatus: "converted",
      note: "Added as a partner",
      actorId: actor.id,
    },
  });
  await recordAudit(tx, {
    actorId: actor.id,
    action: "lead.convert",
    entity: { type: "lead", id: lead.id },
    before: { status: lead.status },
    after: { status: "converted", partnerId, convertedAt: now },
  });
}
