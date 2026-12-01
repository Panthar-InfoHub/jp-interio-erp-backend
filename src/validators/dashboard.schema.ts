import { z } from "zod";
import { DEFAULT_PERIOD, PERIODS } from "../utils/period.js";

/** `?period=today|month|all` on dashboards and leaderboards (DEC-202). Default: month. */
export const periodQuery = z
  .enum(PERIODS, { message: `period must be one of: ${PERIODS.join(", ")}` })
  .default(DEFAULT_PERIOD);

/** What the top-ASM leaderboard is ranked by (DEC-217). Default: points. */
export const ASM_RANKINGS = ["points", "scans", "newPartners"] as const;
export type AsmRanking = (typeof ASM_RANKINGS)[number];

/** Chart ranges of the scan trend (DEC-326): the last 7, 30 or 90 India days. Default: 30. */
export const TREND_DAYS = ["7", "30", "90"] as const;

/** GET /api/dashboard/scan-trend?days=7|30|90 (DEC-326). */
export const scanTrendSchemas = {
  query: z.object({
    days: z
      .enum(TREND_DAYS, { message: `days must be one of: ${TREND_DAYS.join(", ")}` })
      .default("30")
      .transform(Number),
  }),
};

/**
 * GET /api/dashboard?period=&rankAsmsBy= (Module 16; DEC-220, DEC-217). `rankAsmsBy` only
 * matters where a top-ASM leaderboard is shown (Admin, Zonal Head).
 */
export const dashboardSchemas = {
  query: z.object({
    period: periodQuery,
    rankAsmsBy: z
      .enum(ASM_RANKINGS, { message: `rankAsmsBy must be one of: ${ASM_RANKINGS.join(", ")}` })
      .default("points"),
  }),
};
