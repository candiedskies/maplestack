export type ProjectCategory =
  'Server emulator' | 'Client' | 'Developer tool' | 'Library' | 'AI & research';

export interface RepoStats {
  stars: number;
  forks: number;
  issues: number;
  language: string;
  license: string | null;
  createdAt: string;
  pushedAt: string;
  archived: boolean;
  homepage: string | null;
}

export interface RepoSnapshotFile {
  snapshotAt: string;
  source: string;
  stats: Record<string, RepoStats>;
}

export interface ProjectSeed {
  repo: string;
  name: string;
  category: ProjectCategory;
  version: string;
  summary: string;
  why: string;
  goodFor: string[];
  tags: string[];
}

export interface Project extends ProjectSeed {
  id: string;
  owner: string;
  stats: RepoStats;
}

export interface ProjectsResponse {
  projects: Project[];
  statsUpdatedAt: string | null;
}

export type ProjectStatus = 'archived' | 'active' | 'recent' | 'quiet';

export type ResourceCategory =
  | 'Start here'
  | 'WZ & data'
  | 'Client dev'
  | 'Server dev'
  | 'Communities'
  | 'Reference';

export interface Resource {
  id: string;
  title: string;
  provider: string;
  url: string;
  category: ResourceCategory;
  type: string;
  description: string;
  tags: string[];
}

export interface StepLink {
  label: string;
  href?: string;
  to?: string;
}

export interface LaunchStep {
  id: string;
  title: string;
  description: string;
  links: StepLink[];
}

export type ServerEra = 'classic' | 'postbb' | 'modern';

export type CoverKey =
  | 'gold'
  | 'royal'
  | 'berry'
  | 'ink'
  | 'ocean'
  | 'sky'
  | 'ember'
  | 'lime'
  | 'violet';

export interface ServerListing {
  id: string;
  name: string;
  website: string;
  version: string;
  era: ServerEra;
  rates?: string;
  description: string;
  tags: string[];
  online: number | null;
  onlineNote?: string;
  votes: number;
  since?: string;
  listedYear: number;
  cover: CoverKey;
  order: number;
  isCustom?: boolean;
}

/* Public API and account dashboard types */

export interface PublicServer {
  id: string;
  name: string;
  website: string;
  version: string;
  era: ServerEra;
  rates?: string;
  description: string;
  tags: string[];
  online: number | null;
  onlineNote?: string;
  votes: number;
  since?: string;
  listedYear: number;
  cover: CoverKey;
  order: number;
  isCustom: boolean;
}

export interface ToplistResponse {
  servers: PublicServer[];
  votedAt: Record<string, string>;
  myVotes: number;
  cooldownMs: number;
}

export interface VoteResponse {
  votes: number;
  votedAt: string;
  myVotes: number;
}

export interface ServerDraft {
  name: string;
  website: string;
  version: string;
  era: ServerEra;
  rates: string;
  description: string;
  tags: string[];
}

export interface AuthUser {
  email: string;
  createdAt: string;
}

export interface AccountServer extends PublicServer {
  hidden: boolean;
}

export type SavedKind = 'project' | 'resource';

export interface SavedItems {
  projects: string[];
  resources: string[];
}

export type SubmissionKind = 'project' | 'resource';
export type SubmissionStatus = 'pending' | 'approved' | 'rejected';

export interface ProjectSubmissionPayload {
  name: string;
  repo: string;
  category: ProjectCategory;
  summary: string;
  notes?: string;
}

export interface ResourceSubmissionPayload {
  title: string;
  url: string;
  category: ResourceCategory;
  description: string;
  notes?: string;
}

export type SubmissionDraft =
  | ({ kind: 'project' } & ProjectSubmissionPayload)
  | ({ kind: 'resource' } & ResourceSubmissionPayload);

export interface AccountSubmission {
  id: string;
  kind: SubmissionKind;
  targetKey: string;
  payload: Record<string, unknown>;
  status: SubmissionStatus;
  staffNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface ModerationSubmission extends AccountSubmission {
  userEmail: string;
}

export type ProjectCandidateStatus = 'pending' | 'approved' | 'rejected';

export interface DiscoveredProjectCandidate {
  id: string;
  repo: string;
  name: string;
  category: ProjectCategory;
  version: string;
  summary: string;
  why: string;
  goodFor: string[];
  tags: string[];
  topics: string[];
  stats: RepoStats;
  status: ProjectCandidateStatus;
  discoveredAt: string;
  reviewedAt: string | null;
}

export interface DiscoveryScanSummary {
  at: string;
  status: 'ok' | 'error';
  fetched: number;
  matched: number;
  added: number;
  existing: number;
  error?: string;
}

export interface StatsRefreshSummary {
  at: string;
  status: 'ok' | 'partial' | 'error';
  considered: number;
  refreshed: number;
  failed: number;
  error?: string;
  rateLimited?: boolean;
}

export interface ProjectCandidateCounts {
  pending: number;
  approved: number;
  rejected: number;
}

export interface ProjectCandidatesResponse {
  candidates: DiscoveredProjectCandidate[];
  counts: ProjectCandidateCounts;
  scan: DiscoveryScanSummary | null;
  statsRefresh: StatsRefreshSummary | null;
  intervalHours: number;
  hasToken: boolean;
}

export interface AccountState {
  user: AuthUser;
  servers: AccountServer[];
  saved: SavedItems;
  progress: string[];
  submissions: AccountSubmission[];
  isAdmin: boolean;
}

export interface AnalyticsDay {
  day: string;
  views: number;
  clicks: number;
  votes: number;
}

export interface AnalyticsResponse {
  server: { id: string; name: string };
  days: number;
  totals: {
    views: number;
    clicks: number;
    votes: number;
    clickRate: number;
  };
  series: AnalyticsDay[];
}
