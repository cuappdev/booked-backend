import { NextFunction, Request, Response } from "express";
import { User } from "../models/User";
import { AuthConfigurationError, verifyAccessToken } from "./tokens";

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authorization = req.get("authorization");
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  let userId: string;
  try {
    ({ userId } = verifyAccessToken(match[1]));
  } catch (error) {
    if (error instanceof AuthConfigurationError) {
      next(error);
      return;
    }
    res.status(401).json({ error: "Invalid or expired access token" });
    return;
  }

  void User.findOneBy({ id: userId })
    .then((user) => {
      if (!user) {
        res.status(401).json({ error: "Invalid or expired access token" });
        return;
      }
      req.user = user;
      next();
    })
    .catch(next);
}
