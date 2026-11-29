const MB = 1024 * 1024;

// What one report may carry. 49 MB keeps a video under the 50 MB a Telegram bot may upload.
export const FEEDBACK_LIMITS = {
  image: { count: 5, bytes: 10 * MB },
  video: { count: 1, bytes: 49 * MB },
  log: { count: 1, bytes: 5 * MB },
  totalBytes: 60 * MB,
} as const;

export const MAX_FEEDBACK_FILES = FEEDBACK_LIMITS.image.count + FEEDBACK_LIMITS.video.count + FEEDBACK_LIMITS.log.count;

export type FileKind = "image" | "video" | "log";

export interface UploadedFeedbackFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

export interface Attachment {
  name: string;
  kind: FileKind;
  data: Buffer;
}

function starts(data: Buffer, bytes: number[], offset = 0): boolean {
  return bytes.every((byte, index) => data[offset + index] === byte);
}

/** What a file is, by its content; the name only tells a log apart from other text. Null: not accepted. */
export function kindOfFile(name: string, data: Buffer): { kind: FileKind; extension: string } | null {
  if (starts(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: "image", extension: "png" };
  if (starts(data, [0xff, 0xd8, 0xff])) return { kind: "image", extension: "jpg" };
  if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return { kind: "image", extension: "webp" };
  // MP4 and QuickTime (a screen recording of a Mac) share the `ftyp` box.
  if (data.toString("latin1", 4, 8) === "ftyp") return { kind: "video", extension: data.toString("latin1", 8, 12) === "qt  " ? "mov" : "mp4" };
  const text = /\.(log|txt|jsonl)$/i.exec(name);
  if (text && !data.subarray(0, 8192).includes(0)) return { kind: "log", extension: text[1].toLowerCase() };
  return null;
}

export type FileProblem = { code: "unsupported_file" | "too_many_files" | "file_too_large" | "files_too_large" | "empty_file"; message: string };

/** Checks the files of one report and names them `<code>-<number>.<extension>`: a sender's file name is never passed on. */
export function checkFiles(code: string, files: UploadedFeedbackFile[]): { attachments: Attachment[] } | { problem: FileProblem } {
  const attachments: Attachment[] = [];
  const counts: Record<FileKind, number> = { image: 0, video: 0, log: 0 };
  let total = 0;
  for (const [index, file] of files.entries()) {
    const position = index + 1;
    if (file.size === 0) return { problem: { code: "empty_file", message: `File ${position} is empty` } };
    const found = kindOfFile(file.originalname, file.buffer);
    if (!found) return { problem: { code: "unsupported_file", message: `File ${position} must be a PNG, JPG or WebP image, an MP4 or MOV video, or a .log, .txt or .jsonl file` } };
    const limit = FEEDBACK_LIMITS[found.kind];
    if (++counts[found.kind] > limit.count) return { problem: { code: "too_many_files", message: `At most ${limit.count} ${found.kind} file(s)` } };
    if (file.size > limit.bytes) return { problem: { code: "file_too_large", message: `File ${position} is over ${limit.bytes / MB} MB` } };
    total += file.size;
    attachments.push({ name: `${code}-${position}.${found.extension}`, kind: found.kind, data: file.buffer });
  }
  if (total > FEEDBACK_LIMITS.totalBytes) return { problem: { code: "files_too_large", message: `The files are over ${FEEDBACK_LIMITS.totalBytes / MB} MB together` } };
  return { attachments };
}
