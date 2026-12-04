import { Module } from "@nestjs/common";
import { AdminModule } from "./admin/admin.module";
import { AppController } from "./app.controller";
import { DeviceController } from "./auth/device.controller";
import { BillingModule } from "./billing/billing.module";
import { CreditsModule } from "./credits/credits.module";
import { DevModule } from "./dev/dev.module";
import { env } from "./env";
import { DatabaseModule } from "./db/database.module";
import { ExportsModule } from "./exports/exports.module";
import { FeedbackModule } from "./feedback/feedback.module";
import { IapModule } from "./iap/iap.module";
import { ProfileModule } from "./profile/profile.module";
import { PayoutsModule } from "./payouts/payouts.module";
import { SoundsModule } from "./sounds/sounds.module";
import { StickersModule } from "./stickers/stickers.module";
import { TemplatesModule } from "./templates/templates.module";

@Module({
  imports: [DatabaseModule, AdminModule, ProfileModule, CreditsModule, IapModule, BillingModule, TemplatesModule, StickersModule, SoundsModule, ExportsModule, PayoutsModule, FeedbackModule, ...(env.devAuthBypass ? [DevModule] : [])],
  controllers: [AppController, DeviceController],
})
export class AppModule {}
