import { Request, Response, NextFunction } from "express";
import * as settingsService from "../services/settings.service";
import { UpdateSettingsBody } from "../validators/settings.validator";

export async function get(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await settingsService.getSettings());
  } catch (err) {
    next(err);
  }
}

export async function update(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await settingsService.updateSettings(res.locals.body as UpdateSettingsBody));
  } catch (err) {
    next(err);
  }
}
