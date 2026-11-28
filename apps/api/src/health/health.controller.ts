import { Controller, Get, Logger, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/decorators';
import { DbService } from '../db/db.service';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly db: DbService) {}

  @Public()
  @Get()
  async check(@Res() res: Response) {
    const started = Date.now();
    try {
      await Promise.race([
        this.db.query('SELECT 1'),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('DB check timed out after 5s')), 5_000),
        ),
      ]);
      res.status(200).json({
        status: 'ok',
        db: 'ok',
        dbLatencyMs: Date.now() - started,
        time: new Date().toISOString(),
      });
    } catch (err) {
      this.logger.error(`Health check failed: ${(err as Error).message}`);
      res.status(503).json({
        status: 'error',
        db: 'unreachable',
        time: new Date().toISOString(),
      });
    }
  }
}
