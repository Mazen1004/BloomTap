import type { Session } from './logic';

export interface Settings {
  durationMin: number;
  monthlyGoal: number;
}

export interface AppState {
  settings: Settings;
  sessions: Session[];
  active: Session | null;
}

const KEY = 'bloomtap:v1';

export const DEFAULT_STATE: AppState = {
  settings: { durationMin: 25, monthlyGoal: 60 },
  sessions: [],
  active: null,
};

// Used when localStorage is blocked (private mode, disabled storage).
let memory: string | null = null;

function fresh(): AppState {
  return { settings: { ...DEFAULT_STATE.settings }, sessions: [], active: null };
}

export function loadState(): AppState {
  let raw: string | null = memory;
  try {
    raw = localStorage.getItem(KEY) ?? memory;
  } catch {
    // fall back to memory
  }
  if (!raw) return fresh();
  try {
    const data = JSON.parse(raw) as Partial<AppState>;
    return {
      settings: { ...DEFAULT_STATE.settings, ...(data.settings ?? {}) },
      sessions: Array.isArray(data.sessions) ? data.sessions : [],
      active: data.active ?? null,
    };
  } catch {
    return fresh();
  }
}

export function saveState(state: AppState): void {
  const raw = JSON.stringify(state);
  memory = raw;
  try {
    localStorage.setItem(KEY, raw);
  } catch {
    // keep the in-memory copy
  }
}

/** Download everything as a JSON file. */
export function exportState(state: AppState): void {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bloomtap-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
