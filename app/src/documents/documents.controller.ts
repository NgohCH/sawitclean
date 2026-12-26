import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AnySignedInUser } from '../auth/access';
import type { HttpRequest } from '../auth/auth.guard';
import type { AuthUser } from '../auth/tokens';
import { DocumentsService } from './documents.service';

const body = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {});
const who = (req: HttpRequest): AuthUser => {
  const user = req.auth?.user;
  if (!user) throw new NotFoundException();
  return user;
};

/** Project documents (guided mode). Who may do what is decided in DocumentsService. */
@Controller('projects/:id/documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @AnySignedInUser()
  list(@Param('id') id: string, @Req() req: HttpRequest) {
    return this.documents.list(who(req), id);
  }

  @Get(':key')
  @AnySignedInUser()
  get(@Param('id') id: string, @Param('key') key: string, @Req() req: HttpRequest) {
    return this.documents.get(who(req), id, key);
  }

  @Get(':key/versions/:n')
  @AnySignedInUser()
  version(@Param('id') id: string, @Param('key') key: string, @Param('n') n: string, @Req() req: HttpRequest) {
    return this.documents.version(who(req), id, key, n);
  }

  /** `?format=docx|pdf`, always as a download. */
  @Get(':key/versions/:n/export')
  @AnySignedInUser()
  async export(@Param('id') id: string, @Param('key') key: string, @Param('n') n: string, @Query('format') format: unknown, @Req() req: HttpRequest, @Res() res: Response): Promise<void> {
    const file = await this.documents.export(who(req), id, key, n, format);
    const ascii = file.filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '_');
    res.set({
      'Content-Type': file.mediaType,
      'Content-Length': String(file.bytes.length),
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    });
    res.end(file.bytes);
  }

  @Post(':key/start')
  @AnySignedInUser()
  @HttpCode(201)
  start(@Param('id') id: string, @Param('key') key: string, @Req() req: HttpRequest) {
    return this.documents.start(who(req), id, key);
  }

  /** { body, basedOn } */
  @Post(':key/versions')
  @AnySignedInUser()
  @HttpCode(201)
  save(@Param('id') id: string, @Param('key') key: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.documents.save(who(req), id, key, body(b));
  }

  /** { restricted } */
  @Post(':key/restricted')
  @AnySignedInUser()
  @HttpCode(200)
  restrict(@Param('id') id: string, @Param('key') key: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.documents.restrict(who(req), id, key, body(b));
  }

  /** { reason } */
  @Post(':key/skip')
  @AnySignedInUser()
  @HttpCode(200)
  skip(@Param('id') id: string, @Param('key') key: string, @Body() b: unknown, @Req() req: HttpRequest) {
    return this.documents.skip(who(req), id, key, body(b));
  }

  @Post(':key/bring-back')
  @AnySignedInUser()
  @HttpCode(200)
  bringBack(@Param('id') id: string, @Param('key') key: string, @Req() req: HttpRequest) {
    return this.documents.bringBack(who(req), id, key);
  }
}
