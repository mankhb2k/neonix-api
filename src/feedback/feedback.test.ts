import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgres://unused",
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret",
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
    TELEGRAM_BOT_TOKEN: "123:test-token",
    TELEGRAM_CHAT_ID: "-1001",
  });
});

import { FEEDBACK_LIMITS, checkFiles, kindOfFile } from "./feedback.files";
import { FeedbackLimiter, MESSAGES_PER_MINUTE, REPORTS_PER_HOUR, UPLOADS_AT_ONCE } from "./feedback.limiter";
import { FeedbackModule } from "./feedback.module";
import { TelegramService } from "./telegram.service";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const MP4 = Buffer.from("\0\0\0\x18ftypisom0000", "latin1");
const LOG = Buffer.from('{"level":"error"}\n');
const report = { type: "bug", title: "Export stops", description: "The export stops at 80 percent." };

describe("feedback files", () => {
  it("knows a file by its content, and text by its name", () => {
    expect(kindOfFile("a.bin", PNG)).toEqual({ kind: "image", extension: "png" });
    expect(kindOfFile("a.mp4", MP4)).toEqual({ kind: "video", extension: "mp4" });
    expect(kindOfFile("session-1.jsonl", LOG)).toEqual({ kind: "log", extension: "jsonl" });
    expect(kindOfFile("fake.png", Buffer.from("<svg onload=alert(1)>"))).toBeNull();
    expect(kindOfFile("binary.log", Buffer.from([1, 0, 2]))).toBeNull();
  });

  it("renames the files and refuses too many, too large or empty ones", () => {
    const file = (data: Buffer, size = data.length) => ({ originalname: "../../x.png", size, buffer: data });
    expect(checkFiles("NX-1", [file(PNG)])).toMatchObject({ attachments: [{ name: "NX-1-1.png" }] });
    expect(checkFiles("NX-1", Array(FEEDBACK_LIMITS.image.count + 1).fill(file(PNG)))).toMatchObject({ problem: { code: "too_many_files" } });
    expect(checkFiles("NX-1", [file(PNG, FEEDBACK_LIMITS.image.bytes + 1)])).toMatchObject({ problem: { code: "file_too_large" } });
    expect(checkFiles("NX-1", [file(Buffer.alloc(0))])).toMatchObject({ problem: { code: "empty_file" } });
    const big = [file(MP4, FEEDBACK_LIMITS.video.bytes), file(PNG, FEEDBACK_LIMITS.image.bytes), file(PNG, FEEDBACK_LIMITS.image.bytes)];
    expect(checkFiles("NX-1", big)).toMatchObject({ problem: { code: "files_too_large" } });
  });
});

describe("feedback limiter", () => {
  it("counts accepted reports per address and per hour", () => {
    const limiter = new FeedbackLimiter();
    const send = (accepted: boolean, now: number) => {
      const admission = limiter.admit("a", now);
      if ("finish" in admission) admission.finish(accepted);
      return admission;
    };
    send(false, 0);
    for (let i = 0; i < REPORTS_PER_HOUR; i++) expect(send(true, i + 1)).toHaveProperty("finish");
    expect(limiter.admit("a", 100)).toEqual({ refused: "rate_limited" });
    expect(limiter.admit("b", 100)).toHaveProperty("finish");
    expect(limiter.admit("a", 60 * 60 * 1000 + 100)).toHaveProperty("finish");
  });

  it("limits uploads at once and messages per minute", () => {
    const limiter = new FeedbackLimiter();
    for (let i = 0; i < UPLOADS_AT_ONCE; i++) limiter.admit(`${i}`, 0);
    expect(limiter.admit("late", 0)).toEqual({ refused: "busy" });
    expect(limiter.reserveMessages(MESSAGES_PER_MINUTE, 0)).toBe(true);
    expect(limiter.reserveMessages(1, 59_000)).toBe(false);
    expect(limiter.reserveMessages(1, 60_000)).toBe(true);
  });
});

describe("POST /v1/feedback", () => {
  let app: INestApplication;
  const telegram = { configured: true, sendMessage: vi.fn(), sendDocument: vi.fn() };

  beforeEach(async () => {
    telegram.configured = true;
    telegram.sendMessage.mockReset().mockResolvedValue(7);
    telegram.sendDocument.mockReset().mockResolvedValue(8);
    const module = await Test.createTestingModule({ imports: [FeedbackModule] }).overrideProvider(TelegramService).useValue(telegram).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });
  afterEach(() => app.close());

  const send = (fields: Record<string, string> = report) => {
    const call = request(app.getHttpServer()).post("/v1/feedback");
    for (const [name, value] of Object.entries(fields)) call.field(name, value);
    return call;
  };

  it("posts the text, then each file as a reply to it", async () => {
    const answer = await send({ ...report, os: "windows", appVersion: "1.4.0", email: "ada@test.local" })
      .attach("files", PNG, "shot.png")
      .attach("files", LOG, "session-1.jsonl")
      .expect(201);
    expect(answer.body).toEqual({ code: expect.stringMatching(/^NX-\d{6}-[A-Z2-9]{4}$/), files: 2, failedFiles: 0 });
    const text = telegram.sendMessage.mock.calls[0][0] as string;
    expect(text).toContain(answer.body.code);
    expect(text).toContain("Windows · bản 1.4.0 · ada@test.local");
    expect(telegram.sendDocument.mock.calls.map(([file, reply]) => [file.name, reply])).toEqual([
      [`${answer.body.code}-1.png`, 7],
      [`${answer.body.code}-2.jsonl`, 7],
    ]);
  });

  it("passes text in any language on unchanged", async () => {
    const title = "THỬ NGHIỆM: đã lên, kèm ảnh";
    const description = "Tiếng Việt có dấu: ă â đ ê ô ơ ư ữ ợ. 中文 日本語 한국어 🎬";
    await send({ ...report, title, description }).expect(201);
    expect(telegram.sendMessage.mock.calls[0][0]).toContain(`${title}\n`);
    expect(telegram.sendMessage.mock.calls[0][0]).toContain(description);
  });

  it("treats empty optional fields as not given", async () => {
    await send({ ...report, os: "", appVersion: "", email: "" }).expect(201);
  });

  it("refuses bad fields and bad files without sending anything", async () => {
    await send({ ...report, type: "spam" }).expect(400);
    await send({ ...report, description: "short" }).expect(400);
    await send({ ...report, email: "nope" }).expect(400);
    const refused = await send().attach("files", Buffer.from("<html>"), "page.html").expect(400);
    expect(refused.body.error.code).toBe("unsupported_file");
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it("pretends to accept what fills in the hidden field", async () => {
    await send({ ...report, website: "http://spam.example" }).expect(201);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it("answers 503 without a bot and 502 when the text cannot be delivered", async () => {
    telegram.configured = false;
    expect((await send().expect(503)).body.error.code).toBe("feedback_not_configured");
    telegram.configured = true;
    telegram.sendMessage.mockRejectedValue(new Error("down"));
    expect((await send().expect(502)).body.error.code).toBe("delivery_failed");
  });

  it("keeps the report when only a file fails", async () => {
    telegram.sendDocument.mockRejectedValue(new Error("down"));
    const answer = await send().attach("files", PNG, "shot.png").expect(201);
    expect(answer.body).toMatchObject({ files: 0, failedFiles: 1 });
    expect(telegram.sendMessage).toHaveBeenCalledTimes(2);
  });

  it("stops an address after its reports for the hour", async () => {
    for (let i = 0; i < REPORTS_PER_HOUR; i++) await send().expect(201);
    expect((await send().expect(429)).body.error.code).toBe("rate_limited");
  });
});
