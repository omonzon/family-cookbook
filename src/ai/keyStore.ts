import { useSyncExternalStore } from 'react';
import { looksLikeGeminiKey, normalizeKeyInput } from './aiKeyFormat';
import type { ChosenModels, ModelCheckRecord } from './modelCheck';

export type KeyTier = 'free' | 'paid';

export interface PersonalAiKeyConfig {
  geminiKey: string;
  keyTier: KeyTier;
  chosenModels?: ChosenModels;
  modelCheck?: ModelCheckRecord;
}

const STORAGE_KEY = 'cookbook:aiKeyConfig';

const DEFAULT_CONFIG: PersonalAiKeyConfig = {
  geminiKey: '',
  keyTier: 'free',
};

let cachedRaw: string | null = null;
let cachedConfig: PersonalAiKeyConfig = DEFAULT_CONFIG;
const listeners = new Set<() => void>();

function readStorage(): PersonalAiKeyConfig {
  if (typeof window === 'undefined') return DEFAULT_CONFIG;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedConfig;
    cachedRaw = raw;
    if (!raw) {
      cachedConfig = DEFAULT_CONFIG;
      return cachedConfig;
    }
    const parsed = JSON.parse(raw) as Partial<PersonalAiKeyConfig>;
    cachedConfig = {
      geminiKey: typeof parsed.geminiKey === 'string' ? normalizeKeyInput(parsed.geminiKey) : '',
      keyTier: parsed.keyTier === 'paid' ? 'paid' : 'free',
      ...(parsed.chosenModels ? { chosenModels: parsed.chosenModels } : {}),
      ...(parsed.modelCheck ? { modelCheck: parsed.modelCheck } : {}),
    };
    return cachedConfig;
  } catch {
    return DEFAULT_CONFIG;
  }
}

function notify() {
  for (const cb of [...listeners]) {
    try {
      cb();
    } catch {
      // ignore
    }
  }
}

export function getAiKeyConfig(): PersonalAiKeyConfig {
  return readStorage();
}

export function saveAiKeyConfig(next: PersonalAiKeyConfig): void {
  const clean: PersonalAiKeyConfig = {
    geminiKey: normalizeKeyInput(next.geminiKey),
    keyTier: next.keyTier === 'paid' ? 'paid' : 'free',
    ...(next.chosenModels ? { chosenModels: next.chosenModels } : {}),
    ...(next.modelCheck ? { modelCheck: next.modelCheck } : {}),
  };
  cachedConfig = clean;
  try {
    const serialized = JSON.stringify(clean);
    cachedRaw = serialized;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, serialized);
    }
  } catch {
    // ignore storage errors
  }
  notify();
}

export function clearAiKeyConfig(): void {
  cachedConfig = DEFAULT_CONFIG;
  cachedRaw = null;
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  notify();
}

export function subscribeAiKeyConfig(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useAiKeyConfig(): PersonalAiKeyConfig {
  return useSyncExternalStore(subscribeAiKeyConfig, getAiKeyConfig, () => DEFAULT_CONFIG);
}

/**
 * Headers added to Worker `/ai/*` calls when the user has configured a personal Gemini API key.
 */
export function getCustomAiHeaders(path: string): Record<string, string> {
  const cfg = getAiKeyConfig();
  if (!cfg.geminiKey || !looksLikeGeminiKey(cfg.geminiKey)) return {};
  const headers: Record<string, string> = {
    'X-Custom-Gemini-Key': cfg.geminiKey,
  };
  const model =
    path === '/ai/advise'
      ? cfg.chosenModels?.chat || cfg.modelCheck?.chosenModels.chat
      : cfg.chosenModels?.extract || cfg.modelCheck?.chosenModels.extract;
  if (model && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(model)) {
    headers['X-Custom-Gemini-Model'] = model;
  }
  return headers;
}

