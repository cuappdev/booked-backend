import { AddressInfo } from "node:net";
import { Server } from "node:http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyGoogleIdToken: vi.fn(),
  loginWithGoogle: vi.fn(),
  rotateRefreshToken: vi.fn(),
  revokeRefreshTokenFamily: vi.fn(),
}));

vi.mock("../src/auth/googleIdToken", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/auth/googleIdToken")>();
  return { ...actual, verifyGoogleIdToken: mocks.verifyGoogleIdToken };
});

vi.mock("../src/auth/service", () => {
  class AuthServiceError extends Error {
    constructor(
      message: string,
      public readonly statusCode: number
    ) {
      super(message);
    }
  }
  return {
    AuthServiceError,
    loginWithGoogle: mocks.loginWithGoogle,
    rotateRefreshToken: mocks.rotateRefreshToken,
    revokeRefreshTokenFamily: mocks.revokeRefreshTokenFamily,
  };
});

import {
  GoogleAuthUnavailableError,
  InvalidGoogleIdTokenError,
} from "../src/auth/googleIdToken";
import { authRouter } from "../src/auth/routes";
import { AuthConfigurationError } from "../src/auth/tokens";
import { errorHandler, notFoundHandler } from "../src/errorHandler";

describe("auth routes", () => {
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    const app = express();
    app.use(express.json());
    app.use(authRouter);
    app.use(notFoundHandler);
    app.use(errorHandler);
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    vi.clearAllMocks();
  });

  it("rejects login requests without a Google ID token", async () => {
    const response = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "A Google ID token is required" });
    expect(mocks.verifyGoogleIdToken).not.toHaveBeenCalled();
  });

  it("verifies the Google token and returns app tokens", async () => {
    const identity = { googleSub: "google-sub", email: "student@cornell.edu" };
    const tokenResponse = { accessToken: "access", refreshToken: "refresh" };
    mocks.verifyGoogleIdToken.mockResolvedValue(identity);
    mocks.loginWithGoogle.mockResolvedValue(tokenResponse);

    const response = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: "google-id-token" }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(tokenResponse);
    expect(mocks.verifyGoogleIdToken).toHaveBeenCalledWith("google-id-token");
    expect(mocks.loginWithGoogle).toHaveBeenCalledWith(identity);
  });

  it("rejects invalid Google ID tokens", async () => {
    mocks.verifyGoogleIdToken.mockRejectedValue(
      new InvalidGoogleIdTokenError("invalid")
    );

    const response = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: "invalid-token" }),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Invalid Google ID token" });
    expect(mocks.loginWithGoogle).not.toHaveBeenCalled();
  });

  it("reports Google provider outages as retryable service errors", async () => {
    mocks.verifyGoogleIdToken.mockRejectedValue(
      new GoogleAuthUnavailableError("Google provider unavailable")
    );

    const response = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: "google-id-token" }),
    });

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Authentication provider is temporarily unavailable",
    });
  });

  it("reports missing JWT configuration as a server error", async () => {
    mocks.verifyGoogleIdToken.mockResolvedValue({
      googleSub: "google-sub",
      email: "student@cornell.edu",
    });
    mocks.loginWithGoogle.mockRejectedValue(
      new AuthConfigurationError("JWT_SECRET is not configured")
    );

    const response = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: "google-id-token" }),
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Authentication is not configured" });
  });

  it("rotates a valid refresh token", async () => {
    const tokenResponse = { accessToken: "new-access", refreshToken: "new-refresh" };
    mocks.rotateRefreshToken.mockResolvedValue({ status: "success", tokens: tokenResponse });

    const response = await fetch(`${baseUrl}/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: "old-refresh" }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(tokenResponse);
    expect(mocks.rotateRefreshToken).toHaveBeenCalledWith("old-refresh");
  });

  it("rejects refresh requests without a refresh token", async () => {
    const response = await fetch(`${baseUrl}/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(response.status).toBe(400);
    expect(mocks.rotateRefreshToken).not.toHaveBeenCalled();
  });

  it("rejects invalid refresh tokens", async () => {
    mocks.rotateRefreshToken.mockResolvedValue({ status: "invalid" });

    const response = await fetch(`${baseUrl}/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: "invalid-refresh" }),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Invalid or expired refresh token" });
  });

  it("reports missing JWT configuration during refresh as a server error", async () => {
    mocks.rotateRefreshToken.mockRejectedValue(
      new AuthConfigurationError("JWT_SECRET is not configured")
    );

    const response = await fetch(`${baseUrl}/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: "refresh" }),
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Authentication is not configured" });
  });

  it("revokes a refresh-token session on logout", async () => {
    mocks.revokeRefreshTokenFamily.mockResolvedValue(undefined);

    const response = await fetch(`${baseUrl}/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: "refresh" }),
    });

    expect(response.status).toBe(204);
    expect(mocks.revokeRefreshTokenFamily).toHaveBeenCalledWith("refresh");
  });

  it("returns JSON for unhandled errors and unknown routes", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.verifyGoogleIdToken.mockRejectedValue(new Error("database details"));

    const failedRequest = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: "google-id-token" }),
    });
    expect(failedRequest.status).toBe(500);
    expect(failedRequest.headers.get("content-type")).toContain("application/json");
    expect(await failedRequest.json()).toEqual({ error: "Internal server error" });
    expect(consoleError).toHaveBeenCalled();

    const missingRoute = await fetch(`${baseUrl}/does-not-exist`);
    expect(missingRoute.status).toBe(404);
    expect(missingRoute.headers.get("content-type")).toContain("application/json");
    expect(await missingRoute.json()).toEqual({ error: "Not found" });

    const invalidJson = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });
    expect(invalidJson.status).toBe(400);
    expect(invalidJson.headers.get("content-type")).toContain("application/json");
    expect(await invalidJson.json()).toEqual({ error: "Invalid JSON request body" });
  });
});
