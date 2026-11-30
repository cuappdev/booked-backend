import { AddressInfo } from "node:net";
import { Server } from "node:http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Room } from "../src/models/Room";
import { User } from "../src/models/User";
import { createAccessToken } from "../src/auth/tokens";
import { favoritesRouter } from "../src/auth/favoritesRoutes";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
}));

vi.mock("../src/data-source", () => ({
  AppDataSource: { query: mocks.query },
}));

import { AppDataSource } from "../src/data-source";

const USER_ID = "c9d10ce2-397f-4e31-bd8b-43f0e2e7c349";
const ROOM_ID = "e0c3f4ad-7633-4f07-9a7f-7d18fb0ce5d2";

describe("favorites routes", () => {
  let server: Server;
  let baseUrl: string;
  let user: User;

  beforeEach(async () => {
    vi.stubEnv("JWT_SECRET", "test-secret-with-at-least-32-characters");
    user = Object.assign(new User(), {
      id: USER_ID,
      netId: "student",
      email: "student@cornell.edu",
    });
    vi.spyOn(User, "findOneBy").mockResolvedValue(user);

    const app = express();
    app.use(favoritesRouter);
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  function authHeaders(): Record<string, string> {
    return { Authorization: `Bearer ${createAccessToken(USER_ID)}` };
  }

  it("requires a valid access token", async () => {
    const response = await fetch(`${baseUrl}/`);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Authentication required" });
    expect(User.findOneBy).not.toHaveBeenCalled();
  });

  it("rejects invalid tokens and tokens for users that no longer exist", async () => {
    const invalidTokenResponse = await fetch(`${baseUrl}/`, {
      headers: { Authorization: "Bearer not-a-valid-token" },
    });
    expect(invalidTokenResponse.status).toBe(401);
    expect(await invalidTokenResponse.json()).toEqual({
      error: "Invalid or expired access token",
    });

    vi.mocked(User.findOneBy).mockResolvedValue(null);
    const deletedUserResponse = await fetch(`${baseUrl}/`, { headers: authHeaders() });
    expect(deletedUserResponse.status).toBe(401);
    expect(await deletedUserResponse.json()).toEqual({
      error: "Invalid or expired access token",
    });
  });

  it("returns the authenticated user's favorites", async () => {
    const rooms = [Object.assign(new Room(), { id: ROOM_ID, title: "Study Room" })];
    const queryBuilder = {
      innerJoin: vi.fn(),
      leftJoinAndSelect: vi.fn(),
      orderBy: vi.fn(),
      addOrderBy: vi.fn(),
      getMany: vi.fn().mockResolvedValue(rooms),
    };
    queryBuilder.innerJoin.mockReturnValue(queryBuilder);
    queryBuilder.leftJoinAndSelect.mockReturnValue(queryBuilder);
    queryBuilder.orderBy.mockReturnValue(queryBuilder);
    queryBuilder.addOrderBy.mockReturnValue(queryBuilder);
    vi.spyOn(Room, "createQueryBuilder").mockReturnValue(queryBuilder as never);

    const response = await fetch(`${baseUrl}/`, { headers: authHeaders() });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject([{ id: ROOM_ID, title: "Study Room" }]);
    expect(queryBuilder.innerJoin).toHaveBeenCalledWith(
      "room.favoritedBy",
      "user",
      "user.id = :userId",
      { userId: USER_ID }
    );
    expect(queryBuilder.leftJoinAndSelect).toHaveBeenCalledWith("room.library", "library");
  });

  it("adds a favorite idempotently", async () => {
    vi.spyOn(Room, "findOneBy").mockResolvedValue(
      Object.assign(new Room(), { id: ROOM_ID })
    );
    mocks.query.mockResolvedValue([]);

    const response = await fetch(`${baseUrl}/${ROOM_ID}`, {
      method: "POST",
      headers: authHeaders(),
    });

    expect(response.status).toBe(204);
    expect(AppDataSource.query).toHaveBeenCalledWith(
      expect.stringContaining("ON CONFLICT"),
      [USER_ID, ROOM_ID]
    );
  });

  it("returns 404 when favoriting a room that does not exist", async () => {
    vi.spyOn(Room, "findOneBy").mockResolvedValue(null);

    const response = await fetch(`${baseUrl}/${ROOM_ID}`, {
      method: "POST",
      headers: authHeaders(),
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Room not found" });
    expect(AppDataSource.query).not.toHaveBeenCalled();
  });

  it("removes a favorite", async () => {
    mocks.query.mockResolvedValue([]);

    const response = await fetch(`${baseUrl}/${ROOM_ID}`, {
      method: "DELETE",
      headers: authHeaders(),
    });

    expect(response.status).toBe(204);
    expect(AppDataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM "user_favorites_rooms"'),
      [USER_ID, ROOM_ID]
    );
  });
});
