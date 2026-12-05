export declare const LOOKUPS_LIMIT: number;

export interface SecretViolation {
  file: string;
  line: number;
  kind: string;
  sample: string;
}

export interface SecretScanResult {
  filesScanned: number;
  violations: SecretViolation[];
}

export interface HelperDefSummary {
  name: string;
  scopePath: string;
  line: number;
}

export interface AllowRuleBudget {
  matchPath: string;
  methods: string;
  line: number;
  lookups: number;
}

export interface RulesAnalysisResult {
  helpers: HelperDefSummary[];
  allowRules: AllowRuleBudget[];
  maxLookups: number;
  violations: AllowRuleBudget[];
}

export declare function scanForSecrets(rootDir?: string): SecretScanResult;
export declare function analyzeFirestoreRules(rulesSource: string): RulesAnalysisResult;
export declare function runSecurityChecks(rootDir?: string): {
  ok: boolean;
  secrets: SecretScanResult;
  rules: RulesAnalysisResult;
};
