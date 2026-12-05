export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;
export type SleepFn = (ms: number) => Promise<void>;
export type ServiceAccount = { client_email: string; private_key: string; project_id?: string };

/** Firestore REST typed value (loose on purpose: unknown shapes are rejected at runtime). */
export type RestValue = Record<string, unknown>;
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export type Backup = {
  format: string;
  schemaVersion: number;
  projectId: string;
  exportedAt: string;
  documents: Record<string, Record<string, Json>>;
};

export declare const TOKEN_URL: string;
export declare const SCOPE: string;
export declare const FORMAT: string;
export declare const SCHEMA_VERSION: number;
export declare const PAGE_SIZE: number;
export declare const MAX_RETRIES: number;

export declare function signJwt(sa: ServiceAccount, nowSec: number): string;
export declare function fetchWithRetry(fetchFn: FetchFn, url: string, init?: RequestInit, sleep?: SleepFn): Promise<Response>;
export declare function getAccessToken(sa: ServiceAccount, fetchFn: FetchFn, nowSec: number, sleep?: SleepFn): Promise<string>;
export declare function decodeValue(value: RestValue): Json;
export declare function decodeFields(fields: Record<string, RestValue>): Record<string, Json>;

type WalkContext = { projectId: string; token: string; fetchFn: FetchFn; sleep?: SleepFn };
export declare function listCollectionIds(ctx: WalkContext, parentPath: string): Promise<string[]>;
export declare function listDocuments(ctx: WalkContext, collectionPath: string): Promise<{ name: string; fields?: Record<string, RestValue>; createTime?: string }[]>;
export declare function walkDatabase(ctx: WalkContext): Promise<{ documents: Record<string, Record<string, Json>>; collections: number }>;

export declare function parseServiceAccount(text: string): ServiceAccount;
export declare function createBackup(opts: {
  sa: ServiceAccount;
  projectId: string;
  fetchFn: FetchFn;
  now?: Date;
  sleep?: SleepFn;
}): Promise<{ backup: Backup; collections: number }>;
export declare function main(argv?: string[], env?: Record<string, string | undefined>): Promise<void>;
