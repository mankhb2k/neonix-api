import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { Request, Response } from "express";
import { ApiError } from "../common/api-error";
import { FEEDBACK_LIMITS } from "./feedback.files";
import { FeedbackLimiter } from "./feedback.limiter";

// The files plus the form fields and the multipart framing around them.
const MAX_REQUEST_BYTES = FEEDBACK_LIMITS.totalBytes + 1024 * 1024;

/** Runs before the upload is read: refuses oversized requests and senders who report too often. */
@Injectable()
export class FeedbackGuard implements CanActivate {
  constructor(private readonly limiter: FeedbackLimiter) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const length = Number(request.headers["content-length"]);
    if (!Number.isFinite(length) || length <= 0) throw new ApiError(411, "Content-Length is required", "length_required");
    if (length > MAX_REQUEST_BYTES) throw new ApiError(413, "The files are too large", "files_too_large");

    // Behind Cloudflare the visitor's address is in cf-connecting-ip (see auth.ts).
    const forwarded = request.headers["cf-connecting-ip"];
    const address = (typeof forwarded === "string" && forwarded) || request.ip || "unknown";
    const admission = this.limiter.admit(address);
    if ("refused" in admission) {
      if (admission.refused === "busy") throw new ApiError(503, "Too many uploads at once, try again shortly", "busy");
      throw new ApiError(429, "Too many reports, try again later", "rate_limited");
    }
    response.once("close", () => admission.finish(response.writableFinished && response.statusCode < 400));
    return true;
  }
}
