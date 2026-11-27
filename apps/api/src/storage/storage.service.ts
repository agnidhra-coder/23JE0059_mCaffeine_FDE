import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

/**
 * Original PDFs live in a PRIVATE Supabase Storage bucket — never on the
 * server's disk (Render wipes it on restart). The browser uploads straight to
 * the bucket with a one-time signed upload URL, and can only read a file
 * through a short-lived signed link the API hands out after its own
 * permission check.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: SupabaseClient;
  private readonly bucket: string;

  constructor(config: ConfigService) {
    this.client = createClient(
      config.getOrThrow('SUPABASE_URL'),
      config.getOrThrow('SUPABASE_SERVICE_ROLE_KEY'),
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    this.bucket = config.getOrThrow('STORAGE_BUCKET');
  }

  async createSignedUpload(path: string): Promise<{ signedUrl: string; token: string; path: string }> {
    const { data, error } = await this.client.storage.from(this.bucket).createSignedUploadUrl(path);
    if (error || !data) throw this.fail('create upload URL', error);
    return { signedUrl: data.signedUrl, token: data.token, path: data.path };
  }

  async download(path: string): Promise<Buffer | null> {
    const { data, error } = await this.client.storage.from(this.bucket).download(path);
    if (error || !data) {
      this.logger.warn(`Download failed for ${path}: ${error?.message}`);
      return null;
    }
    return Buffer.from(await data.arrayBuffer());
  }

  async signedViewUrl(path: string, seconds = 300): Promise<string> {
    const { data, error } = await this.client.storage.from(this.bucket).createSignedUrl(path, seconds);
    if (error || !data) throw this.fail('create view link', error);
    return data.signedUrl;
  }

  async remove(path: string): Promise<void> {
    const { error } = await this.client.storage.from(this.bucket).remove([path]);
    if (error) this.logger.warn(`Could not delete ${path}: ${error.message}`);
  }

  private fail(what: string, error: { message: string } | null) {
    this.logger.error(`Storage: could not ${what}: ${error?.message}`);
    return new ServiceUnavailableException('File storage is unavailable right now. Please try again shortly.');
  }
}
