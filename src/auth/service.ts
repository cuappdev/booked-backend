import { randomUUID } from "crypto";
import { IsNull } from "typeorm";
import { AppDataSource } from "../data-source";
import { RefreshToken } from "../models/RefreshToken";
import { User } from "../models/User";
import { GoogleIdentity } from "./googleIdToken";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  createAccessToken,
  createRefreshToken,
  hashRefreshToken,
  REFRESH_TOKEN_TTL_MS,
  AuthConfigurationError,
} from "./tokens";
import { EntityManager } from "typeorm";

export class AuthServiceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
    this.name = "AuthServiceError";
  }
}

type PublicUser = Pick<User, "id" | "netId" | "email">;

export type AuthTokens = {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  refreshToken: string;
  user: PublicUser;
};

function createAuthTokens(user: User, refreshToken: string): AuthTokens {
  return {
    accessToken: createAccessToken(user.id),
    tokenType: "Bearer",
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    refreshToken,
    user: { id: user.id, netId: user.netId, email: user.email },
  };
}

async function saveRefreshToken(
  manager: EntityManager,
  userId: string,
  familyId: string,
  rawToken: string
): Promise<void> {
  const repository = manager.getRepository(RefreshToken);
  const now = new Date();
  await repository.save(
    repository.create({
      userId,
      familyId,
      tokenHash: hashRefreshToken(rawToken),
      expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
      revokedAt: null,
    })
  );
}

function netIdFromEmail(email: string): string {
  const normalizedEmail = email.trim().toLowerCase();
  const suffix = "@cornell.edu";
  if (!normalizedEmail.endsWith(suffix)) {
    throw new AuthServiceError("A cornell.edu email address is required", 401);
  }
  const netId = normalizedEmail.slice(0, -suffix.length);
  if (!netId) {
    throw new AuthServiceError("Cornell email must include a NetID", 401);
  }
  return netId;
}

export async function loginWithGoogle(identity: GoogleIdentity): Promise<AuthTokens> {
  const email = identity.email.trim().toLowerCase();
  const netId = netIdFromEmail(email);
  const rawRefreshToken = createRefreshToken();
  const familyId = randomUUID();

  return AppDataSource.transaction(async (manager) => {
    const repository = manager.getRepository(User);
    const byGoogleSub = await repository.findOne({ where: { googleSub: identity.googleSub } });
    const byEmail = await repository.findOne({ where: { email } });

    if (byGoogleSub && byEmail && byGoogleSub.id !== byEmail.id) {
      throw new AuthServiceError("Google account is linked to a different user", 409);
    }

    const existing = byGoogleSub ?? byEmail;
    if (existing?.netId && existing.netId !== netId) {
      throw new AuthServiceError("Account NetID does not match Cornell email", 409);
    }
    if (existing?.googleSub && existing.googleSub !== identity.googleSub) {
      throw new AuthServiceError("Email is already linked to a different Google account", 409);
    }

    const byNetId = await repository.findOne({ where: { netId } });
    if (byNetId && (!existing || byNetId.id !== existing.id)) {
      throw new AuthServiceError("NetID is already associated with a different user", 409);
    }

    const user = existing ?? repository.create();
    user.googleSub = identity.googleSub;
    user.email = email;
    user.netId = netId;
    await repository.save(user);
    await saveRefreshToken(manager, user.id, familyId, rawRefreshToken);
    return createAuthTokens(user, rawRefreshToken);
  });
}

type RefreshResult =
  | { status: "success"; tokens: AuthTokens }
  | { status: "invalid" };

export async function rotateRefreshToken(rawToken: string): Promise<RefreshResult> {
  const tokenHash = hashRefreshToken(rawToken);
  const nextRawToken = createRefreshToken();

  const result = await AppDataSource.transaction(async (manager): Promise<RefreshResult> => {
    const repository = manager.getRepository(RefreshToken);
    const current = await repository.findOne({
      where: { tokenHash },
      lock: { mode: "pessimistic_write" },
    });
    if (!current) {
      return { status: "invalid" };
    }

    const now = new Date();
    if (current.revokedAt) {
      await repository.update(
        { familyId: current.familyId, revokedAt: IsNull() },
        { revokedAt: now }
      );
      return { status: "invalid" };
    }
    if (current.expiresAt <= now) {
      current.revokedAt = now;
      await repository.save(current);
      return { status: "invalid" };
    }

    const user = await manager.getRepository(User).findOneBy({ id: current.userId });
    if (!user) {
      current.revokedAt = now;
      await repository.save(current);
      return { status: "invalid" };
    }

    current.revokedAt = now;
    await repository.save(current);
    await repository.save(
      repository.create({
        userId: user.id,
        familyId: current.familyId,
        tokenHash: hashRefreshToken(nextRawToken),
        expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
        revokedAt: null,
      })
    );

    return { status: "success", tokens: createAuthTokens(user, nextRawToken) };
  });

  return result;
}

export async function revokeRefreshTokenFamily(rawToken: string): Promise<void> {
  const token = await AppDataSource.getRepository(RefreshToken).findOneBy({
    tokenHash: hashRefreshToken(rawToken),
  });
  if (!token) {
    return;
  }
  await AppDataSource.getRepository(RefreshToken).update(
    { familyId: token.familyId, revokedAt: IsNull() },
    { revokedAt: new Date() }
  );
}
