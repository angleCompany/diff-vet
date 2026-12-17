import type { Rule } from './types';
import { silentDeletionRules } from './silent-deletion';
import { fakeTestRules } from './fake-tests';
import { languageRules } from './languages';
import { universalRules } from './universal';

export const RULES: Rule[] = [...silentDeletionRules, ...fakeTestRules, ...languageRules, ...universalRules];

export const RULE_IDS = RULES.map((r) => r.id);

export function ruleById(id: string): Rule | undefined {
  return RULES.find((r) => r.id === id);
}
