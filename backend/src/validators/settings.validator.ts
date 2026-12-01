import { z } from "zod";

export const updateSettingsSchema = z
  .object({
    // 0 turns auto-missed off; capped at 8 hours
    autoMissMinutes: z.coerce.number().int().min(0).max(480).optional(),
    // minutes each patient ahead adds to the estimated wait
    avgServiceMinutes: z.coerce.number().int().min(1).max(240).optional(),
  })
  .refine((v) => v.autoMissMinutes !== undefined || v.avgServiceMinutes !== undefined, {
    message: "Provide at least one setting",
  });
export type UpdateSettingsBody = z.infer<typeof updateSettingsSchema>;
