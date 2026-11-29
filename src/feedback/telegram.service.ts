import { Injectable } from "@nestjs/common";
import { env } from "../env";
import type { Attachment } from "./feedback.files";

const MAX_WAIT_SECONDS = 10;

/**
 * The bot that posts into the team's Telegram group. The token is part of every request address, so errors carry
 * Telegram's own description only and never the address.
 */
@Injectable()
export class TelegramService {
  get configured(): boolean {
    return Boolean(env.telegramBotToken && env.telegramChatId);
  }

  /** Posts plain text and returns the message id. */
  async sendMessage(text: string): Promise<number> {
    return this.call("sendMessage", () => {
      const form = new FormData();
      form.set("text", text);
      form.set("link_preview_options", JSON.stringify({ is_disabled: true }));
      return form;
    });
  }

  /** Posts a file as it is (pictures are not recompressed), as a reply to a message. */
  async sendDocument(file: Attachment, replyTo: number): Promise<number> {
    return this.call("sendDocument", () => {
      const form = new FormData();
      form.set("document", new Blob([new Uint8Array(file.data)]), file.name);
      form.set("reply_parameters", JSON.stringify({ message_id: replyTo, allow_sending_without_reply: true }));
      return form;
    });
  }

  private async call(method: string, body: () => FormData, retried = false): Promise<number> {
    const form = body();
    form.set("chat_id", env.telegramChatId ?? "");
    let response: Response;
    try {
      response = await fetch(`https://api.telegram.org/bot${env.telegramBotToken}/${method}`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
    } catch (error) {
      throw new Error(`Telegram ${method}: ${error instanceof Error ? error.name : "request failed"}`);
    }
    const answer = (await response.json().catch(() => null)) as
      | { ok: boolean; result?: { message_id: number }; description?: string; parameters?: { retry_after?: number } }
      | null;
    if (answer?.ok && answer.result) return answer.result.message_id;
    const wait = answer?.parameters?.retry_after;
    if (!retried && response.status === 429 && wait !== undefined && wait <= MAX_WAIT_SECONDS) {
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      return this.call(method, body, true);
    }
    throw new Error(`Telegram ${method}: ${response.status} ${answer?.description ?? "no description"}`);
  }
}
