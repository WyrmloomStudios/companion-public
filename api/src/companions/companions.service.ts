import { Persona } from './companion-persona';
import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { companions } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { MessageRepository } from '../database/message.repository';
import * as schema from '../../db/schema';

export type Companion = {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  gender: string;
  pronouns: string | null;

  appearance: unknown;
  lora: unknown;
  whoIs: string;
  worldId: string | null;
  interests: string[] | null;
  createdAt: Date | null;
  exampleDialogues:
    | {
        user: string;
        response: string;
      }[]
    | null;
  tags: {
    displayTags: string[];
    personality: string[];
    energy: string[];
    likes: string[];
    dislikes: string[];
  } | null;

  persona: Persona | null;

  opinions: {
    leanings: string[];
    positions: string[];
    blindSpots: string[];
    indifferent: string[];
  } | null;
  defaultWarmth: number;
  defaultEnergy: number;
  defaultGuard: number;
  defaultWarmthBaseline: number;
  defaultEnergyBaseline: number;
  defaultGuardBaseline: number;
  warmthDecayRate: number;
  energyDecayRate: number;
  guardDecayRate: number;
};

export type CompanionCardDto = Pick<
  Companion,
  'id' | 'name' | 'description' | 'imageUrl' | 'gender'
> & {
  age: number;
  messageExampleCTA: string;
  displayTags: string[];
  featured: boolean;

  phoneNumber: string | null;
};

export function resolvePublicAssetUrl(stored: string): string {
  const raw = stored.trim();
  if (/^https?:\/\//i.test(raw)) return raw;

  const base = process.env.ASSET_CDN_BASE?.trim().replace(/\/$/, '');
  const path = raw.replace(/^\/+/, '');
  if (!base) return `/${path}`;

  return `${base}/${path}`;
}

@Injectable()
export class CompanionsService {
  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private messageRepository: MessageRepository,
  ) {}

  async findAllPublic(): Promise<CompanionCardDto[]> {
    const [rows, featuredIds] = await Promise.all([
      this.db
        .select({
          id: companions.id,
          name: companions.name,
          description: companions.description,
          imageUrl: companions.imageUrl,
          messageExampleCTA: companions.messageExampleCTA,
          age: companions.age,
          gender: companions.gender,
          tags: companions.tags,
          worldId: companions.worldId,
          phoneNumber: companions.phoneNumber,
        })
        .from(companions)
        .orderBy(asc(companions.name)),
      this.messageRepository.getPopularCompanionIds(3),
    ]);

    const featuredSet = new Set(featuredIds);

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      imageUrl: resolvePublicAssetUrl(row.imageUrl),
      messageExampleCTA: row.messageExampleCTA,
      age: row.age,
      gender: row.gender,
      displayTags: row.tags?.displayTags ?? [],
      featured: featuredSet.has(row.id),
      worldId: row.worldId,
      phoneNumber: row.phoneNumber,
    }));
  }

  async findCardById(companionId: string): Promise<CompanionCardDto | null> {
    const [[row], featuredIds] = await Promise.all([
      this.db
        .select({
          id: companions.id,
          name: companions.name,
          description: companions.description,
          imageUrl: companions.imageUrl,
          messageExampleCTA: companions.messageExampleCTA,
          age: companions.age,
          gender: companions.gender,
          tags: companions.tags,
          phoneNumber: companions.phoneNumber,
        })
        .from(companions)
        .where(eq(companions.id, companionId))
        .limit(1),
      this.messageRepository.getPopularCompanionIds(3),
    ]);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      imageUrl: resolvePublicAssetUrl(row.imageUrl),
      messageExampleCTA: row.messageExampleCTA,
      age: row.age,
      gender: row.gender,
      displayTags: row.tags?.displayTags ?? [],
      featured: featuredIds.includes(row.id),
      phoneNumber: row.phoneNumber,
    };
  }

  async findById(companionId: string): Promise<Companion | null> {
    const rows = await this.db
      .select()
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);

    if (!rows[0]) return null;

    return {
      ...rows[0],
      imageUrl: resolvePublicAssetUrl(rows[0].imageUrl),
    } as Companion;
  }
}
