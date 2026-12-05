export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;
export type SleepFn = (ms: number) => Promise<void>;

export type CloudinaryResource = {
  public_id: string;
  format: string;
  bytes: number;
  created_at?: string;
  width?: number;
  height?: number;
  secure_url?: string;
};

export declare const MAX_RETRIES: number;
export declare function isValidFamilyId(id: unknown): boolean;
export declare function basicAuthHeader(apiKey: string, apiSecret: string): string;
export declare function listResources(opts: {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  familyId: string;
  fetchFn: FetchFn;
  sleep?: SleepFn;
}): Promise<CloudinaryResource[]>;
export declare function safeLocalPath(outDir: string, publicId: string, format: string, familyId: string): string;
export declare function downloadAll(opts: {
  resources: CloudinaryResource[];
  familyId: string;
  outDir: string;
  fetchFn: FetchFn;
  sleep?: SleepFn;
}): Promise<{ downloaded: number; skipped: number; total: number }>;
export declare function main(argv?: string[], env?: Record<string, string | undefined>): Promise<void>;
