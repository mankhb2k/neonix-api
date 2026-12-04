import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { CurrentUser } from "../auth/current-user.decorator";
import { CurrentUserGuard } from "../auth/current-user.guard";
import { RolesGuard } from "../auth/roles.guard";
import { decodeCursor, parseLimit } from "../common/pagination";
import { AdminUsersService } from "./admin-users.service";

const ROLES = ["user", "creator", "admin"] as const;
const PLANS = ["free_trial", "lifetime"] as const;

class CreateUserDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
  @IsOptional() @IsIn(ROLES) role?: (typeof ROLES)[number];
  @IsOptional() @IsIn(PLANS) plan?: (typeof PLANS)[number];
}

class UpdateUserDto {
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) name?: string;
  @IsOptional() @IsIn(ROLES) role?: (typeof ROLES)[number];
  @IsOptional() @IsIn(PLANS) plan?: (typeof PLANS)[number];
}

@ApiTags("Admin")
@ApiBearerAuth()
@UseGuards(CurrentUserGuard, RolesGuard("admin"))
@Controller("v1/admin/users")
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  list(@Query("q") q?: string, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    return this.users.list({ q, limit: parseLimit(limit, 25, 100), cursor: decodeCursor(cursor) });
  }

  @Post()
  create(@Body() body: CreateUserDto) {
    return this.users.create(body);
  }

  @Patch(":id")
  update(@CurrentUser() actorId: string, @Param("id") id: string, @Body() body: UpdateUserDto) {
    return this.users.update(actorId, id, body);
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() actorId: string, @Param("id") id: string) {
    await this.users.remove(actorId, id);
  }
}
