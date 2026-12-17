export { parseDiff } from './diff/parse';
export { getDiff } from './diff/git';
export { analyze, summarize, scoreOf, verdictOf, exitCodeFor, VERSION, type AnalyzeOptions } from './analyze';
export { RULES, RULE_IDS, ruleById } from './rules';
export { renderText } from './report/text';
export { renderJson } from './report/json';
export { renderGithubPr, renderMarkdownSummary } from './report/github';
export type {
  AnalysisResult,
  DiffLine,
  FailOn,
  FileDiff,
  Finding,
  Hunk,
  OutputFormat,
  Severity,
  Summary,
} from './types';
