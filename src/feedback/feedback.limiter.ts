import { Injectable } from "@nestjs/common";

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

// One API instance serves the site, so the counters live in memory and start again when it restarts.
export const REPORTS_PER_HOUR = 5;
export const ATTEMPTS_PER_HOUR = 30;
/** Telegram accepts about this many messages a minute into one group. */
export const MESSAGES_PER_MINUTE = 20;
/** Uploads are held in memory while they are read and sent. */
export const UPLOADS_AT_ONCE = 3;

@Injectable()
export class FeedbackLimiter {
  private readonly senders = new Map<string, { attempts: number[]; reports: number[] }>();
  private messages: number[] = [];
  private uploads = 0;

  /**
   * Admits one upload from an address, or says why not. `finish` must be called once, with whether a report was
   * accepted: only accepted reports count against the hourly number.
   */
  admit(address: string, now = Date.now()): { finish: (accepted: boolean) => void } | { refused: "rate_limited" | "busy" } {
    this.forget(now);
    const sender = this.senders.get(address) ?? { attempts: [], reports: [] };
    if (sender.reports.length >= REPORTS_PER_HOUR || sender.attempts.length >= ATTEMPTS_PER_HOUR) return { refused: "rate_limited" };
    if (this.uploads >= UPLOADS_AT_ONCE) return { refused: "busy" };
    this.senders.set(address, sender);
    sender.attempts.push(now);
    sender.reports.push(now); // held while the upload runs, so parallel uploads cannot pass the limit
    this.uploads += 1;
    let finished = false;
    return {
      finish: (accepted) => {
        if (finished) return;
        finished = true;
        this.uploads -= 1;
        if (!accepted) sender.reports.splice(sender.reports.indexOf(now), 1);
      },
    };
  }

  /** Reserves room for a report's messages in the group's minute; false when there is none. */
  reserveMessages(count: number, now = Date.now()): boolean {
    this.messages = this.messages.filter((time) => now - time < MINUTE);
    if (this.messages.length + count > MESSAGES_PER_MINUTE) return false;
    this.messages.push(...Array<number>(count).fill(now));
    return true;
  }

  private forget(now: number) {
    for (const [address, sender] of this.senders) {
      sender.attempts = sender.attempts.filter((time) => now - time < HOUR);
      const fresh = sender.reports.filter((time) => now - time < HOUR);
      sender.reports.splice(0, sender.reports.length, ...fresh);
      if (sender.attempts.length === 0 && sender.reports.length === 0) this.senders.delete(address);
    }
  }
}
