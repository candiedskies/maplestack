import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { PROJECTS } from '../data/projects';
import { LAUNCH_STEPS, RESOURCES } from '../data/resources';
import { api, ApiError, isAbortError } from '../lib/api';
import { loadJson, removeKey, saveJson } from '../lib/storage';
import type {
  AccountServer,
  AccountState,
  AccountSubmission,
  AuthUser,
  SavedItems,
  SavedKind,
} from '../types';

export const SAVED_STORAGE_KEY = 'maplestack.saved.v1';
export const LAUNCH_PATH_STORAGE_KEY = 'maplestack.launchPath.v1';

const PROJECT_KEYS = new Set(PROJECTS.map((project) => project.repo));
const RESOURCE_KEYS = new Set(RESOURCES.map((resource) => resource.id));
const STEP_KEYS = new Set(LAUNCH_STEPS.map((step) => step.id));
const EMPTY_SAVED: SavedItems = { projects: [], resources: [] };
const ACCOUNT_LOADING_MESSAGE =
  'Your account is still loading. Try again in a moment.';
const ACCOUNT_UNAVAILABLE_MESSAGE =
  'Your account could not load. Try again from the Account page.';

export interface AccountContextValue {
  user: AuthUser | null;
  servers: AccountServer[];
  saved: SavedItems;
  progress: string[];
  submissions: AccountSubmission[];
  isAdmin: boolean;
  loading: boolean;
  ready: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  saveItem: (kind: SavedKind, id: string) => Promise<void>;
  removeItem: (kind: SavedKind, id: string) => Promise<void>;
  setStep: (stepId: string) => Promise<void>;
  clearStep: (stepId: string) => Promise<void>;
  applyLocal: () => Promise<void>;
}

const AccountContext = createContext<AccountContextValue | null>(null);

function uniqueStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (item): item is string => typeof item === 'string' && item.length > 0,
      ),
    ),
  ];
}

function readRawGuestSaved(): SavedItems {
  const raw = loadJson<unknown>(SAVED_STORAGE_KEY, null);
  if (typeof raw !== 'object' || raw === null) return { ...EMPTY_SAVED };
  const record = raw as Record<string, unknown>;
  return {
    projects: uniqueStrings(record.projects),
    resources: uniqueStrings(record.resources),
  };
}

function readGuestSaved(): SavedItems {
  const raw = readRawGuestSaved();
  return {
    projects: raw.projects.filter((key) => PROJECT_KEYS.has(key)),
    resources: raw.resources.filter((key) => RESOURCE_KEYS.has(key)),
  };
}

function readRawGuestProgress(): string[] {
  return uniqueStrings(loadJson<unknown>(LAUNCH_PATH_STORAGE_KEY, []));
}

function readGuestProgress(): string[] {
  return readRawGuestProgress().filter((stepId) => STEP_KEYS.has(stepId));
}

function writeGuestSaved(value: SavedItems): void {
  saveJson(SAVED_STORAGE_KEY, value);
}

function writeGuestProgress(value: string[]): void {
  saveJson(LAUNCH_PATH_STORAGE_KEY, value);
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [servers, setServers] = useState<AccountServer[]>([]);
  const [saved, setSaved] = useState<SavedItems>(readGuestSaved);
  const [progress, setProgress] = useState<string[]>(readGuestProgress);
  const [submissions, setSubmissions] = useState<AccountSubmission[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyAccountState = useCallback((state: AccountState) => {
    setUser(state.user);
    setServers(state.servers);
    setSaved(state.saved);
    setProgress(state.progress);
    setSubmissions(state.submissions);
    setIsAdmin(state.isAdmin);
    setReady(true);
    setError(null);
  }, []);

  const resetToGuest = useCallback(() => {
    setUser(null);
    setServers([]);
    setSaved(readGuestSaved());
    setProgress(readGuestProgress());
    setSubmissions([]);
    setIsAdmin(false);
    setReady(true);
    setError(null);
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setSaved(readGuestSaved());
    setProgress(readGuestProgress());

    api
      .getAccountState({ signal: controller.signal })
      .then((state) => {
        if (active) applyAccountState(state);
      })
      .catch((err: unknown) => {
        if (!active || isAbortError(err)) return;
        if (err instanceof ApiError && err.status === 401) {
          resetToGuest();
          return;
        }
        setError(
          err instanceof ApiError
            ? err.message
            : 'Could not load your account. Try again.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [applyAccountState, resetToGuest]);

  const refresh = useCallback(async () => {
    try {
      const state = await api.getAccountState();
      applyAccountState(state);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        resetToGuest();
        return;
      }
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not load your account. Try again.',
      );
      throw err;
    }
  }, [applyAccountState, resetToGuest]);

  const assertCanSave = useCallback(() => {
    if (loading) throw new Error(ACCOUNT_LOADING_MESSAGE);
    if (!ready) throw new Error(ACCOUNT_UNAVAILABLE_MESSAGE);
  }, [loading, ready]);

  const saveItem = useCallback(
    async (kind: SavedKind, id: string) => {
      assertCanSave();
      if (user) {
        const state = await api.addSavedItem(kind, id);
        applyAccountState(state);
        return;
      }
      const key = kind === 'project' ? 'projects' : 'resources';
      setSaved((current) => {
        if (current[key].includes(id)) return current;
        const next = { ...current, [key]: [...current[key], id] };
        writeGuestSaved(next);
        return next;
      });
    },
    [assertCanSave, user, applyAccountState],
  );

  const removeItem = useCallback(
    async (kind: SavedKind, id: string) => {
      assertCanSave();
      if (user) {
        const state = await api.removeSavedItem(kind, id);
        applyAccountState(state);
        return;
      }
      const key = kind === 'project' ? 'projects' : 'resources';
      setSaved((current) => {
        if (!current[key].includes(id)) return current;
        const next = {
          ...current,
          [key]: current[key].filter((item) => item !== id),
        };
        writeGuestSaved(next);
        return next;
      });
    },
    [assertCanSave, user, applyAccountState],
  );

  const setStep = useCallback(
    async (stepId: string) => {
      assertCanSave();
      if (user) {
        const state = await api.setStep(stepId);
        applyAccountState(state);
        return;
      }
      if (!STEP_KEYS.has(stepId)) return;
      setProgress((current) => {
        if (current.includes(stepId)) return current;
        const completed = new Set([...current, stepId]);
        const next = LAUNCH_STEPS.map((step) => step.id).filter((id) =>
          completed.has(id),
        );
        writeGuestProgress(next);
        return next;
      });
    },
    [assertCanSave, user, applyAccountState],
  );

  const clearStep = useCallback(
    async (stepId: string) => {
      assertCanSave();
      if (user) {
        const state = await api.clearStep(stepId);
        applyAccountState(state);
        return;
      }
      setProgress((current) => {
        if (!current.includes(stepId)) return current;
        const next = current.filter((id) => id !== stepId);
        writeGuestProgress(next);
        return next;
      });
    },
    [assertCanSave, user, applyAccountState],
  );

  const applyLocal = useCallback(async () => {
    const localSaved = readRawGuestSaved();
    const localProgress = readRawGuestProgress();
    try {
      const state = await api.mergeAccount({
        projects: localSaved.projects,
        resources: localSaved.resources,
        progress: localProgress,
      });
      applyAccountState(state);
      removeKey(SAVED_STORAGE_KEY);
      removeKey(LAUNCH_PATH_STORAGE_KEY);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        resetToGuest();
        return;
      }
      throw error;
    }
  }, [applyAccountState, resetToGuest]);

  const value: AccountContextValue = {
    user,
    servers,
    saved,
    progress,
    submissions,
    isAdmin,
    loading,
    ready,
    error,
    refresh,
    saveItem,
    removeItem,
    setStep,
    clearStep,
    applyLocal,
  };

  return (
    <AccountContext.Provider value={value}>{children}</AccountContext.Provider>
  );
}

export function useAccount(): AccountContextValue {
  const value = useContext(AccountContext);
  if (!value) {
    throw new Error('useAccount must be used inside AccountProvider.');
  }
  return value;
}
