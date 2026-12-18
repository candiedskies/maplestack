import rawSnapshot from './repoStats.json' with { type: 'json' };
import type {
  Project,
  ProjectCategory,
  ProjectSeed,
  ProjectStatus,
  RepoSnapshotFile,
  RepoStats,
} from '../types';

const snapshot = rawSnapshot as unknown as RepoSnapshotFile;

export const REPO_SNAPSHOT_AT = snapshot.snapshotAt;

const FALLBACK_STATS: RepoStats = {
  stars: 0,
  forks: 0,
  issues: 0,
  language: 'Other',
  license: null,
  createdAt: '',
  pushedAt: '',
  archived: false,
  homepage: null,
};

const seeds: ProjectSeed[] = [
  {
    repo: 'P0nk/Cosmic',
    name: 'Cosmic',
    category: 'Server emulator',
    version: 'v83',
    summary:
      'The most widely used modern GMS v83 emulator. A Java base with Docker support, deep docs and a lineage back to OdinMS.',
    why: "Cosmic is the de facto starting point for new v83 servers. It is feature-rich, reasonably documented, and many 2026 projects in this index build on or target it, including SoloMapling, OpenStory and maplestory-wasm. Fork it to learn the full server stack or to ship your own world.",
    goodFor: [
      'Launching a v83 server',
      'Forking a maintained Java base',
      'Pairing with Cosmic-compatible clients',
    ],
    tags: ['Foundation', 'Docker', 'Java'],
  },
  {
    repo: 'tower-industries/AshesMS',
    name: 'AshesMS',
    category: 'Server emulator',
    version: 'v83',
    summary:
      'A Java v83 emulator derived from Cosmic, with its own build setup and tweaks. A small, readable example of forking the Cosmic base.',
    why: "AshesMS follows Cosmic's lineage but takes its own direction. It is a useful second reference when you want to compare how a fork changes the build, scripts and server layout. Activity has slowed, so check the commit history before depending on it.",
    goodFor: [
      'Comparing Cosmic forks',
      'Reading a Gradle-based setup',
      'Picking up a smaller codebase',
    ],
    tags: ['Cosmic fork', 'Gradle', 'Quiet'],
  },
  {
    repo: 'ronancpl/HeavenMS',
    name: 'HeavenMS',
    category: 'Server emulator',
    version: 'v83',
    summary:
      'The classic Java v83 emulator, archived in 2019 but still one of the most forked server codebases. Its docs and structure remain a core reference.',
    why: 'HeavenMS is the bridge between the original OdinMS lineage and modern forks like Cosmic. The repo is archived, so it is not a place for new features, but its docs, scripts and long-lived conventions are still worth reading before you design your own server.',
    goodFor: [
      'Understanding v83 server architecture',
      'Reading legacy docs and scripts',
      'Researching emulator lineage',
    ],
    tags: ['Archived', 'Reference', 'OdinMS lineage'],
  },
  {
    repo: 'BeiDouMS/BeiDou-Server',
    name: 'BeiDou Server',
    category: 'Server emulator',
    version: 'GMS',
    summary:
      'A Cosmic-derived GMS server from the BeiDou community, rebuilt on Java 21 and MySQL 8 with auto database setup, a REST API and Chinese docs.',
    why: 'BeiDou is a heavily worked-on Cosmic fork with modern tooling: OpenJDK 21, MySQL 8, automatic schema bootstrap, Swagger API routes and multi-language script and WZ paths. The README is mainly Chinese, so bring a translator. A strong pick if you want to study a more opinionated server stack.',
    goodFor: [
      'Studying a modern Cosmic fork',
      'Java 21 and MySQL 8 setups',
      'Multi-language server work',
    ],
    tags: ['Cosmic fork', 'Java 21', 'Chinese docs'],
  },
  {
    repo: 'Hucaru/Valhalla',
    name: 'Valhalla',
    category: 'Server emulator',
    version: 'v28',
    summary:
      'A compact Golang server for v28, the early beta era of MapleStory. A clean protocol read without the weight of a full Java stack.',
    why: 'Valhalla implements a small, older version of the game in Go. That makes it easy to follow login, world and packet handling end to end. It is not a feature-complete modern server, but it is one of the clearest codebases for learning how the client and server talk.',
    goodFor: [
      'Learning the login and world flow',
      'Reading Go networking code',
      'Researching early MapleStory versions',
    ],
    tags: ['Go', 'Minimal', 'Protocol reference'],
  },
  {
    repo: 'sgessa/ms2ex',
    name: 'ms2ex',
    category: 'Server emulator',
    version: 'MapleStory 2',
    summary:
      'A MapleStory 2 server emulator written in Elixir. A rare public look at MS2 server internals, with active commits through late 2026.',
    why: 'Almost all public emulator work targets the 2D MapleStory. ms2ex goes after MapleStory 2 instead, using Elixir and the BEAM for a concurrent, message-driven server. It is early and issue-heavy, which makes it a good place to contribute if you want a less crowded problem space.',
    goodFor: [
      'Exploring MapleStory 2 emulation',
      'Contributing to a niche emulator',
      'Reading Elixir game-server code',
    ],
    tags: ['Elixir', 'MapleStory 2', 'Experimental'],
  },
  {
    repo: 'Descended/Henesys',
    name: 'Henesys',
    category: 'Server emulator',
    version: 'v95',
    summary:
      'An independent Java emulator for v95. A useful reference for post-Big Bang packets, jobs and content.',
    why: 'Most public v83 sources stop before Big Bang changed the game. Henesys targets v95, with the newer jobs and systems that came with it. Development slowed after late 2025, so treat it as a reference or a starting point you are ready to revive.',
    goodFor: [
      'Post-Big Bang reference work',
      'v95 packet and job research',
      'Starting a v95 fork',
    ],
    tags: ['Post-Big Bang', 'Java', 'Quiet'],
  },
  {
    repo: 'Toxocious/Moonlight',
    name: 'Moonlight',
    category: 'Server emulator',
    version: 'v214',
    summary:
      'Source code for a GMS v214 server, now archived. A substantial reference for modern-version packets, systems and server structure.',
    why: 'Moonlight is one of the few public looks at a v214 server. It covers modern systems that never existed in v83, making it valuable for research even though the repo is archived and not maintained. Read the license before reusing code.',
    goodFor: [
      'Studying modern-version systems',
      'v214 packet reference',
      'Understanding high-version architecture',
    ],
    tags: ['Archived', 'Modern', 'Reference'],
  },
  {
    repo: 'mainlandhero/maplestory-classic-server',
    name: 'MapleCW',
    category: 'Server emulator',
    version: 'mscw (2026)',
    summary:
      'A Rust emulator for the January 2026 MapleStory Classic World client. Built for local testing only, with no game content in the repo.',
    why: 'MapleCW reverse-engineers the 2026 MapleStory Classic World client for local interoperability testing. The repo holds source, protocol notes and packet research, not client binaries or assets. It is an early but fascinating snapshot of work on the newest classic client.',
    goodFor: [
      'Researching the 2026 Classic World client',
      'Reading Rust packet code',
      'Local interoperability testing',
    ],
    tags: ['Rust', '2026', 'Local testing'],
  },
  {
    repo: 'neeerp/RustMS',
    name: 'RustMS',
    category: 'Server emulator',
    version: 'v83',
    summary:
      'A from-scratch Rust server with a packet layer, database, integration harness and client folder. Very work-in-progress and very readable.',
    why: 'RustMS is an ongoing experiment in rebuilding the server end in Rust. It includes its own packet, crypto, database and runtime crates plus an integration harness, so you can follow the layers without jumping through unrelated code. Expect rough edges.',
    goodFor: [
      'Learning server internals in Rust',
      'Watching a from-scratch build grow',
      'Borrowing structure for a new emulator',
    ],
    tags: ['Rust', 'From scratch', 'WIP'],
  },
  {
    repo: 'ryantpayton/MapleStory-Client',
    name: 'HeavenClient',
    category: 'Client',
    version: 'v83',
    summary:
      'A from-scratch C client for v83 servers such as HeavenMS. The base for several ports in this index, including Android.',
    why: 'HeavenClient replaces the original v83 client with original code and loads NX data at runtime. It supports login, character select, combat, quests and more, and its ports target Android and handheld hardware. You still need your own game data.',
    goodFor: [
      'Playing on v83 servers with a custom client',
      'Learning client networking',
      'Porting to phones and handhelds',
    ],
    tags: ['C', 'From scratch', 'Foundation'],
  },
  {
    repo: 'rdiol12/OpenStory',
    name: 'OpenStory',
    category: 'Client',
    version: 'v83',
    summary:
      'A resurrected C++ v83 client built for Cosmic servers, with active development and an experimental PS5 branch.',
    why: 'OpenStory aims for a full v83 client in modern C++, with NX assets, OpenGL rendering, gamepad support, right-to-left text and a long feature list. It is one of the most active client projects in the index, with commits through December 2026.',
    goodFor: [
      'Pairing a custom client with Cosmic',
      'Reading a modern C++ client',
      'Following experimental console ports',
    ],
    tags: ['C++', 'Cosmic', 'Active'],
  },
  {
    repo: 'nmnsnv/maplestory-wasm',
    name: 'MapleStory WASM',
    category: 'Client',
    version: 'v83',
    summary:
      'A WebAssembly build of the v83 client that runs in the browser against Cosmic. Docker files included; you supply the game data.',
    why: 'maplestory-wasm packages a v83 client, local web services and Docker entrypoints so the game can run in a browser tab. It targets Cosmic and does not ship the WZ assets. A practical base for browser-based server launchers.',
    goodFor: [
      'Browser-based v83 clients',
      'Dockerized local setups',
      'Cosmic front ends',
    ],
    tags: ['WebAssembly', 'Browser', 'Docker'],
  },
  {
    repo: 'Elem8100/MapleNecrocer',
    name: 'MapleNecrocer',
    category: 'Client',
    version: 'Custom',
    summary:
      'A C# MapleStory client emulator with 64-bit support, direct WZ loading and map animation and particle rendering.',
    why: "MapleNecrocer recreates a MapleStory GM client in C#, replacing an older 32-bit Delphi tool. It auto-detects the WZ region, reads newer and older archives, and renders map skeletons and particles. Useful for testing maps, NPCs and content without patching the retail client.",
    goodFor: [
      'Browsing maps and animations',
      'Testing custom WZ content',
      'Building GM-style tools',
    ],
    tags: ['C#', 'Client emulator', 'Windows'],
  },
  {
    repo: 'wuzekang/maple-rs',
    name: 'Maple RS',
    category: 'Client',
    version: 'v083',
    summary:
      'An experimental Rust rebuild of the GMS v083 client with its own editor crate. Early proof of concept, not yet playable.',
    why: 'Maple RS explores what a v083 client looks like in a modern Rust stack: taffy for layout, SDL3 for rendering and cosmic-text for type. The README calls it a proof of concept that is not yet playable, so treat it as a learning project and a signal of where client work is heading.',
    goodFor: [
      'Following Rust game-client experiments',
      'Reading a UI and editor layout in Rust',
      'Research, not production play',
    ],
    tags: ['Rust', 'Experimental', 'SDL3'],
  },
  {
    repo: 'kjvenalainen/OpenStoryRS',
    name: 'OpenStoryRS',
    category: 'Client',
    version: 'v83',
    summary:
      'A full Rust port of the OpenStory v83 client, targeting macOS, Windows and WASM. Newly public and moving quickly.',
    why: "OpenStoryRS ports OpenStory's C++ client to Rust on macOS and Windows, reusing existing NX assets and the v83 protocol. It has a published port plan and frequent commits, making it one of the freshest client codebases to watch.",
    goodFor: [
      'Rust client development',
      'Cross-platform v83 play',
      'Contributing early to a new port',
    ],
    tags: ['Rust', 'Port', 'New'],
  },
  {
    repo: 'MapleRecompile/ReMaple',
    name: 'ReMaple',
    category: 'Client',
    version: 'v083',
    summary:
      'A static recompile of the GMS v083 client for macOS arm64 and browsers using WebAssembly and WebGPU. Brand new and experimental.',
    why: 'ReMaple takes a very different route from a from-scratch client: it statically recompiles the original v083 client for new targets. The repo supports macOS arm64 and a WASM build and asks you to bring your own 17 WZ files. Newly published and worth watching.',
    goodFor: [
      'Following static recompilation research',
      'Mac and browser experiments',
      'Understanding v083 data requirements',
    ],
    tags: ['Static recompile', 'WASM', 'macOS'],
  },
  {
    repo: 'Joseph1010805/HeavenClient-Android',
    name: 'LocalStory',
    category: 'Client',
    version: 'v83',
    summary:
      'An Android port of HeavenClient for phones and handhelds, with an optional on-device server. Code only; no game data.',
    why: 'LocalStory brings HeavenClient to Android devices and can even host the server itself so one handheld becomes the world. The README is candid about requiring two sets of legally obtained game files for the full experience. A fun, focused port.',
    goodFor: [
      'MapleStory on Android handhelds',
      'Local multiplayer experiments',
      'Studying a client port',
    ],
    tags: ['Android', 'HeavenClient port', 'Handheld'],
  },
  {
    repo: 'lastbattle/Harepacker-resurrected',
    name: 'Harepacker Resurrected',
    category: 'Developer tool',
    version: 'WZ toolkit',
    summary:
      'The all-in-one WZ archive and map editor. Read, edit and repack client data, with active maintenance and format docs in-tree.',
    why: "Harepacker Resurrected is the main GUI for opening WZ archives, editing map data and exporting or repacking files. It is actively maintained through late 2026 and its docs include WZ format references that other projects rely on. It runs on Windows with .NET.",
    goodFor: [
      'Editing WZ archives',
      'Building and changing maps',
      'Reading the WZ format docs',
    ],
    tags: ['C#', '.NET', 'Map editor'],
  },
  {
    repo: 'Kagamia/WzComparerR2',
    name: 'WzComparerR2',
    category: 'Developer tool',
    version: 'WZ toolkit',
    summary:
      'A long-running WZ extractor and comparer. Diff versions, render items and skills, and browse archive contents with ease.',
    why: "WzComparerR2 has been the community's go-to WZ viewer since 2015. Its comparison mode is especially useful for seeing what changed between two client versions, and its renderers make item, skill and map data easy to inspect without writing code.",
    goodFor: [
      'Comparing client versions',
      'Previewing skills and items',
      'Inspecting WZ contents',
    ],
    tags: ['C#', 'Extractor', 'Diff'],
  },
  {
    repo: 'lastbattle/MapleLib',
    name: 'MapleLib',
    category: 'Library',
    version: 'Library',
    summary:
      'A .NET library for parsing, editing and writing WZ archives and handling MapleStory protocol packets. The engine under many other tools.',
    why: 'MapleLib powers Harepacker and other tools. It handles WZ archives, raw IMG files, list files, encryption and packet reading and writing across versions. If you are building a .NET tool, start here before writing your own parser.',
    goodFor: [
      'Building .NET WZ tools',
      'Packet read and write helpers',
      'Working with IMG and pack files',
    ],
    tags: ['C#', '.NET', 'Protocol + WZ'],
  },
  {
    repo: 'Leonana69/wz-python',
    name: 'wz-python',
    category: 'Developer tool',
    version: 'WZ toolkit',
    summary:
      'A from-scratch cross-platform WZ reader and editor with a local Flask browser, character builder and map tools. No .NET runtime needed.',
    why: 'wz-python parses both legacy 32-bit WZ containers and the newer 64-bit pack layout, then wraps that parser in a local web UI for browsing, character building and legacy map composition. It is young but already useful for Python-first workflows.',
    goodFor: [
      'Python WZ workflows',
      'Browsing archives without .NET',
      'Map and character experiments',
    ],
    tags: ['Python', 'Browser UI', 'Map builder'],
  },
  {
    repo: 'xkiro-dev/MapleBench',
    name: 'MapleBench Workbench',
    category: 'Developer tool',
    version: 'WZ toolkit',
    summary:
      'A visual WZ workbench for bulk search, audit, repair, version-to-version porting and backup-first verified saves.',
    why: 'MapleBench Workbench focuses on maintaining large custom data sets safely: bulk edits, audits, repairs and porting between versions, with backups and verification built into the save flow. Use it when your WZ edits go beyond one-off changes.',
    goodFor: [
      'Maintaining large WZ projects',
      'Porting data across versions',
      'Auditing custom archives',
    ],
    tags: ['C#', 'Audit', 'Porting'],
  },
  {
    repo: 'spd789562/MapleSalon2',
    name: 'MapleSalon2',
    category: 'Developer tool',
    version: 'Customization',
    summary:
      'A desktop tool for previewing hair, face and item dye results from local WZ files. Handy for cosmetic and customization work.',
    why: 'MapleSalon2 is a focused Tauri app for previewing character cosmetics and dye (coloring prism) results from your own WZ files. It is small, actively maintained and a good example of building a modern desktop UI over WZ data.',
    goodFor: [
      'Previewing hairstyles and faces',
      'Checking dye results',
      'Learning Tauri and WZ integration',
    ],
    tags: ['Tauri', 'TypeScript', 'Cosmetics'],
  },
  {
    repo: 'zhyonc/MaplePE',
    name: 'MaplePE',
    category: 'Developer tool',
    version: 'Packet tool',
    summary:
      'A C++ packet editor that parses packet structures and sends custom packets to the client. A practical companion for protocol work.',
    why: 'MaplePE lets you inspect packet structures and inject crafted packets into a running client, which is useful when validating a server handler or exploring how the client reacts. Treat it as a research tool and test on your own client and server.',
    goodFor: [
      'Testing packet handlers',
      'Learning packet structures',
      'Local protocol research',
    ],
    tags: ['C++', 'Packets', 'Reverse engineering'],
  },
  {
    repo: 'TajuC/MapleDumper-rs',
    name: 'MapleDumper-rs',
    category: 'Developer tool',
    version: 'Client research',
    summary:
      'A Rust signature and offset toolkit for MapleStory clients: masked scanner, relocation-aware signature maker, CLI and desktop workspace.',
    why: 'MapleDumper-rs bundles the pattern-scanning work client researchers repeat after every patch: an AVX2-accelerated masked scanner, a relocation-aware signature maker and both CLI and desktop interfaces. It targets research and tooling, not gameplay automation.',
    goodFor: [
      'Finding client signatures and offsets',
      'Building update-resilient tools',
      'Rust-based reversing utilities',
    ],
    tags: ['Rust', 'Signatures', 'Offsets'],
  },
  {
    repo: 'SpiralMoon/maplestory.openapi',
    name: 'maplestory.openapi',
    category: 'Library',
    version: 'Official API',
    summary:
      'Official Nexon MapleStory OpenAPI clients for TypeScript, Java, C# and Python. Covers KMS, TMS and MSEA data.',
    why: "This library wraps every API published in Nexon's official MapleStory OpenAPI docs, including character, union, guild, ranking and scheduler endpoints. It is for official regional data (KMS, TMS, MSEA), not private-server state, and is useful for stats sites, Discord bots and companion apps.",
    goodFor: [
      'Building companion apps and bots',
      'Fetching official rankings and character data',
      'Multi-language SDK support',
    ],
    tags: ['TypeScript', 'Java', 'C# + Python'],
  },
  {
    repo: 'toyobayashi/wz',
    name: 'wz',
    category: 'Library',
    version: 'Library',
    summary:
      'A TypeScript WZ reader for Node.js and browsers. Archived, but still a compact reference for parsing WZ data in JavaScript.',
    why: 'toyobayashi/wz shows how to read WZ archives from Node or the browser in TypeScript. The project is archived and has no license file, so review it for ideas rather than copying code into a product. Useful for web-based data explorers.',
    goodFor: [
      'Reading WZ data from JavaScript',
      'Browser-side data tools',
      'Learning WZ structure in TypeScript',
    ],
    tags: ['TypeScript', 'WZ reader', 'Archived'],
  },
  {
    repo: 'MadaraGameDev/SoloMapling',
    name: 'SoloMapling',
    category: 'AI & research',
    version: 'v83',
    summary:
      'A Cosmic-based framework that spawns hundreds of autonomous bots to populate a v83 world. Purely server-side, no client mods.',
    why: 'SoloMapling is the breakout 2026 experiment in this index: it spawns real character objects that wander towns, run shops, play minigames and chat like players. Because the bots live in the server, unmodified clients can play alongside them. Built on Cosmic.',
    goodFor: [
      'Populating a quiet server',
      'Researching simulated players',
      'Building on Cosmic systems',
    ],
    tags: ['Cosmic fork', 'AI players', '2026'],
  },
  {
    repo: 'themrzmaster/augurms',
    name: 'AugurMS',
    category: 'AI & research',
    version: 'v83',
    summary:
      'A v83 server with an LLM-driven Game Master, plus a Next.js admin dashboard, Electron launcher and MCP tools.',
    why: 'AugurMS explores an AI-managed world: a Game Master service watches and runs the game while operators use a Next.js dashboard. The repo spans server, launcher, dashboard and MCP tools, making it a full-stack reference even if you do not want the AI layer.',
    goodFor: [
      'Full-stack private server architecture',
      'Experimenting with AI game masters',
      'Next.js dashboards for servers',
    ],
    tags: ['Cosmic fork', 'LLM game master', 'Full stack'],
  },
  {
    repo: 'dmarzzz/maplebench',
    name: 'MapleBench Agents',
    category: 'AI & research',
    version: 'v83',
    summary:
      'An experiment harness for running AI agents through real client sessions via a Cosmic bridge, with replay rendering and XP verification.',
    why: 'MapleBench Agents runs real clients through bounded model-generated keyboard programs, logs in and out, and verifies persisted XP. It is a research preview with no model ranking yet. Read it if you are interested in agent evaluation, replay tooling or safe automation experiments.',
    goodFor: [
      'Agent evaluation research',
      'Cosmic control bridges',
      'Replay and verification tooling',
    ],
    tags: ['Python', 'Agent eval', 'Research'],
  },
  {
    repo: 'lastbattle/WzImg-MCP-Server',
    name: 'WzImg MCP Server',
    category: 'AI & research',
    version: 'MCP',
    summary:
      'An MCP server that gives AI agents 74 tools to read, analyze, modify and export WZ, IMG and PACK data.',
    why: 'WzImg-MCP-Server connects local WZ, IMG and PACK files to MCP-capable AI agents. It exposes 74 tools for reading, auditing, editing and exporting data, which makes it a practical bridge between the WZ tool ecosystem and AI-assisted workflows.',
    goodFor: [
      'AI-assisted WZ inspections',
      'Scripting bulk archive tasks',
      'Experimenting with MCP tooling',
    ],
    tags: ['C#', 'MCP', 'AI tooling'],
  },
];

export const PROJECT_CATEGORIES: ProjectCategory[] = [
  'Server emulator',
  'Client',
  'Developer tool',
  'Library',
  'AI & research',
];

export const CATEGORY_KEY: Record<ProjectCategory, string> = {
  'Server emulator': 'server',
  Client: 'client',
  'Developer tool': 'tool',
  Library: 'library',
  'AI & research': 'ai',
};

export const STATUS_LABEL: Record<ProjectStatus, string> = {
  archived: 'Archived',
  active: 'Active',
  recent: 'Recent',
  quiet: 'Quiet',
};

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export const PROJECTS: Project[] = seeds.map((seed) => {
  const stats = snapshot.stats[seed.repo] ?? FALLBACK_STATS;
  const owner = seed.repo.split('/')[0];
  return {
    ...seed,
    id: slugify(seed.name),
    owner,
    stats,
  };
});

export const PROJECTS_BY_REPO: Record<string, Project> = Object.fromEntries(
  PROJECTS.map((project) => [project.repo, project]),
);
