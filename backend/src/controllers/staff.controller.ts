import { Request, Response, NextFunction } from "express";
import * as staffService from "../services/staff.service";
import {
  CreateStaffBody,
  ResetStaffPasswordBody,
  SetStaffActiveBody,
  UpdateStaffBody,
} from "../validators/staff.validator";

export async function create(req: Request, res: Response, next: NextFunction) {
  try {
    const body = res.locals.body as CreateStaffBody;
    const staff = await staffService.createReceptionist(body);
    res.status(201).json(staff);
  } catch (err) {
    next(err);
  }
}

export async function list(req: Request, res: Response, next: NextFunction) {
  try {
    const staff = await staffService.listStaff();
    res.json(staff);
  } catch (err) {
    next(err);
  }
}

export async function setActive(req: Request, res: Response, next: NextFunction) {
  try {
    const { isActive } = res.locals.body as SetStaffActiveBody;
    res.json(await staffService.setStaffActive(String(req.params.id), isActive, req.staff!.id));
  } catch (err) {
    next(err);
  }
}

export async function remove(req: Request, res: Response, next: NextFunction) {
  try {
    await staffService.deleteStaff(String(req.params.id), req.staff!.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}

export async function update(req: Request, res: Response, next: NextFunction) {
  try {
    const body = res.locals.body as UpdateStaffBody;
    res.json(await staffService.updateStaff(String(req.params.id), body, req.staff!.id));
  } catch (err) {
    next(err);
  }
}

export async function resetPassword(req: Request, res: Response, next: NextFunction) {
  try {
    const { password } = res.locals.body as ResetStaffPasswordBody;
    await staffService.resetStaffPassword(String(req.params.id), password, req.staff!.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}
