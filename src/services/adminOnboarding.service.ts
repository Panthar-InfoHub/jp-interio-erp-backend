import { ROLE } from "../config/roles.js";
import { prisma } from "../lib/prisma.js";
import type { AuthUser } from "../middlewares/auth.js";
import { AppError, ValidationError } from "../utils/errors.js";
import type { AdminStartInput } from "../validators/onboarding.schema.js";
import {
  assertPhoneFree,
  createOnboardedPartner,
  getMyOnboarding,
  isPhoneUniqueError,
  phoneTaken,
} from "./fieldOnboarding.service.js";
import { approveInTx } from "./kyc.service.js";
import { convertLinkedLeadInTx, linkLeadInTx, prepareConvert } from "./leadConvert.service.js";
import { checkReadyToSubmit, getOnboarding, submitInTx } from "./onboarding.service.js";

/**
 * Partner onboarding from the web panel (Module 5W, DEC-341): the Admin or a Sub-Admin with
 * the "Partners & KYC" area adds an existing partner, with the same steps as the app.
 *
 * 1. `start`: no OTP; the staff member picks an active ASM (the partner's zone = the ASM's)
 *    and, optionally, one of that ASM's active Sales Executives. The account is created at once.
 * 2. The steps are the app's (onboarding.service.ts), open to the staff member who started it.
 * 3. `submit`: the usual checks, then submitted **and approved in one transaction**: the
 *    partner is verified at once, the points wallet opens, and the KYC queue never shows it.
 *
 * Drafts, "my unfinished onboardings" and one onboarding reuse field onboarding's functions,
 * which already work on `onboardedById`.
 */

/** Active ASMs of a zone, each with their active Sales Executives: the panel's pickers. */
export async function listStaffOptions(zoneId: string) {
  const zone = await prisma.zone.findUnique({ where: { id: zoneId }, select: { status: true } });
  if (!zone || zone.status !== "active") {
    throw new ValidationError("Invalid request data", [
      { path: "query.zoneId", message: "Pick a zone from the list" },
    ]);
  }

  const asms = await prisma.user.findMany({
    where: { roleId: ROLE.ASM, zoneId, status: "active" },
    select: {
      id: true,
      name: true,
      phone: true,
      children: {
        where: { roleId: ROLE.SALES_EXECUTIVE, status: "active" },
        select: { id: true, name: true, phone: true },
        orderBy: { name: "asc" },
      },
    },
    orderBy: { name: "asc" },
  });

  return asms.map(({ children, ...asm }) => ({ ...asm, salesExecutives: children }));
}

/** Step A: creates the partner's account (a draft at basic info), owned by the picked ASM. */
export async function startAdminOnboarding(actor: AuthUser, input: AdminStartInput) {
  // Convert (Module 19, DEC-344): the lead's phone, locked; the lead is linked below.
  const lead = input.leadId ? await prepareConvert(input.leadId, input.phone) : null;
  const phone = lead ? lead.phone : (input.phone as string);
  await assertPhoneFree(phone);

  const asm = await prisma.user.findUnique({
    where: { id: input.asmId },
    select: { roleId: true, status: true, zoneId: true },
  });
  if (!asm || asm.roleId !== ROLE.ASM || asm.status !== "active" || !asm.zoneId) {
    throw new AppError("Pick an active ASM.", 409, "ASM_NOT_ACTIVE");
  }

  const salesExecutiveId = input.salesExecutiveId ?? null;
  if (salesExecutiveId) {
    const se = await prisma.user.findUnique({
      where: { id: salesExecutiveId },
      select: { roleId: true, status: true, parentId: true },
    });
    if (
      !se ||
      se.roleId !== ROLE.SALES_EXECUTIVE ||
      se.status !== "active" ||
      se.parentId !== input.asmId
    ) {
      throw new AppError(
        "Pick an active Sales Executive of this ASM.",
        409,
        "SE_NOT_UNDER_ASM"
      );
    }
  }

  // Two staff adding the same number at the same second: the database's unique phone rule
  // stops the second one, which gets the same clear message.
  const partnerId = await createOnboardedPartner({
    actor,
    phone,
    asmId: input.asmId,
    zoneId: asm.zoneId,
    salesExecutiveId,
    via: "admin_onboarding",
    ...(lead && { afterCreate: (tx, partnerId) => linkLeadInTx(tx, actor, lead, partnerId) }),
  }).catch((error: unknown) => {
    throw isPhoneUniqueError(error) ? phoneTaken() : error;
  });

  return { partnerId, onboarding: await getOnboarding(partnerId) };
}

/**
 * One onboarding I started, plus who it belongs to (`owner`: ASM, Sales Executive, zone).
 * The onboarding object holds the zone only once basic info is saved; the panel needs it
 * before that, to show the zone locked to the ASM's on the Details step (DEC-342).
 */
export async function getAdminOnboarding(actor: AuthUser, partnerId: string) {
  const onboarding = await getMyOnboarding(actor, partnerId);
  const owner = await prisma.partnerProfile.findUniqueOrThrow({
    where: { userId: partnerId },
    select: {
      salesExecutive: { select: { id: true, name: true, phone: true } },
      user: {
        select: {
          parent: { select: { id: true, name: true, phone: true } },
          zone: { select: { id: true, name: true, code: true } },
        },
      },
    },
  });
  return {
    ...onboarding,
    owner: {
      asm: owner.user.parent,
      salesExecutive: owner.salesExecutive,
      zone: owner.user.zone,
    },
  };
}

/** Step 5: submit and approve together — the partner is verified at once (DEC-341). */
export async function submitAdminOnboarding(actor: AuthUser, partnerId: string) {
  const profile = await checkReadyToSubmit(actor, partnerId);

  await prisma.$transaction(async (tx) => {
    await submitInTx(tx, actor, profile, "admin_onboarding");
    await approveInTx(tx, actor, partnerId, {
      // The ASM was picked at the start, so there is nothing to pick now.
      currentAsmId: profile.user.parent?.id ?? null,
      pickedAsmId: null,
      via: "admin_onboarding",
    });
    // Convert (Module 19): a lead linked to this partner becomes Converted.
    await convertLinkedLeadInTx(tx, actor, partnerId);
  });

  return getOnboarding(partnerId);
}
