import { Router } from "express";
import { ROLE } from "../config/roles.js";
import * as leadController from "../controllers/lead.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { requirePermission } from "../middlewares/permission.js";
import { validate } from "../middlewares/validate.js";
import {
  addVisitSchemas,
  createLeadSchemas,
  importLeadsSchemas,
  leadIdSchemas,
  listImportsSchemas,
  listLeadsSchemas,
  setStatusSchemas,
  updateLeadSchemas,
} from "../validators/lead.schema.js";

/**
 * Sales leads (Module 19, DEC-343, DEC-344), at /api/leads. The Admin and every Sub-Admin
 * (`leads.view`, `leads.manage`); the upload is Admin only (`leads.import`). Convert is
 * `POST /api/partners/onboarding` with `leadId` (adminOnboarding.routes.ts).
 */
const router = Router();

router.use(requireAuth, requireRole(ROLE.ADMIN, ROLE.SUB_ADMIN));

const view = requirePermission("leads.view");
const manage = requirePermission("leads.manage");

// Fixed paths before "/:id", so they are never read as an id.
router.get("/salespeople", view, leadController.salespeople);
router.post(
  "/imports",
  requirePermission("leads.import"),
  validate(importLeadsSchemas),
  leadController.importRows
);
router.get("/imports", view, validate(listImportsSchemas), leadController.listImports);
router.get("/imports/:id", view, validate(leadIdSchemas), leadController.getImport);

router.get("/", view, validate(listLeadsSchemas), leadController.list);
router.post("/", manage, validate(createLeadSchemas), leadController.create);
router.get("/:id", view, validate(leadIdSchemas), leadController.get);
router.patch("/:id", manage, validate(updateLeadSchemas), leadController.update);
router.post("/:id/visits", manage, validate(addVisitSchemas), leadController.addVisit);
router.post("/:id/status", manage, validate(setStatusSchemas), leadController.setStatus);
router.post("/:id/archive", manage, validate(leadIdSchemas), leadController.archive);
router.post("/:id/unarchive", manage, validate(leadIdSchemas), leadController.unarchive);

export default router;
