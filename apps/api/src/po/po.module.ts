import { Module } from '@nestjs/common';
import { ExtractionService } from '../extraction/extraction.service';
import { StorageService } from '../storage/storage.service';
import { PoController } from './po.controller';
import { PoService } from './po.service';

@Module({
  controllers: [PoController],
  providers: [PoService, StorageService, ExtractionService],
})
export class PoModule {}
