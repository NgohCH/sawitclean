import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AnySignedInUser, NotForOutside, RequireAction } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthContext, AuthUser } from '../auth/tokens';
import { allowed } from './allowed';
import { SAMPLE_ROLES, SampleRunner } from './runner';
import { SampleService } from './sample.service';
import type { SampleRole } from './story';

const signedIn = (req: HttpRequest): AuthContext => {
  if (!req.auth) throw new UnauthorizedException();
  return req.auth;
};
const who = (req: HttpRequest): AuthUser => signedIn(req).user;

const INSIDE = 'in/:projectId/:role/*path';

@Controller('sample')
@AnySignedInUser()
@NotForOutside()
export class SampleController {
  constructor(
    private readonly sample: SampleService,
    private readonly runner: SampleRunner,
  ) {}

  @Get()
  view(@Req() req: HttpRequest) {
    return this.sample.view(who(req));
  }

  @Post('remove')
  @HttpCode(200)
  remove(@Req() req: HttpRequest) {
    return this.sample.remove(who(req));
  }

  @Post('restore')
  @HttpCode(200)
  restore(@Req() req: HttpRequest) {
    return this.sample.restore(who(req));
  }

  /** The session's own copy, made at the first opening. */
  @Post('open')
  @HttpCode(200)
  async open(@Req() req: HttpRequest) {
    await this.sample.mustBeShown(who(req));
    return this.runner.open(signedIn(req).sessionId);
  }

  @Post('start-again')
  @HttpCode(200)
  async startAgain(@Req() req: HttpRequest) {
    await this.sample.mustBeShown(who(req));
    return this.runner.startAgain(signedIn(req).sessionId);
  }

  /**
   * Any of Kainow's own addresses the sample allows, asked as one of the copy's people. The copy's instance answers.
   * One route per method (PATCH only gets the sample's own refusal), never @All: read-only protective mode is checked route by route.
   */
  @Get(INSIDE)
  insideGet(@Param('projectId') projectId: string, @Param('role') role: string, @Req() req: HttpRequest & Request, @Res() res: Response): Promise<void> {
    return this.inside(projectId, role, req, res);
  }

  @Post(INSIDE)
  insidePost(@Param('projectId') projectId: string, @Param('role') role: string, @Req() req: HttpRequest & Request, @Res() res: Response): Promise<void> {
    return this.inside(projectId, role, req, res);
  }

  @Put(INSIDE)
  insidePut(@Param('projectId') projectId: string, @Param('role') role: string, @Req() req: HttpRequest & Request, @Res() res: Response): Promise<void> {
    return this.inside(projectId, role, req, res);
  }

  @Patch(INSIDE)
  insidePatch(@Param('projectId') projectId: string, @Param('role') role: string, @Req() req: HttpRequest & Request, @Res() res: Response): Promise<void> {
    return this.inside(projectId, role, req, res);
  }

  @Delete(INSIDE)
  insideDelete(@Param('projectId') projectId: string, @Param('role') role: string, @Req() req: HttpRequest & Request, @Res() res: Response): Promise<void> {
    return this.inside(projectId, role, req, res);
  }

  private async inside(projectId: string, role: string, req: HttpRequest & Request, res: Response): Promise<void> {
    if (!SAMPLE_ROLES.includes(role as SampleRole)) throw new NotFoundException();
    await this.sample.mustBeShown(who(req));
    const path = req.url.slice(`/sample/in/${projectId}/${role}`.length);
    const verdict = allowed(req.method, path);
    if (!verdict.ok) throw new ForbiddenException({ code: 'not_in_sample', message: verdict.message });
    this.runner.handle(signedIn(req).sessionId, projectId, role as SampleRole, path, req, res);
  }
}

@Controller('admin/sample-project')
export class SampleSettingsController {
  constructor(private readonly sample: SampleService) {}

  @Get()
  @RequireAction('organisation.manage')
  get() {
    return this.sample.settings();
  }

  /** { enabled, reason } */
  @Put()
  @RequireAction('organisation.manage')
  async update(@Body() body: { enabled?: unknown; reason?: unknown } | undefined, @Req() req: HttpRequest) {
    await this.sample.setEnabled(who(req), body?.enabled, body?.reason);
    return this.sample.settings();
  }
}
