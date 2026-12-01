import { SettingModel } from "../models/setting.model";
import { env } from "../config/env";

const AUTO_MISS_KEY = "autoMissMinutes";
const AVG_SERVICE_KEY = "avgServiceMinutes";

async function readNumber(key: string, fallback: number, min: number): Promise<number> {
  const doc = await SettingModel.findOne({ key }).lean();
  const value = Number(doc?.value);
  return doc && Number.isFinite(value) && value >= min ? value : fallback;
}

/** Minutes a called patient may stay un-checked-in before being marked missed. 0 = disabled. */
export function getAutoMissMinutes(): Promise<number> {
  return readNumber(AUTO_MISS_KEY, env.DEFAULT_AUTO_MISS_MINUTES, 0);
}

/** Minutes each patient ahead of you adds to the estimated wait. */
export function getAvgServiceMinutes(): Promise<number> {
  return readNumber(AVG_SERVICE_KEY, env.DEFAULT_AVG_SERVICE_MINUTES, 1);
}

export async function getSettings() {
  const [autoMissMinutes, avgServiceMinutes] = await Promise.all([
    getAutoMissMinutes(),
    getAvgServiceMinutes(),
  ]);
  return { autoMissMinutes, avgServiceMinutes };
}

export async function updateSettings(input: {
  autoMissMinutes?: number;
  avgServiceMinutes?: number;
}) {
  const entries: [string, number | undefined][] = [
    [AUTO_MISS_KEY, input.autoMissMinutes],
    [AVG_SERVICE_KEY, input.avgServiceMinutes],
  ];
  for (const [key, value] of entries) {
    if (value === undefined) continue;
    await SettingModel.updateOne({ key }, { $set: { value } }, { upsert: true });
  }
  return getSettings();
}
