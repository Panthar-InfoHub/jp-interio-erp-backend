import { Router } from "express";
import { ROLE } from "../config/roles.js";
import * as adminOnboardingController from "../controllers/adminOnboarding.controller.js";
import * as fieldOnboardingController from "../controllers/fieldOnboarding.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { requirePermission } from "../middlewares/permission.js";
import { validate } from "../middlewares/validate.js";
import {
  adminStartSchemas,
  fieldBasicInfoSchemas,
  fieldFirmDetailsSchemas,
  fieldKycSchemas,
  fieldPartnerSchemas,
  fieldPayoutAccountSchemas,
  staffOptionsSchemas,
} from "../validators/onboarding.schema.js";

/**
 * Partner onboarding from the web panel (Module 5W, DEC-341), at /api/partners/onboarding.
 * The Admin and a Sub-Admin with the "Partners & KYC" area (`partners.onboard`). No OTP; the
 * partner is verified at submit. A staff member only sees the onboardings they started;
 * anything else is 404. Field staff keep /api/field/onboarding.
 */
const router = Router();

router.use(
  requireAuth,
  requireRole(ROLE.ADMIN, ROLE.SUB_ADMIN),
  requirePermission("partners.onboard")
);

router.get(
  "/staff-options",
  validate(staffOptionsSchemas),
  adminOnboardingController.staffOptions
);
router.post("/", validate(adminStartSchemas), adminOnboardingController.start);
router.get("/drafts", fieldOnboardingController.listDrafts);
router.get("/:partnerId", validate(fieldPartnerSchemas), adminOnboardingController.get);
router.put(
  "/:partnerId/basic-info",
  validate(fieldBasicInfoSchemas),
  fieldOnboardingController.saveBasicInfo
);
router.put(
  "/:partnerId/firm-details",
  validate(fieldFirmDetailsSchemas),
  fieldOnboardingController.saveFirmDetails
);
router.post(
  "/:partnerId/payout-account",
  validate(fieldPayoutAccountSchemas),
  fieldOnboardingController.savePayoutAccount
);
router.put("/:partnerId/kyc", validate(fieldKycSchemas), fieldOnboardingController.saveKyc);
router.post(
  "/:partnerId/submit",
  validate(fieldPartnerSchemas),
  adminOnboardingController.submit
);

export default router;
