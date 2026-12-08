export type CompanionCard = {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  messageExampleCTA: string;
  age: number;
  gender: string;
  displayTags: string[];
  featured: boolean;

  phoneNumber?: string | null;
};
