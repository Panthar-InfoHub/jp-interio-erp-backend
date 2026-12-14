import type { PermissionScope } from "../generated/prisma/enums.js";
import { CAPABILITIES, CAPABILITY_KEYS, type Capability } from "./capabilities.js";
import { ROLE, type RoleId } from "./roles.js";

/**
 * Who may do which action, and on whose records — docs/Permission Matrix.md (DEC-044).
 * `npm run db:seed` makes the `permissions` table match this file exactly: it adds,
 * updates and deletes rows, each with an audit row (DEC-049). To change a permission,
 * edit this file and run the seed again (DEC-043).
 *
 * Scopes: "full" = everything, "scoped" = own zone, "own" = own/assigned records
 * (for an ASM also their Sales Executives' records).
 *
 * Boxes still waiting on a doubt have NO entry, so they are refused until decided:
 * D15.1 (field staff raise tickets), D17.2 (reverse scan).
 * Requests (Module 11): Admin, Sub-Admin and Zonal Head view only (DEC-164); the ASM
 * handles and assigns / takes back (D11.11 → DEC-160); no `leads.*` actions (DEC-157).
 * Answered: D4.2 → ASM row below (DEC-056); D4.8 → "no", so no Sub-Admin staff rows (DEC-058);
 * D4.5 → across zones is Admin only (DEC-057): no extra row, the services enforce it (a
 * Zonal Head's "scoped" transfer only finds people in their own zone).
 */
type RoleMatrix = Partial<Record<Capability, PermissionScope>>;

/** Admin: every management action (G1). Not the field/partner actions. */
const ADMIN: RoleMatrix = {
  "settings.manage": "full",
  "sub_admins.manage": "full",
  "audit.view": "full",
  "zones.manage": "full",
  "users.view": "full",
  "users.pick": "full",
  "users.create": "full",
  "users.edit": "full",
  "users.transfer": "full",
  "users.deactivate": "full",
  "sales_exec.create": "full",
  "sales_exec.transfer": "full",
  "sales_exec.deactivate": "full",
  "partners.view": "full",
  "partners.onboard": "full",
  "partners.edit": "full",
  "partners.transfer": "full",
  "partners.suspend": "full",
  "partners.payout_accounts": "full",
  "partners.remove_draft": "full",
  "kyc.verify": "full",
  "products.manage": "full",
  "catalog.view": "full",
  "qr.view": "full",
  "qr.generate": "full",
  "qr.export": "full",
  "qr.void": "full",
  "scans.view": "full",
  "ledger.view": "full",
  "ledger.adjust": "full",
  "reports.points_liability": "full",
  "payouts.view": "full",
  "payouts.approve": "full",
  "payouts.mark_paid": "full",
  "requests.view": "full",
  "tasks.assign": "full",
  "tasks.view": "full",
  "notifications.manage": "full",
  "tickets.handle": "full",
  "dashboard.view": "full",
  "reports.view": "full",
  "fraud.review": "full",
  "leads.view": "full",
  "leads.manage": "full",
  "leads.import": "full",
};

/**
 * Sub-Admin: "full" for every action that any area unlocks, built from `capabilities.ts`
 * so the two files can never disagree. Whether a given Sub-Admin holds the area is
 * checked in code at request time (sub_admin_areas).
 */
const SUB_ADMIN: RoleMatrix = {
  ...Object.fromEntries(
    CAPABILITY_KEYS.filter((key) => CAPABILITIES[key].subAdmin !== "never").map((key) => [
      key,
      "full",
    ])
  ),
  // Only their own tasks (DEC-175).
  "tasks.complete": "own",
};

/** Zonal Head: their one zone. */
const ZONAL_HEAD: RoleMatrix = {
  "users.view": "scoped",
  "users.create": "scoped",
  "users.edit": "scoped",
  "users.transfer": "scoped",
  "sales_exec.create": "scoped",
  "sales_exec.transfer": "scoped",
  "sales_exec.deactivate": "scoped",
  "partners.view": "scoped",
  "partners.edit": "scoped",
  "partners.transfer": "scoped",
  "partners.payout_accounts": "scoped",
  "kyc.verify": "scoped",
  "catalog.view": "full",
  "scans.view": "scoped",
  "ledger.view": "scoped",
  "payouts.view": "scoped",
  "payouts.approve": "scoped",
  "payouts.mark_paid": "scoped",
  "requests.view": "scoped",
  "tasks.assign": "scoped",
  "tasks.view": "scoped",
  "tasks.complete": "own",
  "dashboard.view": "scoped",
  "reports.view": "scoped",
};

/** ASM: own records plus their Sales Executives' records ("Team"). */
const ASM: RoleMatrix = {
  "users.view": "own",
  "sales_exec.create": "own",
  // D4.2 → DEC-056: an ASM can switch their own Sales Executives off and on.
  "sales_exec.deactivate": "own",
  "team.assign_partners": "own",
  "partners.view": "own",
  "partners.onboard": "own",
  "partners.edit": "own",
  "partners.payout_accounts": "own",
  "catalog.view": "full",
  "scans.view": "own",
  "ledger.view": "own",
  "payouts.view": "own",
  "requests.view": "own",
  "requests.handle": "own",
  "requests.delegate": "own",
  "tasks.assign": "own",
  "tasks.view": "own",
  "tasks.complete": "own",
  // Dashboard only, no reports (DEC-200).
  "dashboard.view": "own",
};

/** Sales Executive: only records assigned to them or created by them. */
const SALES_EXECUTIVE: RoleMatrix = {
  "partners.view": "own",
  "partners.onboard": "own",
  "partners.edit": "own",
  "partners.payout_accounts": "own",
  "catalog.view": "full",
  "scans.view": "own",
  "ledger.view": "own",
  "payouts.view": "own",
  "requests.view": "own",
  "requests.handle": "own",
  "tasks.view": "own",
  "tasks.complete": "own",
  // Dashboard only, no reports (DEC-200).
  "dashboard.view": "own",
};

/** Partner: only themselves. */
const PARTNER: RoleMatrix = {
  "partner.self": "own",
  "catalog.view": "full",
  "scans.create": "own",
  "wallet.self": "own",
  "payouts.request": "own",
  "requests.create": "own",
  "requests.view": "own",
  "tickets.create": "own",
};

export const PERMISSION_MATRIX: Record<RoleId, RoleMatrix> = {
  [ROLE.ADMIN]: ADMIN,
  [ROLE.SUB_ADMIN]: SUB_ADMIN,
  [ROLE.ZONAL_HEAD]: ZONAL_HEAD,
  [ROLE.ASM]: ASM,
  [ROLE.SALES_EXECUTIVE]: SALES_EXECUTIVE,
  [ROLE.PARTNER]: PARTNER,
};

export interface PermissionRow {
  roleId: RoleId;
  capability: Capability;
  scope: PermissionScope;
}

/**
 * Sub-Admin actions the Admin deliberately does NOT get, as an exception to rule G1.
 * "Complete my own task": nobody can give the Admin a task, and it is not a management
 * action (DEC-179).
 */
const NOT_FOR_ADMIN: readonly Capability[] = ["tasks.complete"];

/**
 * The matrix as table rows. Throws if the matrix breaks rule G1 (the Admin must have
 * every action a Sub-Admin area unlocks, except `NOT_FOR_ADMIN`), so a mistake stops the
 * seed before saving.
 */
export function getPermissionRows(): PermissionRow[] {
  const missingForAdmin = CAPABILITY_KEYS.filter(
    (key) => SUB_ADMIN[key] && !ADMIN[key] && !NOT_FOR_ADMIN.includes(key)
  );
  if (missingForAdmin.length > 0) {
    throw new Error(
      `Permission matrix: the Admin is missing Sub-Admin actions (rule G1): ${missingForAdmin.join(", ")}`
    );
  }

  const rows: PermissionRow[] = [];
  for (const [roleId, matrix] of Object.entries(PERMISSION_MATRIX)) {
    for (const capability of CAPABILITY_KEYS) {
      const scope = matrix[capability];
      if (scope) rows.push({ roleId: Number(roleId) as RoleId, capability, scope });
    }
  }
  return rows;
}
