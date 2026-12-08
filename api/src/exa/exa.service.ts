import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Exa from 'exa-js';

export interface ExaSearchResult {
  title: string;
  url: string;
  highlights: string[];

  image: string | null;
  favicon: string | null;
}

@Injectable()
export class ExaService {
  private readonly logger = new Logger(ExaService.name);

  private exa: Exa | null;

  constructor(private config: ConfigService) {
    const apiKey = this.config.get<string>('EXA_API_KEY');
    if (!apiKey) {
      this.logger.warn('EXA_API_KEY not set — web search will be unavailable');
    }
    this.exa = apiKey ? new Exa(apiKey) : null;
  }

  get available(): boolean {
    return this.exa !== null;
  }

  async search(query: string, numResults = 5): Promise<ExaSearchResult[]> {
    if (!this.exa) throw new Error('Exa search failed: EXA_API_KEY is not set');
    try {
      const results = await this.exa.searchAndContents(query, {
        type: 'auto',
        numResults,
        highlights: { maxCharacters: 2000 },
        moderation: true,
      });

      return results.results.map((r) => ({
        title: r.title ?? '',
        url: r.url,
        highlights: (r.highlights as string[] | undefined) ?? [],

        image: r.image ?? null,
        favicon: r.favicon ?? null,
      }));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.logger.error(`Exa search failed: ${detail}`);
      throw new Error(`Exa search failed: ${detail}`);
    }
  }

  formatResults(results: ExaSearchResult[]): string {
    if (results.length === 0) return 'No results found.';
    return results
      .map(
        (r, i) =>
          `[${i + 1}] ${r.title}\n${r.url}\n${r.highlights.join(' ... ')}`,
      )
      .join('\n\n');
  }
}
