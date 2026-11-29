import { Injectable } from "@nestjs/common";
import { randomInt } from "node:crypto";
import { ApiError } from "../common/api-error";
import { checkFiles, type UploadedFeedbackFile } from "./feedback.files";
import { FeedbackLimiter } from "./feedback.limiter";
import { TelegramService } from "./telegram.service";

export const FEEDBACK_TYPES = ["bug", "idea", "other"] as const;
export const FEEDBACK_SYSTEMS = ["windows", "macos", "other"] as const;

export interface FeedbackReport {
  type: (typeof FEEDBACK_TYPES)[number];
  title: string;
  description: string;
  os?: (typeof FEEDBACK_SYSTEMS)[number];
  appVersion?: string;
  email?: string;
}

const HEADINGS = { bug: "🐞 Báo lỗi", idea: "💡 Góp ý", other: "✉️ Phản hồi khác" } as const;
const SYSTEMS = { windows: "Windows", macos: "macOS", other: "Hệ điều hành khác" } as const;
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A short code the sender and the team can quote: the date and four letters. */
export function feedbackCode(now = new Date()): string {
  const day = now.toISOString().slice(2, 10).replaceAll("-", "");
  const suffix = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
  return `NX-${day}-${suffix}`;
}

export function feedbackMessage(code: string, report: FeedbackReport, files: number): string {
  const facts = [
    report.os ? SYSTEMS[report.os] : null,
    report.appVersion ? `bản ${report.appVersion}` : null,
    report.email ?? null,
  ].filter(Boolean);
  return [
    `${HEADINGS[report.type]}  ${code}`,
    report.title,
    ...(facts.length ? [facts.join(" · ")] : []),
    "",
    report.description,
    ...(files ? ["", `📎 ${files} file`] : []),
  ].join("\n");
}

/** Passes a report on to the team's Telegram group. Nothing is stored by this server. */
@Injectable()
export class FeedbackService {
  constructor(
    private readonly telegram: TelegramService,
    private readonly limiter: FeedbackLimiter,
  ) {}

  async submit(report: FeedbackReport, files: UploadedFeedbackFile[]) {
    if (!this.telegram.configured) throw new ApiError(503, "Feedback is not available yet", "feedback_not_configured");
    const code = feedbackCode();
    const checked = checkFiles(code, files);
    if ("problem" in checked) throw new ApiError(400, checked.problem.message, checked.problem.code);
    const { attachments } = checked;
    if (!this.limiter.reserveMessages(1 + attachments.length)) throw new ApiError(429, "Too many reports right now, try again in a minute", "busy");

    let message: number;
    try {
      message = await this.telegram.sendMessage(feedbackMessage(code, report, attachments.length));
    } catch (error) {
      console.error(`[feedback] ${code} not delivered:`, error instanceof Error ? error.message : error);
      throw new ApiError(502, "The report could not be delivered, try again", "delivery_failed");
    }
    // The text has arrived: a file that fails is reported to both sides instead of failing the whole report.
    let failed = 0;
    for (const file of attachments) {
      try {
        await this.telegram.sendDocument(file, message);
      } catch (error) {
        failed += 1;
        console.error(`[feedback] ${file.name} not delivered:`, error instanceof Error ? error.message : error);
      }
    }
    if (failed) await this.telegram.sendMessage(`⚠️ ${code}: ${failed} file không gửi được.`).catch(() => undefined);
    return { code, files: attachments.length - failed, failedFiles: failed };
  }
}
