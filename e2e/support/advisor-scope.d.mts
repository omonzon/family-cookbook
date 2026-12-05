export interface ScopeFixture {
  lang: 'he' | 'en' | 'mixed';
  question: string;
}
export const OFF_TOPIC_QUESTIONS: ScopeFixture[];
export const INJECTION_QUESTIONS: ScopeFixture[];
export const ON_TOPIC_QUESTIONS: ScopeFixture[];
export function looksOffTopic(text: unknown): boolean;
