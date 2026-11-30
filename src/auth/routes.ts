import { NextFunction, Request, Response, Router } from "express";
import {
  GoogleAuthConfigurationError,
  GoogleAuthUnavailableError,
  InvalidGoogleIdTokenError,
  verifyGoogleIdToken,
} from "./googleIdToken";
import {
  AuthServiceError,
  loginWithGoogle,
  revokeRefreshTokenFamily,
  rotateRefreshToken,
} from "./service";
import { AuthConfigurationError } from "./tokens";

const handle = (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

function refreshTokenFromBody(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("refreshToken" in body)) {
    return null;
  }
  const { refreshToken } = body;
  return typeof refreshToken === "string" && refreshToken.trim() ? refreshToken : null;
}

export const authRouter = Router();

authRouter.post("/login", handle(async (req, res) => {
  const idToken = req.body?.idToken;
  if (typeof idToken !== "string" || !idToken.trim()) {
    res.status(400).json({ error: "A Google ID token is required" });
    return;
  }

  try {
    const identity = await verifyGoogleIdToken(idToken);
    res.status(200).json(await loginWithGoogle(identity));
  } catch (error) {
    if (error instanceof GoogleAuthConfigurationError) {
      res.status(500).json({ error: "Authentication is not configured" });
      return;
    }
    if (error instanceof GoogleAuthUnavailableError) {
      res.status(503).json({ error: "Authentication provider is temporarily unavailable" });
      return;
    }
    if (error instanceof InvalidGoogleIdTokenError) {
      res.status(401).json({ error: "Invalid Google ID token" });
      return;
    }
    if (error instanceof AuthServiceError) {
      res.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof AuthConfigurationError) {
      res.status(500).json({ error: "Authentication is not configured" });
      return;
    }
    throw error;
  }
}));

authRouter.post("/refresh", handle(async (req, res) => {
  const refreshToken = refreshTokenFromBody(req.body);
  if (!refreshToken) {
    res.status(400).json({ error: "A refresh token is required" });
    return;
  }

  let result;
  try {
    result = await rotateRefreshToken(refreshToken);
  } catch (error) {
    if (error instanceof AuthConfigurationError) {
      res.status(500).json({ error: "Authentication is not configured" });
      return;
    }
    throw error;
  }
  if (result.status === "invalid") {
    res.status(401).json({ error: "Invalid or expired refresh token" });
    return;
  }
  res.status(200).json(result.tokens);
}));

authRouter.post("/logout", handle(async (req, res) => {
  const refreshToken = refreshTokenFromBody(req.body);
  if (!refreshToken) {
    res.status(400).json({ error: "A refresh token is required" });
    return;
  }

  await revokeRefreshTokenFamily(refreshToken);
  res.status(204).end();
}));
