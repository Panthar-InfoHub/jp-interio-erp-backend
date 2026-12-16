import { ROLE } from "../config/roles.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { SubAdminArea } from "../generated/prisma/enums.js";
import { prisma } from "../lib/prisma.js";
import type { AuthUser } from "../middlewares/auth.js";
import { AppError, ForbiddenError, NotFoundError } from "../utils/errors.js";
import type { MakeSubAdminInput } from "../validators/user.schema.js";
import { recordAudit } from "./audit.service.js";
import { revokeAllSessions } from "./session.service.js";
import { STAFF_FIELDS } from "./user.service.js";

/**
 * Sub-Admin ↔ Admin from the panel (Module 20, DEC-347). Any Admin (`sub_admins.manage`):
 * - make-admin: an active Sub-Admin with no open tasks given to them becomes an Admin; their
 *   areas are removed and their manager cleared (Admins have none);
 * - make-sub-admin: another active Admin (never yourself) becomes a Sub-Admin with the areas
 *   picked; their manager becomes the Admin doing it, and every Zonal Head / Sub-Admin under
 *   them moves under that Admin too (task escalation follows the manager, DEC-347).
 * At least one active Admin always remains: the Admin rows are changed under one lock, so two
 * downgrades at the same moment can't both pass. The person's logins are ended in the same
 * transaction: a login token carries the role, so they log in again with the new one (DEC-347).
 */

const ROLE_KEY: Record<number, "admin" | "sub_admin"> = {
  [ROLE.ADMIN]: "admin",
  [ROLE.SUB_ADMIN]: "sub_admin",
};

/** Serializes every Admin-count change (two downgrades can't both see "2 Admins"). */
async function lockAdmins(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"users:admin_roles"}::text, 0))`;
}

/** The staff member, if they are an Admin or a Sub-Admin; else "not found" like other staff calls. */
async function loadTarget(tx: Prisma.TransactionClient, id: string) {
  const target = await tx.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      roleId: true,
      status: true,
      parentId: true,
      subAdminAreas: { select: { area: true } },
    },
  });
  // Partners and field staff are never "staff members" here; a bad id is the same answer.
  if (!target || target.roleId === ROLE.PARTNER) throw new NotFoundError("Staff member not found");
  return target;
}

function assertActive(target: { status: string }): void {
  if (target.status !== "active") {
    throw new AppError(
      "Only an active staff member can change role. Switch them back on first.",
      409,
      "USER_NOT_ACTIVE"
    );
  }
}

const label = (target: { name: string | null }) => target.name ?? "This staff member";

async function staffView(id: string) {
  const { subAdminAreas, ...user } = await prisma.user.findUniqueOrThrow({
    where: { id },
    select: STAFF_FIELDS,
  });
  return { ...user, areas: subAdminAreas.map((grant) => grant.area) };
}

/** Sub-Admin → Admin. */
export async function makeAdmin(me: AuthUser, id: string) {
  const name = await prisma.$transaction(async (tx) => {
    await lockAdmins(tx);
    const target = await loadTarget(tx, id);
    if (target.roleId !== ROLE.SUB_ADMIN) {
      throw new AppError("Only a Sub-Admin can be made an Admin.", 409, "WRONG_ROLE");
    }
    assertActive(target);

    // Admins hold no tasks (nobody gives the Admin a task, DEC-179): finish them first.
    const openTasks = await tx.task.count({
      where: { assignedToId: id, status: { in: ["open", "in_progress"] } },
    });
    if (openTasks > 0) {
      throw new AppError(
        `${label(target)} has ${openTasks} open task(s) given to them. Complete or cancel them first.`,
        409,
        "OPEN_TASKS",
        { openTasks }
      );
    }

    const areas = target.subAdminAreas.map((grant) => grant.area);
    await tx.subAdminAreaGrant.deleteMany({ where: { userId: id } });
    await tx.user.update({ where: { id }, data: { roleId: ROLE.ADMIN, parentId: null } });
    await recordAudit(tx, {
      actorId: me.id,
      action: "user.role_change",
      entity: { type: "user", id },
      before: { role: ROLE_KEY[target.roleId], areas, parentId: target.parentId },
      after: { role: "admin", areas: [], parentId: null },
    });
    await revokeAllSessions(tx, { userId: id, reason: "admin_revoked", actorId: me.id });
    return label(target);
  });

  return {
    message: `${name} is now an Admin. They need to log in again.`,
    user: await staffView(id),
  };
}

/** Admin → Sub-Admin (never yourself; at least one active Admin stays). */
export async function makeSubAdmin(me: AuthUser, id: string, input: MakeSubAdminInput) {
  if (id === me.id) throw new ForbiddenError("You can't change your own role.");
  const areas: SubAdminArea[] = input.areas;

  const { name, moved } = await prisma.$transaction(async (tx) => {
    await lockAdmins(tx);
    const target = await loadTarget(tx, id);
    if (target.roleId !== ROLE.ADMIN) {
      throw new AppError("Only an Admin can be made a Sub-Admin.", 409, "WRONG_ROLE");
    }
    assertActive(target);

    const otherActiveAdmins = await tx.user.count({
      where: { roleId: ROLE.ADMIN, status: "active", id: { not: id } },
    });
    if (otherActiveAdmins === 0) {
      throw new AppError("There must always be at least one active Admin.", 409, "LAST_ADMIN");
    }

    // Everyone who reported to this Admin (Zonal Heads, Sub-Admins) moves under me (DEC-347).
    const reports = await tx.user.findMany({
      where: { parentId: id, roleId: { in: [ROLE.SUB_ADMIN, ROLE.ZONAL_HEAD] } },
      select: { id: true },
    });
    if (reports.length > 0) {
      await tx.user.updateMany({
        where: { id: { in: reports.map((user) => user.id) } },
        data: { parentId: me.id },
      });
    }

    await tx.user.update({ where: { id }, data: { roleId: ROLE.SUB_ADMIN, parentId: me.id } });
    if (areas.length > 0) {
      await tx.subAdminAreaGrant.createMany({
        data: areas.map((area) => ({ userId: id, area, grantedById: me.id })),
      });
    }
    await recordAudit(tx, {
      actorId: me.id,
      action: "user.role_change",
      entity: { type: "user", id },
      before: { role: "admin", areas: [], parentId: target.parentId },
      after: {
        role: "sub_admin",
        areas,
        parentId: me.id,
        movedUnderActor: reports.map((user) => user.id),
      },
    });
    await revokeAllSessions(tx, { userId: id, reason: "admin_revoked", actorId: me.id });
    return { name: label(target), moved: reports.length };
  });

  return {
    message:
      moved > 0
        ? `${name} is now a Sub-Admin. They need to log in again. ${moved} staff member(s) who reported to them now report to you.`
        : `${name} is now a Sub-Admin. They need to log in again.`,
    user: await staffView(id),
  };
}
