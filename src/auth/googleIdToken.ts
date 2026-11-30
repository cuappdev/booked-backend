import { OAuth2Client } from "google-auth-library";

const googleClient = new OAuth2Client();

export class GoogleAuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleAuthConfigurationError";
  }
}

export class InvalidGoogleIdTokenError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "InvalidGoogleIdTokenError";
  }
}

export class GoogleAuthUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "GoogleAuthUnavailableError";
  }
}

export type GoogleIdentity = {
  googleSub: string;
  email: string;
};

function isGoogleAuthUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  if (error.message.startsWith("Failed to retrieve verification certificates:")) {
    return true;
  }

  const providerError = error as Error & {
    code?: string;
    response?: { status?: number };
  };
  return (
    ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND"].includes(
      providerError.code ?? ""
    ) ||
    providerError.response?.status === 429 ||
    (providerError.response?.status !== undefined && providerError.response.status >= 500)
  );
}

export async function verifyGoogleIdToken(idToken: string): Promise<GoogleIdentity> {
  const audience = process.env.GOOGLE_IOS_CLIENT_ID;
  if (!audience) {
    throw new GoogleAuthConfigurationError("GOOGLE_IOS_CLIENT_ID is not configured");
  }
  if (!idToken.trim()) {
    throw new InvalidGoogleIdTokenError("Google ID token is required");
  }

  let ticket;
  try {
    ticket = await googleClient.verifyIdToken({ idToken, audience });
  } catch (error) {
    if (isGoogleAuthUnavailable(error)) {
      throw new GoogleAuthUnavailableError(
        "Google token verification is temporarily unavailable",
        { cause: error }
      );
    }
    throw new InvalidGoogleIdTokenError("Google ID token verification failed", { cause: error });
  }
  const payload = ticket.getPayload();
  if (!payload) {
    throw new InvalidGoogleIdTokenError("Google ID token has no payload");
  }
  if (payload.hd !== "cornell.edu") {
    throw new InvalidGoogleIdTokenError("Google account must belong to the cornell.edu domain");
  }
  if (payload.email_verified !== true) {
    throw new InvalidGoogleIdTokenError("Google email must be verified");
  }
  if (!payload.sub || !payload.email) {
    throw new InvalidGoogleIdTokenError("Google ID token is missing the account subject or email");
  }

  return {
    googleSub: payload.sub,
    email: payload.email,
  };
}
