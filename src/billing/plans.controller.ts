import { Body, Controller, Get, Header, Param, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
import { CurrentUserGuard } from "../auth/current-user.guard";
import { RolesGuard } from "../auth/roles.guard";
import { PLAN_PERIODS, PlansService, type PlanPeriod } from "./plans.service";

export class UpsertPlanDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000_000) priceVnd!: number;
  @IsIn(PLAN_PERIODS) period!: PlanPeriod;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() sortOrder?: number;
}

@ApiTags("Billing")
@Controller("v1/plans")
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  @Header("Cache-Control", "public, max-age=60")
  @ApiOperation({ summary: "Plans on sale and their price in VND (no sign-in)" })
  list() {
    return this.plans.listActive();
  }
}

@ApiTags("Admin")
@ApiBearerAuth()
@UseGuards(CurrentUserGuard, RolesGuard("admin"))
@Controller("v1/admin/plans")
export class AdminPlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  @ApiOperation({ summary: "All plans, including the ones not on sale" })
  list() {
    return this.plans.listAll();
  }

  @Put(":planId")
  @ApiOperation({ summary: "Create or change a plan (planId: lowercase letters, digits, - and _, up to 32)" })
  upsert(@Param("planId") planId: string, @Body() body: UpsertPlanDto) {
    return this.plans.upsert(planId, body);
  }
}
