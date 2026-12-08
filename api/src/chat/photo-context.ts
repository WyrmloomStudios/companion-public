import { Appearance, Fit, Lora } from '../companions/appearance';
import { FaceState } from '../images/expression';

export interface TakenPhoto {
  path: string;
  bytes: number;
  description: string;
  seed: number;
}

export interface PhotoContext {
  userId: string;
  companionId: string;
  conversationId: string | null;

  groupId?: string | null;
  appearance: Appearance | null;
  lora: Lora | null;

  current?: readonly string[];
  gender?: string | null;

  closeness: number;

  feeling?: FaceState | null;
  attach: (photo: TakenPhoto) => void;

  holding: () => boolean;

  spoken: () => boolean;

  hold: (id: string, announced: boolean) => void;
}

export type { Fit };
