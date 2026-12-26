import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { GuideService } from './guide.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** The PM guide. Everyone but the Project Manager and Deputies gets 404 from every route (GuideService). */
@Controller('projects/:id/guide')
export class GuideController {
  constructor(private readonly guide: GuideService) {}

  @Get()
  @AnySignedInUser()
  get(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.guide.get(who(req), id);
  }

  /** { mode: 'simplified' | 'complete' | 'off' } */
  @Post('mode')
  @AnySignedInUser()
  @HttpCode(200)
  mode(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.guide.setMode(who(req), id, body(b));
  }

  /** { phase } */
  @Post('phase')
  @AnySignedInUser()
  @HttpCode(200)
  phase(@Param('id') id: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.guide.setPhase(who(req), id, body(b));
  }

  /** { state: 'ticked' | 'open' | 'not_needed', reason? } */
  @Post('items/:key')
  @AnySignedInUser()
  @HttpCode(200)
  mark(@Param('id') id: string, @Param('key') key: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.guide.mark(who(req), id, key, body(b));
  }
}
