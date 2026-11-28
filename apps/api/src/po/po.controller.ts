import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { ApplyOcrDto, CreatePoDto,CreateUploadDto, ListQueryDto, RejectDto, UpdatePoDto } from './po.dto';
import { PoService } from './po.service';

@Controller('pos')
export class PoController {
  constructor(private readonly pos: PoService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: ListQueryDto) {
    const scope = q.scope ?? (user.roles.includes('CREATOR') ? 'mine' : 'review');
    return this.pos.list(user, scope, q.status);
  }

  /** Step 1 of upload: a one-time signed URL; the browser PUTs the PDF straight to storage. */
  @Post('upload-url')
  @Roles('CREATOR')
  @HttpCode(200)
  uploadUrl(@CurrentUser() user: AuthUser, @Body() _dto: CreateUploadDto) {
    return this.pos.createUploadUrl(user);
  }

  /** Step 2: read the uploaded PDF, extract + check it, create a DRAFT. */
  @Post()
  @Roles('CREATOR')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreatePoDto) {
    return this.pos.createFromUpload(user, dto.filePath, dto.fileName);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.pos.getDetail(user, id);
  }

  @Get(':id/file')
  file(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.pos.fileUrl(user, id);
  }

  @Put(':id')
  @Roles('CREATOR')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePoDto) {
    return this.pos.update(user, id, dto);
  }

  /** Discard an own DRAFT that was never submitted. */
  @Delete(':id')
  @Roles('CREATOR')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.pos.deleteDraft(user, id);
  }

  /** OCR words recognised in the browser for an unreadable PDF → parsed into the PO. */
  @Post(':id/ocr')
  @Roles('CREATOR')
  @HttpCode(200)
  ocr(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApplyOcrDto) {
    return this.pos.applyOcr(user, id, dto.pages);
  }

  @Post(':id/submit')
  @Roles('CREATOR')
  @HttpCode(200)
  submit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.pos.submit(user, id);
  }

  @Post(':id/approve')
  @Roles('APPROVER')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.pos.decide(user, id, 'APPROVE');
  }

  @Post(':id/reject')
  @Roles('APPROVER')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectDto) {
    return this.pos.decide(user, id, 'REJECT', dto.reason);
  }
}
