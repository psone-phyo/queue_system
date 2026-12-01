import { Schema, model } from "mongoose";

// Simple key/value store for admin-configurable settings (e.g. autoMissMinutes)
const settingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

export const SettingModel = model("Setting", settingSchema);
