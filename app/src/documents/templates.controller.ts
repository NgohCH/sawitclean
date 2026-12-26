import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { RequireAction } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { DocumentTemplatesService } from './templates.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** The starter templates of project documents, for Enterprise Administrators. */
@Controller('document-templates')
export class DocumentTemplatesController {
  constructor(private readonly templates: DocumentTemplatesService) {}

  @Get()
  @RequireAction('organisation.manage')
  list() {
    return this.templates.list();
  }

  /** { sections: [{ heading, hint, example? }], reason } */
  @Post(':key')
  @HttpCode(200)
  @RequireAction('organisation.manage')
  set(@Param('key') key: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.templates.set(who(req), key, body(b));
  }

  /** { reason } */
  @Post(':key/reset')
  @HttpCode(200)
  @RequireAction('organisation.manage')
  reset(@Param('key') key: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.templates.reset(who(req), key, body(b));
  }
}
