import { getAuthUser } from "../middlewares/auth.js";
import type { ValidatedRequest } from "../middlewares/validate.js";
import * as adminOnboardingService from "../services/adminOnboarding.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import type {
  adminStartSchemas,
  fieldPartnerSchemas,
  staffOptionsSchemas,
} from "../validators/onboarding.schema.js";

/**
 * Partner onboarding from the web panel (Module 5W, DEC-341). The steps, drafts and one
 * onboarding use the field onboarding handlers (the same services, by `onboardedById`).
 */

/** GET /api/partners/onboarding/staff-options?zoneId= — ASMs of the zone + their SEs. */
export const staffOptions = asyncHandler<ValidatedRequest<typeof staffOptionsSchemas>>(
  async (req, res) => {
    sendSuccess(res, 200, await adminOnboardingService.listStaffOptions(req.query.zoneId));
  }
);

/** POST /api/partners/onboarding — creates the partner's account (no OTP). */
export const start = asyncHandler<ValidatedRequest<typeof adminStartSchemas>>(async (req, res) => {
  const data = await adminOnboardingService.startAdminOnboarding(getAuthUser(req), req.body);
  sendSuccess(res, 201, data, "Partner account created");
});

/** GET /api/partners/onboarding/:partnerId — the onboarding + `owner` (ASM, SE, zone). */
export const get = asyncHandler<ValidatedRequest<typeof fieldPartnerSchemas>>(async (req, res) => {
  sendSuccess(
    res,
    200,
    await adminOnboardingService.getAdminOnboarding(getAuthUser(req), req.params.partnerId)
  );
});

/** POST /api/partners/onboarding/:partnerId/submit — submitted and verified at once. */
export const submit = asyncHandler<ValidatedRequest<typeof fieldPartnerSchemas>>(
  async (req, res) => {
    const data = await adminOnboardingService.submitAdminOnboarding(
      getAuthUser(req),
      req.params.partnerId
    );
    sendSuccess(res, 200, data, "Partner added and verified");
  }
);
