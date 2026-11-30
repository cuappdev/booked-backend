import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginTicket, OAuth2Client, TokenPayload } from "google-auth-library";
import {
  GoogleAuthUnavailableError,
  verifyGoogleIdToken,
} from "../src/auth/googleIdToken";

const CLIENT_ID = "booked-ios-client-id";

function validPayload(overrides: Partial<TokenPayload> = {}): TokenPayload {
  return {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: "google-account-sub",
    email: "student@cornell.edu",
    email_verified: true,
    hd: "cornell.edu",
    iat: 1,
    exp: 2,
    ...overrides,
  };
}

function mockVerifiedPayload(payload: TokenPayload | undefined) {
  return vi
    .spyOn(OAuth2Client.prototype, "verifyIdToken")
    .mockImplementation(async () => new LoginTicket(undefined, payload));
}

beforeEach(() => {
  vi.stubEnv("GOOGLE_IOS_CLIENT_ID", CLIENT_ID);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("verifyGoogleIdToken", () => {
  it("verifies the token for the configured iOS audience and returns the account identity", async () => {
    const verify = mockVerifiedPayload(validPayload());

    await expect(verifyGoogleIdToken("signed-google-id-token")).resolves.toEqual({
      googleSub: "google-account-sub",
      email: "student@cornell.edu",
    });

    expect(verify).toHaveBeenCalledWith({
      idToken: "signed-google-id-token",
      audience: CLIENT_ID,
    });
  });

  it("requires the iOS client ID configuration", async () => {
    vi.stubEnv("GOOGLE_IOS_CLIENT_ID", "");

    await expect(verifyGoogleIdToken("signed-google-id-token")).rejects.toThrow(
      "GOOGLE_IOS_CLIENT_ID is not configured"
    );
  });

  it("rejects an empty ID token", async () => {
    await expect(verifyGoogleIdToken("  ")).rejects.toThrow(
      "Google ID token is required"
    );
  });

  it("rejects a token without a payload", async () => {
    mockVerifiedPayload(undefined);

    await expect(verifyGoogleIdToken("signed-google-id-token")).rejects.toThrow(
      "Google ID token has no payload"
    );
  });

  it("rejects accounts outside the Cornell hosted domain", async () => {
    mockVerifiedPayload(validPayload({ hd: "example.com" }));

    await expect(verifyGoogleIdToken("signed-google-id-token")).rejects.toThrow(
      "Google account must belong to the cornell.edu domain"
    );
  });

  it("rejects accounts whose email is not verified", async () => {
    mockVerifiedPayload(validPayload({ email_verified: false }));

    await expect(verifyGoogleIdToken("signed-google-id-token")).rejects.toThrow(
      "Google email must be verified"
    );
  });

  it("rejects a token missing the Google account subject", async () => {
    mockVerifiedPayload(validPayload({ sub: "" }));

    await expect(verifyGoogleIdToken("signed-google-id-token")).rejects.toThrow(
      "Google ID token is missing the account subject or email"
    );
  });

  it("rejects a token missing the account email", async () => {
    mockVerifiedPayload(validPayload({ email: undefined }));

    await expect(verifyGoogleIdToken("signed-google-id-token")).rejects.toThrow(
      "Google ID token is missing the account subject or email"
    );
  });

  it("rejects Google verification failures", async () => {
    const verificationError = new Error("Invalid token signature");
    vi.spyOn(OAuth2Client.prototype, "verifyIdToken").mockRejectedValue(
      verificationError
    );

    await expect(verifyGoogleIdToken("invalid-token")).rejects.toMatchObject({
      name: "InvalidGoogleIdTokenError",
      cause: verificationError,
    });
  });

  it("reports Google certificate-fetch failures as provider unavailability", async () => {
    const verificationError = new Error(
      "Failed to retrieve verification certificates: connection timed out"
    );
    vi.spyOn(OAuth2Client.prototype, "verifyIdToken").mockRejectedValue(
      verificationError
    );

    await expect(verifyGoogleIdToken("signed-google-id-token")).rejects.toMatchObject({
      name: "GoogleAuthUnavailableError",
      cause: verificationError,
    });
  });
});
