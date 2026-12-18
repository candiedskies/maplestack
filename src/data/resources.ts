import type { LaunchStep, Resource, ResourceCategory } from '../types';

export const RESOURCE_CATEGORIES: ResourceCategory[] = [
  'Start here',
  'WZ & data',
  'Client dev',
  'Server dev',
  'Communities',
  'Reference',
];

export const RESOURCE_CATEGORY_KEY: Record<ResourceCategory, string> = {
  'Start here': 'start',
  'WZ & data': 'wz',
  'Client dev': 'client',
  'Server dev': 'server',
  Communities: 'community',
  Reference: 'reference',
};

export const RESOURCES: Resource[] = [
  {
    id: 'cosmic-handbook',
    title: 'Cosmic handbook & docs',
    provider: 'P0nk/Cosmic',
    url: 'https://github.com/P0nk/Cosmic/tree/master/handbook',
    category: 'Start here',
    type: 'Guide',
    description:
      'Setup notes and operating docs for the Cosmic v83 server. Start here if you want a working local base before you write code.',
    tags: ['v83', 'Java', 'Setup'],
  },
  {
    id: 'ragezone-tutorials',
    title: 'MapleStory tutorials',
    provider: 'RaGEZONE',
    url: 'https://forum.ragezone.com/community/maplestory-tutorials.428',
    category: 'Start here',
    type: 'Tutorials',
    description:
      'Community guides for compiling, configuring and launching servers across v55 through v117 and beyond. Useful when a README leaves a gap.',
    tags: ['All versions', 'Setup', 'Forum'],
  },
  {
    id: 'awesome-maplestory',
    title: 'awesome-maplestory',
    provider: 'MapleStoryUnity',
    url: 'https://github.com/MapleStoryUnity/awesome-maplestory',
    category: 'Start here',
    type: 'Index',
    description:
      'A broad curated list of emulators, clients, libraries, websites and art tools. Good for finding older projects that are not in this index.',
    tags: ['Curated', 'Emulators', 'Libraries'],
  },
  {
    id: 'wz-format-notes',
    title: 'WZ format notes',
    provider: 'Harepacker Resurrected',
    url: 'https://github.com/lastbattle/Harepacker-resurrected/tree/master/docs/wz-format',
    category: 'WZ & data',
    type: 'Spec',
    description:
      'In-tree documentation of the WZ container format, written by people who parse and edit it every day. Read before building your own reader.',
    tags: ['WZ', 'File format', 'Reference'],
  },
  {
    id: 'maplestory-io',
    title: 'MapleStory.IO',
    provider: 'maplestory.io',
    url: 'https://maplestory.io/',
    category: 'WZ & data',
    type: 'Data API',
    description:
      'A public REST API for browsing and rendering MapleStory data across many versions. Handy for prototypes and planners; check its terms before shipping.',
    tags: ['API', 'JSON', 'Rendering'],
  },
  {
    id: 'wzcomparerr2',
    title: 'WzComparerR2',
    provider: 'Kagamia',
    url: 'https://github.com/Kagamia/WzComparerR2',
    category: 'WZ & data',
    type: 'Tool',
    description:
      'Open an archive, render items and skills, and compare two versions side by side. One of the fastest ways to learn what lives inside a WZ file.',
    tags: ['Extractor', 'Diff', 'C#'],
  },
  {
    id: 'heavenclient',
    title: 'HeavenClient',
    provider: 'ryantpayton',
    url: 'https://github.com/ryantpayton/MapleStory-Client',
    category: 'Client dev',
    type: 'Reference client',
    description:
      'A from-scratch C client for v83. Read the build notes, then follow the networking and rendering code to see how a custom client connects.',
    tags: ['v83', 'C', 'From scratch'],
  },
  {
    id: 'openstory',
    title: 'OpenStory',
    provider: 'rdiol12',
    url: 'https://github.com/rdiol12/OpenStory',
    category: 'Client dev',
    type: 'Reference client',
    description:
      'A modern C++ v83 client for Cosmic with NX assets, OpenGL rendering and gamepad support. Active and well documented in the README.',
    tags: ['v83', 'C++', 'Cosmic'],
  },
  {
    id: 'valhalla',
    title: 'Valhalla protocol code',
    provider: 'Hucaru',
    url: 'https://github.com/Hucaru/Valhalla',
    category: 'Client dev',
    type: 'Protocol reference',
    description:
      'A small Go implementation of a v28 server and its packet handlers. Small enough to read end to end when you are learning the protocol.',
    tags: ['Go', 'v28', 'Packets'],
  },
  {
    id: 'cosmic-server',
    title: 'Cosmic server',
    provider: 'P0nk',
    url: 'https://github.com/P0nk/Cosmic',
    category: 'Server dev',
    type: 'Server base',
    description:
      'A maintained GMS v83 emulator in Java with Docker support. The usual first stop for a new v83 project and the base for many forks.',
    tags: ['v83', 'Java', 'Docker'],
  },
  {
    id: 'maplelib',
    title: 'MapleLib',
    provider: 'lastbattle',
    url: 'https://github.com/lastbattle/MapleLib',
    category: 'Server dev',
    type: 'Library',
    description:
      '.NET toolkit for WZ files and MapleStory packets. Use it to inspect how protocol packets are shaped before you write a handler.',
    tags: ['.NET', 'WZ', 'Packets'],
  },
  {
    id: 'ragezone-maplestory',
    title: 'MapleStory on RaGEZONE',
    provider: 'RaGEZONE',
    url: 'https://forum.ragezone.com/community/maplestory.425/',
    category: 'Communities',
    type: 'Forum',
    description:
      'The long-running hub for MapleStory private server releases, tutorials and troubleshooting. Busy, blunt and full of history.',
    tags: ['Forum', 'Releases', 'Help'],
  },
  {
    id: 'ragezone-dev',
    title: 'MapleStory Developments',
    provider: 'RaGEZONE',
    url: 'https://forum.ragezone.com/community/maplestory-developments.431/',
    category: 'Communities',
    type: 'Forum',
    description:
      'Packet structures, source changes, custom content and emulator internals. Go here for technical threads rather than general chat.',
    tags: ['Reverse engineering', 'Packets', 'Custom content'],
  },
  {
    id: 'ragezone-help',
    title: 'MapleStory Help',
    provider: 'RaGEZONE',
    url: 'https://forum.ragezone.com/community/maplestory-help.566',
    category: 'Communities',
    type: 'Forum',
    description:
      'Troubleshooting for connection errors, database problems, client crashes and configuration mistakes across many versions.',
    tags: ['Troubleshooting', 'Setup', 'Support'],
  },
  {
    id: 'nexon-openapi',
    title: 'NEXON Open API guide',
    provider: 'Nexon',
    url: 'https://openapi.nexon.com/en/guide',
    category: 'Reference',
    type: 'Official API',
    description:
      'Official docs and app-key setup for Nexon game data, including MapleStory character, union, guild and ranking endpoints in supported regions.',
    tags: ['KMS', 'TMS', 'MSEA'],
  },
  {
    id: 'maplestory-openapi-libs',
    title: 'maplestory.openapi SDKs',
    provider: 'SpiralMoon',
    url: 'https://github.com/SpiralMoon/maplestory.openapi',
    category: 'Reference',
    type: 'SDK',
    description:
      'Ready-made TypeScript, Java, C# and Python clients for the official API. Saves you from hand-writing requests for stats sites, bots and tools.',
    tags: ['TypeScript', 'Java', 'C# + Python'],
  },
];

export const LAUNCH_STEPS: LaunchStep[] = [
  {
    id: 'pick-base',
    title: 'Choose a base',
    description:
      'v83 has the deepest pool of docs and tools. Pick Valhalla for v28, BeiDou for a modern Cosmic fork, or Henesys if you want v95.',
    links: [
      { label: 'Cosmic', href: 'https://github.com/P0nk/Cosmic' },
      { label: 'Valhalla', href: 'https://github.com/Hucaru/Valhalla' },
      { label: 'BeiDou', href: 'https://github.com/BeiDouMS/BeiDou-Server' },
    ],
  },
  {
    id: 'own-data',
    title: 'Bring your own data',
    description:
      'Use game files you have the right to use. MapleStack does not link to WZ dumps, installers or extracted game assets.',
    links: [],
  },
  {
    id: 'learn-formats',
    title: 'Learn the formats',
    description:
      'Open an archive, compare two versions and understand WZ before you edit. Then trace the packet layer in a small server.',
    links: [
      {
        label: 'WZ format notes',
        href: 'https://github.com/lastbattle/Harepacker-resurrected/tree/master/docs/wz-format',
      },
      {
        label: 'WzComparerR2',
        href: 'https://github.com/Kagamia/WzComparerR2',
      },
      { label: 'Valhalla', href: 'https://github.com/Hucaru/Valhalla' },
    ],
  },
  {
    id: 'build-test',
    title: 'Build and test locally',
    description:
      'Pair a client with a local server. Use packet and signature tools only on machines and clients you control.',
    links: [
      {
        label: 'HeavenClient',
        href: 'https://github.com/ryantpayton/MapleStory-Client',
      },
      { label: 'MaplePE', href: 'https://github.com/zhyonc/MaplePE' },
      {
        label: 'MapleDumper-rs',
        href: 'https://github.com/TajuC/MapleDumper-rs',
      },
    ],
  },
  {
    id: 'launch',
    title: 'Harden, back up, launch',
    description:
      'Keep secrets out of config files, test database restores before you need them, respect every dependency license, and list your server when it is ready.',
    links: [{ label: 'Open the owners page', to: '/owners' }],
  },
];
