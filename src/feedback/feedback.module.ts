import { Module } from "@nestjs/common";
import { FeedbackController } from "./feedback.controller";
import { FeedbackGuard } from "./feedback.guard";
import { FeedbackLimiter } from "./feedback.limiter";
import { FeedbackService } from "./feedback.service";
import { TelegramService } from "./telegram.service";

@Module({
  controllers: [FeedbackController],
  providers: [FeedbackService, FeedbackLimiter, FeedbackGuard, TelegramService],
})
export class FeedbackModule {}
