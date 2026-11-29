import { Body, Controller, Post, UploadedFiles, UseGuards, UseInterceptors } from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import { ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsEmail, IsIn, IsOptional, IsString, Length, MaxLength } from "class-validator";
import { FEEDBACK_LIMITS, MAX_FEEDBACK_FILES, type UploadedFeedbackFile } from "./feedback.files";
import { FeedbackGuard } from "./feedback.guard";
import { FEEDBACK_SYSTEMS, FEEDBACK_TYPES, FeedbackService, feedbackCode } from "./feedback.service";

const trimmed = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
/** A form sends an empty field as "": that means not given. */
const given = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() || undefined : value);

class CreateFeedbackDto {
  @IsIn(FEEDBACK_TYPES) type!: (typeof FEEDBACK_TYPES)[number];
  @Transform(trimmed) @IsString() @Length(3, 150) title!: string;
  @Transform(trimmed) @IsString() @Length(10, 3000) description!: string;
  @Transform(given) @IsOptional() @IsIn(FEEDBACK_SYSTEMS) os?: (typeof FEEDBACK_SYSTEMS)[number];
  @Transform(given) @IsOptional() @IsString() @MaxLength(30) appVersion?: string;
  @Transform(given) @IsOptional() @IsEmail() @MaxLength(200) email?: string;
  /** A trap: the form hides this field, so only a program fills it in. */
  @Transform(given) @IsOptional() @IsString() @MaxLength(200) website?: string;
}

@ApiTags("Feedback")
@Controller("v1/feedback")
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Post()
  @UseGuards(FeedbackGuard)
  @UseInterceptors(
    FilesInterceptor("files", MAX_FEEDBACK_FILES, {
      limits: { files: MAX_FEEDBACK_FILES, fileSize: FEEDBACK_LIMITS.video.bytes, fields: 10, fieldSize: 20_000 },
    }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiOperation({ summary: "Send a bug report or an idea, with optional pictures, a video and a log. No sign-in needed." })
  submit(@Body() body: CreateFeedbackDto, @UploadedFiles() files?: UploadedFeedbackFile[]) {
    const { website, ...report } = body;
    if (website) return { code: feedbackCode(), files: 0, failedFiles: 0 };
    return this.feedback.submit(report, files ?? []);
  }
}
