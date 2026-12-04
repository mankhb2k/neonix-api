import { Module } from "@nestjs/common";
import { ProfileModule } from "../profile/profile.module";
import { AdminUsersController } from "./admin-users.controller";
import { AdminUsersService } from "./admin-users.service";

@Module({ imports: [ProfileModule], controllers: [AdminUsersController], providers: [AdminUsersService] })
export class AdminModule {}
