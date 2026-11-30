import { beforeEach, describe, expect, it, vi } from "vitest";
import { EntityManager } from "typeorm";
import { RefreshToken } from "../src/models/RefreshToken";
import { User } from "../src/models/User";

vi.mock("../src/data-source", () => ({
  AppDataSource: {
    transaction: vi.fn(),
    getRepository: vi.fn(),
  },
}));

import { AppDataSource } from "../src/data-source";
import {
  loginWithGoogle,
  revokeRefreshTokenFamily,
  rotateRefreshToken,
} from "../src/auth/service";
import { hashRefreshToken, verifyAccessToken } from "../src/auth/tokens";

describe("auth token service", () => {
  let users: User[];
  let refreshTokens: RefreshToken[];
  let userRepository: {
    findOne: ReturnType<typeof vi.fn>;
    findOneBy: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
  };
  let refreshTokenRepository: {
    findOne: ReturnType<typeof vi.fn>;
    findOneBy: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let manager: EntityManager;

  beforeEach(() => {
    vi.stubEnv("JWT_SECRET", "test-secret-with-at-least-32-characters");
    users = [];
    refreshTokens = [];
    userRepository = {
      findOne: vi.fn(async ({ where }) =>
        users.find((user) =>
          Object.entries(where).every(([key, value]) => user[key as keyof User] === value)
        ) ?? null
      ),
      findOneBy: vi.fn(async ({ id }) => users.find((user) => user.id === id) ?? null),
      create: vi.fn((values: Partial<User> = {}) => Object.assign(new User(), values)),
      save: vi.fn(async (user: User) => {
        if (!user.id) {
          user.id = `user-${users.length + 1}`;
          users.push(user);
        }
        return user;
      }),
    };
    refreshTokenRepository = {
      findOne: vi.fn(async ({ where }) =>
        refreshTokens.find((token) => token.tokenHash === where.tokenHash) ?? null
      ),
      findOneBy: vi.fn(async ({ tokenHash }) =>
        refreshTokens.find((token) => token.tokenHash === tokenHash) ?? null
      ),
      create: vi.fn((values: Partial<RefreshToken>) =>
        Object.assign(new RefreshToken(), values)
      ),
      save: vi.fn(async (token: RefreshToken) => {
        if (!token.id) {
          token.id = `refresh-${refreshTokens.length + 1}`;
          refreshTokens.push(token);
        }
        return token;
      }),
      update: vi.fn(async ({ familyId }, values: Partial<RefreshToken>) => {
        refreshTokens
          .filter((token) => token.familyId === familyId && token.revokedAt === null)
          .forEach((token) => Object.assign(token, values));
      }),
    };
    manager = {
      getRepository: vi.fn((entity) =>
        entity === User ? userRepository : refreshTokenRepository
      ),
    } as unknown as EntityManager;

    Object.defineProperty(AppDataSource, "transaction", {
      configurable: true,
      value: async (callback: (entityManager: EntityManager) => Promise<unknown>) => {
        return callback(manager);
      },
    });
    vi.mocked(AppDataSource.getRepository).mockImplementation((entity) =>
      (entity === User ? userRepository : refreshTokenRepository) as never
    );
  });

  it("creates a Cornell user and stores only a hash of the refresh token", async () => {
    const tokens = await loginWithGoogle({
      googleSub: "google-sub",
      email: "student@cornell.edu",
    });

    expect(tokens.user).toMatchObject({
      id: "user-1",
      netId: "student",
      email: "student@cornell.edu",
    });
    expect(tokens.accessToken).toBeTruthy();
    expect(verifyAccessToken(tokens.accessToken)).toEqual({ userId: "user-1" });
    expect(refreshTokens).toHaveLength(1);
    expect(refreshTokens[0].tokenHash).toBe(hashRefreshToken(tokens.refreshToken));
    expect(refreshTokens[0].tokenHash).not.toBe(tokens.refreshToken);
  });

  it("rejects a NetID already assigned to an unrelated existing user", async () => {
    const legacyUser = Object.assign(new User(), {
      id: "legacy-user",
      netId: "student",
      email: "student@gmail.com",
      googleSub: null,
    });
    users.push(legacyUser);

    await expect(
      loginWithGoogle({
        googleSub: "google-sub",
        email: "student@cornell.edu",
      })
    ).rejects.toMatchObject({
      name: "AuthServiceError",
      statusCode: 409,
      message: "NetID is already associated with a different user",
    });

    expect(users).toHaveLength(1);
    expect(refreshTokens).toHaveLength(0);
  });

  it("rejects an existing account whose NetID conflicts with its Cornell email", async () => {
    const mismatchedUser = Object.assign(new User(), {
      id: "existing-user",
      netId: "different-student",
      email: "student@cornell.edu",
      googleSub: null,
    });
    users.push(mismatchedUser);

    await expect(
      loginWithGoogle({
        googleSub: "google-sub",
        email: "student@cornell.edu",
      })
    ).rejects.toMatchObject({
      name: "AuthServiceError",
      statusCode: 409,
      message: "Account NetID does not match Cornell email",
    });

    expect(mismatchedUser.netId).toBe("different-student");
    expect(mismatchedUser.googleSub).toBeNull();
    expect(refreshTokens).toHaveLength(0);
  });

  it("fills an empty NetID on an existing account", async () => {
    const incompleteUser = Object.assign(new User(), {
      id: "existing-user",
      netId: "",
      email: "student@cornell.edu",
      googleSub: null,
    });
    users.push(incompleteUser);

    const tokens = await loginWithGoogle({
      googleSub: "google-sub",
      email: "student@cornell.edu",
    });

    expect(tokens.user).toMatchObject({
      id: "existing-user",
      netId: "student",
    });
    expect(incompleteUser.googleSub).toBe("google-sub");
    expect(refreshTokens).toHaveLength(1);
  });

  it("allows an existing account whose NetID matches its Cornell email", async () => {
    const existingUser = Object.assign(new User(), {
      id: "existing-user",
      netId: "student",
      email: "student@cornell.edu",
      googleSub: null,
    });
    users.push(existingUser);

    const tokens = await loginWithGoogle({
      googleSub: "google-sub",
      email: "student@cornell.edu",
    });

    expect(tokens.user).toMatchObject({
      id: "existing-user",
      netId: "student",
    });
    expect(existingUser.googleSub).toBe("google-sub");
    expect(refreshTokens).toHaveLength(1);
  });

  it("rotates refresh tokens and revokes the whole family when a token is reused", async () => {
    const original = await loginWithGoogle({
      googleSub: "google-sub",
      email: "student@cornell.edu",
    });

    const rotated = await rotateRefreshToken(original.refreshToken);
    expect(rotated.status).toBe("success");
    if (rotated.status !== "success") {
      return;
    }

    expect(rotated.tokens.refreshToken).not.toBe(original.refreshToken);
    expect(refreshTokens[0].revokedAt).toBeInstanceOf(Date);
    expect(refreshTokens[1].tokenHash).toBe(hashRefreshToken(rotated.tokens.refreshToken));

    await expect(rotateRefreshToken(original.refreshToken)).resolves.toEqual({
      status: "invalid",
    });
    expect(refreshTokens[1].revokedAt).toBeInstanceOf(Date);
  });

  it("revokes all active tokens in the session family on logout", async () => {
    const tokens = await loginWithGoogle({
      googleSub: "google-sub",
      email: "student@cornell.edu",
    });

    await revokeRefreshTokenFamily(tokens.refreshToken);

    expect(refreshTokens[0].revokedAt).toBeInstanceOf(Date);
    await expect(rotateRefreshToken(tokens.refreshToken)).resolves.toEqual({
      status: "invalid",
    });
  });
});
