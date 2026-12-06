export declare const APP_DOCUMENT_PATHS: string[];
export declare const EMULATOR_ORIGINS: string[];
export declare const PRICES_ORIGIN: string;
export declare const WORKER_ORIGINS: string[];
export declare const EMBED_ORIGINS: string[];
export declare function parseCsp(value: string): Record<string, string[]>;
export declare function serializeCsp(directives: Record<string, string[]>): string;
export declare function withEmulatorOrigins<T>(config: T): T;
