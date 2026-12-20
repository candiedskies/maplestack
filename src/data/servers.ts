import type { CoverKey, ServerEra, ServerListing } from '../types';

export const SERVER_ERAS: ServerEra[] = ['classic', 'postbb', 'modern'];

export const ERA_LABEL: Record<ServerEra, string> = {
  classic: 'Classic · v62–v83',
  postbb: 'Post-Big Bang · v92–v117',
  modern: 'Modern · v118+',
};

export const ERA_SHORT: Record<ServerEra, string> = {
  classic: 'Classic',
  postbb: 'Post-BB',
  modern: 'Modern',
};

export const COVER_KEYS: CoverKey[] = [
  'gold',
  'royal',
  'berry',
  'ink',
  'ocean',
  'sky',
  'ember',
  'lime',
  'violet',
];

export const VOTE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export const TOP_LIST_SEEDS: ServerListing[] = [
  {
    id: 'maplelegends',
    name: 'MapleLegends',
    website: 'https://legends.ml/',
    version: 'v62',
    era: 'classic',
    rates: '2x EXP · 1x meso · 3x quest',
    description:
      'Old-school v62 running since April 2015. Slow rates, party quests and a long-standing no-pay-to-win design.',
    tags: ['Old school', 'Long-running', 'No P2W'],
    online: 520,
    onlineNote: 'legends.ml snapshot, Dec 18 2026 (3,815 daily players)',
    votes: 186,
    since: '2015',
    listedYear: 2015,
    cover: 'gold',
    order: 1,
  },
  {
    id: 'mapleroyals',
    name: 'MapleRoyals',
    website: 'https://royals.ms/',
    version: 'v83',
    era: 'classic',
    rates: '3.2x EXP · boosted meso & drop',
    description:
      'Classic v83 with 3.2x EXP, extra areas and bosses, and a 13-year track record. Runs 20 channels with a large player base.',
    tags: ['Classic', 'Long-running', '20 channels'],
    online: 1099,
    onlineNote: 'royals.ms snapshot, Dec 18 2026 03:30 UTC',
    votes: 171,
    since: '2013',
    listedYear: 2013,
    cover: 'royal',
    order: 2,
  },
  {
    id: 'dream-ms',
    name: 'Dream MS',
    website: 'https://dreamms.gg/',
    version: 'v92',
    era: 'postbb',
    rates: '4x EXP · 2x meso · custom drop · 5x quest',
    description:
      'GMS-like v92 with low rates, no pay-to-win and no vote-to-win. Includes controller support and a custom launcher.',
    tags: ['GMS-like', 'No P2W', 'Controller support'],
    online: 348,
    onlineNote: 'dreamms.gg snapshot, Nov 12 2026',
    votes: 149,
    since: '2021',
    listedYear: 2021,
    cover: 'berry',
    order: 3,
  },
  {
    id: 'kuro-ms',
    name: 'KuroMS',
    website: 'https://playkuro.com/',
    version: 'v83',
    era: 'classic',
    rates: '2x EXP to 200 · 1x meso/drop · 3x quest',
    description:
      'Browser-first classic v83 with no download needed, plus a Windows launcher. Adds newer classes and bosses to the pre-Big Bang base.',
    tags: ['Browser', '2026', 'No P2W'],
    online: 1226,
    onlineNote: 'Nostalgic.gg snapshot, Dec 2026',
    votes: 133,
    since: '2026',
    listedYear: 2026,
    cover: 'ink',
    order: 4,
  },
  {
    id: 'kaizen',
    name: 'Kaizen',
    website: 'https://kaizenms.net/',
    version: 'v92',
    era: 'postbb',
    rates: 'Level-scaled EXP · 3x quest',
    description:
      'Custom v92 world with level-scaled progression and a 3x quest bonus. A long-running option for players who want a different pace.',
    tags: ['Custom', 'v92', 'Progression'],
    online: 210,
    onlineNote: 'kaizenms.net snapshot, Dec 18 2026',
    votes: 118,
    listedYear: 0,
    cover: 'ocean',
    order: 5,
  },
  {
    id: 'yuna-ms',
    name: 'YunaMS',
    website: 'https://yuna.ms/',
    version: 'v83',
    era: 'classic',
    rates: '3x EXP · 3x meso · custom drop · 5x quest',
    description:
      'Revitalized v83 with quality-of-life upgrades: level cap 300, Arcane River party quest, 20+ bosses, no HP washing and a built-in widget overlay.',
    tags: ['Level 300', 'QoL', 'No HP washing'],
    online: null,
    votes: 96,
    listedYear: 0,
    cover: 'sky',
    order: 6,
  },
  {
    id: 'ranmelle',
    name: 'Ranmelle',
    website: 'https://ranmelle.com/',
    version: 'v412 (v271)',
    era: 'modern',
    rates: '200x EXP · 25x meso · custom drop',
    description:
      'High-rate free-to-play modern server with no pay-to-win, no time-gated bossing and free cosmetics. Regional channels in the US, EU, SG and Oceania.',
    tags: ['Modern', 'High rate', 'No P2W'],
    online: 1477,
    onlineNote: 'GameTop.gg snapshot, Nov 20 2026',
    votes: 79,
    listedYear: 0,
    cover: 'ember',
    order: 7,
  },
  {
    id: 'slimetale',
    name: 'SlimeTale',
    website: 'https://slimetale.ms/',
    version: 'v72',
    era: 'classic',
    rates: '3x EXP · 2x meso · 1x drop · 4x quest',
    description:
      'Pre-Big Bang beta running v72 with Pirates, 4th Job, Temple of Time and Pink Bean. Adds QoL changes, Ironman rules and a modern launcher.',
    tags: ['Beta', 'v72', 'Ironman'],
    online: 11,
    onlineNote: 'slimetale.ms snapshot, Dec 18 2026',
    votes: 54,
    since: '2026',
    listedYear: 2026,
    cover: 'lime',
    order: 8,
  },
  {
    id: 'rien',
    name: 'Rien',
    website: 'https://www.rien.ms/',
    version: 'v264.4',
    era: 'modern',
    rates: undefined,
    description:
      'Modern v264.4 server with its own launcher, wiki and forum. For players who want current-era content and bosses.',
    tags: ['Modern', 'v264', 'Endgame'],
    online: 965,
    onlineNote: 'GameTop.gg snapshot, Nov 20 2026',
    votes: 47,
    listedYear: 0,
    cover: 'violet',
    order: 9,
  },
];

export function coverForName(name: string): CoverKey {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return COVER_KEYS[hash % COVER_KEYS.length];
}
