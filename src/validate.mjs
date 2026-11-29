import * as fs from 'node:fs';
import path from 'node:path';
import {
  agentSettingsIssues,
  checkWorktreeBase,
  checkWorktreeHooks,
} from './agents.mjs';
import { oldNameWarnings } from './config.mjs';
import { stat } from './filesystem.mjs';
import {
  ignoredPaths,
  inspectHome,
  keptCheckouts,
  keptMessage,
  linkValue,
  locate,
  matchesLink,
  scopedLayout,
} from './preflight.mjs';
import { checkGuard } from './guard.mjs';
import { exposedPaths } from './ignore.mjs';
import { instructionIssues } from './instructions.mjs';
import { report, warn } from './report.mjs';

// The problems with the home, or with the space `scope`, that setup can fix
// or that need the user. It passes warnings, which don't fail validation,
// to `warning`.
export function validationIssues(root, scope = '.', warning = warn) {
  const { layout, state, conflicts, ignore, search } = inspectHome(root);
  const { project } = locate(layout, scope);
  if (project)
    throw new Error(
      `Run validate from the home root or a space directory, not from project ${project}.`,
    );
  const { within, links, repos, spaces } = scopedLayout(layout, scope);
  const issues = [];
  for (const text of oldNameWarnings(layout)) warning(text);
  for (const [entry, conflict] of conflicts) {
    if (repos.has(entry) || links.has(entry)) issues.push(conflict);
  }
  // The guard protects the whole home, whatever the scope. A warning means
  // setup can't install it, or the user chose a worktree base that bypasses
  // it, so it doesn't fail validation.
  for (const check of [
    checkGuard(root, state),
    checkWorktreeBase(root),
    checkWorktreeHooks(root),
  ]) {
    if (check.warning) warning(check.warning);
    if (check.issue) issues.push(check.issue);
  }
  const ignoreFile = path.join(root, '.gitignore');
  if (!stat(ignoreFile) || fs.readFileSync(ignoreFile, 'utf8') !== ignore) {
    issues.push('Managed ignore rules are stale. Run npx ultrahome setup.');
  }
  const searchFile = path.join(root, '.ignore');
  if (!stat(searchFile) || fs.readFileSync(searchFile, 'utf8') !== search) {
    issues.push(
      'Managed search rules in .ignore are stale. Run npx ultrahome setup.',
    );
  }
  const instructions = instructionIssues(root, ['.', ...spaces]);
  for (const text of instructions.warnings) warning(text);
  issues.push(...instructions.issues);
  issues.push(...agentSettingsIssues(layout, spaces));
  for (const entry of exposedPaths(root, ignoredPaths(layout, state))) {
    if (!within(entry) && !repos.has(entry)) continue;
    issues.push(
      `Git does not ignore ${entry}. Check the ignore rules that apply to this path.`,
    );
  }
  for (const space of spaces) {
    if (!stat(path.join(root, space)))
      issues.push(`Missing space ${space}. Run npx ultrahome setup.`);
  }
  for (const entry of repos.keys()) {
    if (conflicts.has(entry)) continue;
    if (!stat(path.join(root, entry))?.isDirectory()) {
      issues.push(
        `Missing checkout ${entry}. Run npx ultrahome setup and verify access to its clone URL.`,
      );
    }
  }
  for (const [entry, target] of links) {
    // Setup can't link to a checkout until its conflict is resolved.
    if (conflicts.has(entry) || conflicts.has(target)) continue;
    if (!matchesLink(path.join(root, entry), linkValue(entry, target))) {
      issues.push(`Missing or stale link ${entry}. Run npx ultrahome setup.`);
    }
  }
  // A dropped checkout that's still there isn't a problem setup can fix.
  const kept = keptCheckouts(layout, state, within);
  for (const entry of kept) warning(keptMessage(entry));
  for (const [recorded, desired] of [
    [state.repos, layout.repos],
    [state.links, layout.links],
  ]) {
    for (const entry of recorded.keys()) {
      if (within(entry) && !desired.has(entry) && !kept.includes(entry))
        issues.push(`Obsolete project path ${entry}. Run npx ultrahome setup.`);
    }
  }
  return issues;
}

// Checks the home, or the space `scope`. With `json` set, it prints
// `{ ok, issues, warnings }` instead.
export function validate(root, scope = '.', { json = false } = {}) {
  if (json) {
    const warnings = [];
    const issues = validationIssues(root, scope, (text) => warnings.push(text));
    const ok = !issues.length;
    process.stdout.write(
      JSON.stringify({ ok, issues, warnings }, null, 2) + '\n',
    );
    return ok ? 0 : 1;
  }
  const where = scope === '.' ? '' : ` in ${scope}`;
  return report(validationIssues(root, scope), `No problems found${where}`);
}
