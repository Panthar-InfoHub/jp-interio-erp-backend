import { getAuthUser } from "../middlewares/auth.js";
import type { ValidatedRequest } from "../middlewares/validate.js";
import * as leadService from "../services/lead.service.js";
import * as leadImportService from "../services/leadImport.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import type {
  addVisitSchemas,
  createLeadSchemas,
  importLeadsSchemas,
  leadIdSchemas,
  listImportsSchemas,
  listLeadsSchemas,
  setStatusSchemas,
  updateLeadSchemas,
} from "../validators/lead.schema.js";

/** Sales leads (Module 19, DEC-343, DEC-344). */

/** GET /api/leads */
export const list = asyncHandler<ValidatedRequest<typeof listLeadsSchemas>>(async (req, res) => {
  const { items, meta } = await leadService.listLeads(req.query);
  sendSuccess(res, 200, items, undefined, meta);
});

/** GET /api/leads/salespeople */
export const salespeople = asyncHandler(async (_req, res) => {
  sendSuccess(res, 200, await leadService.listSalespeople());
});

/** GET /api/leads/:id */
export const get = asyncHandler<ValidatedRequest<typeof leadIdSchemas>>(async (req, res) => {
  sendSuccess(res, 200, await leadService.getLead(req.params.id));
});

/** POST /api/leads — a lead and its first visit, by hand. */
export const create = asyncHandler<ValidatedRequest<typeof createLeadSchemas>>(async (req, res) => {
  sendSuccess(res, 201, await leadService.createLead(getAuthUser(req), req.body), "Lead added");
});

/** PATCH /api/leads/:id — name / note. */
export const update = asyncHandler<ValidatedRequest<typeof updateLeadSchemas>>(async (req, res) => {
  const { changed, lead } = await leadService.updateLead(
    getAuthUser(req),
    req.params.id,
    req.body
  );
  sendSuccess(res, 200, lead, changed ? "Lead updated" : "No change");
});

/** POST /api/leads/:id/visits */
export const addVisit = asyncHandler<ValidatedRequest<typeof addVisitSchemas>>(async (req, res) => {
  const lead = await leadService.addVisit(getAuthUser(req), req.params.id, req.body);
  sendSuccess(res, 201, lead, "Visit added");
});

/** POST /api/leads/:id/status */
export const setStatus = asyncHandler<ValidatedRequest<typeof setStatusSchemas>>(
  async (req, res) => {
    const { changed, lead } = await leadService.setStatus(
      getAuthUser(req),
      req.params.id,
      req.body
    );
    sendSuccess(res, 200, lead, changed ? "Status changed" : "No change");
  }
);

/** POST /api/leads/:id/archive */
export const archive = asyncHandler<ValidatedRequest<typeof leadIdSchemas>>(async (req, res) => {
  const { changed, lead } = await leadService.setArchived(getAuthUser(req), req.params.id, true);
  sendSuccess(res, 200, lead, changed ? "Lead archived" : "No change");
});

/** POST /api/leads/:id/unarchive */
export const unarchive = asyncHandler<ValidatedRequest<typeof leadIdSchemas>>(async (req, res) => {
  const { changed, lead } = await leadService.setArchived(getAuthUser(req), req.params.id, false);
  sendSuccess(res, 200, lead, changed ? "Lead brought back" : "No change");
});

/** POST /api/leads/imports — the sheet's rows (Admin). */
export const importRows = asyncHandler<ValidatedRequest<typeof importLeadsSchemas>>(
  async (req, res) => {
    const result = await leadImportService.importLeads(getAuthUser(req), req.body);
    sendSuccess(
      res,
      201,
      result,
      `Upload done: ${result.leadsAdded} new leads, ${result.visitsAdded} visits, ${result.rowsSkipped} already there, ${result.rowsWithProblems} with problems`
    );
  }
);

/** GET /api/leads/imports */
export const listImports = asyncHandler<ValidatedRequest<typeof listImportsSchemas>>(
  async (req, res) => {
    const { items, meta } = await leadImportService.listImports(req.query);
    sendSuccess(res, 200, items, undefined, meta);
  }
);

/** GET /api/leads/imports/:id */
export const getImport = asyncHandler<ValidatedRequest<typeof leadIdSchemas>>(async (req, res) => {
  sendSuccess(res, 200, await leadImportService.getImport(req.params.id));
});
