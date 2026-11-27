import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, PoolClient, QueryResultRow, types } from 'pg';

// DATE → keep the 'YYYY-MM-DD' string (default would build a local-time JS Date
// and can shift the day across time zones).
types.setTypeParser(1082, (v) => v);
// BIGINT (paise, ids) → number. Safe: paise values stay far below 2^53.
types.setTypeParser(20, (v) => Number(v));

/**
 * Thin wrapper around a pg connection pool. We use plain SQL (no ORM) so every
 * rule — especially the conditional UPDATEs that make approve atomic — is
 * visible in the code.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  private readonly logger = new Logger(DbService.name);
  readonly pool: Pool;

  constructor(config: ConfigService) {
    this.pool = new Pool({
      connectionString: config.getOrThrow<string>('DATABASE_URL'),
      // Supabase requires TLS. Its pooler cert isn't in Node's default CA
      // bundle, so we encrypt without verifying the chain (documented limitation).
      ssl: { rejectUnauthorized: false },
      max: 5,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
    });
    this.pool.on('error', (err) =>
      this.logger.error(`Idle DB client error: ${err.message}`),
    );
  }

  query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
    return this.pool.query<T>(text, params);
  }

  /** Runs fn inside BEGIN/COMMIT; rolls back on any thrown error. */
  async tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
