import { NextFunction, Request, Response } from "express";

type RequestBodyError = Error & {
  status?: number;
  type?: string;
};

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ error: "Not found" });
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof Error) {
    console.error("Unhandled request error:", error);
  } else {
    console.error("Unhandled request error:", String(error));
  }

  if (error && typeof error === "object") {
    const requestError = error as RequestBodyError;
    if (requestError.type === "entity.parse.failed") {
      res.status(400).json({ error: "Invalid JSON request body" });
      return;
    }
    if (requestError.type === "entity.too.large") {
      res.status(413).json({ error: "Request body too large" });
      return;
    }
  }

  res.status(500).json({ error: "Internal server error" });
}
