import { createHash, randomBytes } from "crypto";
import jwt, { JwtPayload } from "jsonwebtoken";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const JWT_ISSUER = "booked-backend";

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new AuthConfigurationError("JWT_SECRET must be configured with at least 32 characters");
  }
  return secret;
}

export function createAccessToken(userId: string): string {
  return jwt.sign({ tokenType: "access" }, getJwtSecret(), {
    algorithm: "HS256",
    subject: userId,
    issuer: JWT_ISSUER,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

export function verifyAccessToken(token: string): { userId: string } {
  const payload = jwt.verify(token, getJwtSecret(), {
    algorithms: ["HS256"],
    issuer: JWT_ISSUER,
  });
  if (
    typeof payload === "string" ||
    payload.tokenType !== "access" ||
    typeof payload.sub !== "string"
  ) {
    throw new Error("Invalid access token");
  }
  return { userId: payload.sub };
}

export function createRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
