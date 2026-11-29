import path from 'node:path';
import { configEditor, Layout, parseEntry } from './config.mjs';
import { atomic, stat } from './filesystem.mjs';
import { inspectHome } from './preflight.mjs';
import { report, shellQuote } from './report.mjs';
import { disconnectProject } from './setup.mjs';
import { withLock } from './state.mjs';

export function remove(root, projectPath) {
  const { space, project, entry } = parseEntry(projectPath);
  return withLock(root, () => {
    const current = new Layout(root);
    if (!current.entries.has(entry)) {
      throw new Error(
        current.spaces.has(entry)
          ? `${entry} is a space. To remove it, delete it from .ultrahome.json and run npx ultrahome setup.`
          : `${entry} is not a project in this home`,
      );
    }
    const users = [...current.links]
      .filter(([, target]) => target === entry)
      .map(([link]) => link);
    if (users.length) {
      throw new Error(
        `Spaces link to ${entry}: ${users.join(', ')}. Remove those links first.`,
      );
    }

    const { keys, node } = current.declaration(space);
    // The root keys its projects by ID, and a space lists the IDs it links.
    const key = space === '.' ? project : node.projects.indexOf(project);
    const editor = configEditor(current.source);
    editor.remove([...keys, 'projects', key]);
    const updated = editor.toString();
    const home = inspectHome(root, updated);
    atomic(current.file, updated);
    // A link's checkout stays at the home root, which can still use it.
    const target = current.links.get(entry);
    let summary = `Removed ${entry}`;
    if (target && ![...home.layout.links.values()].includes(target))
      summary += `, and kept its checkout at ${target}. To remove that too, run npx ultrahome remove ${target} from the home root.`;
    else if (!target && stat(path.join(root, entry)))
      summary += `, and kept its checkout, since Ultrahome doesn't delete checkouts. Push or copy anything you need from it, then run rm -rf ${shellQuote(entry)}.`;
    return report(disconnectProject(home, entry), summary);
  });
}
