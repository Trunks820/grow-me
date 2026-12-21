import { projectWorkspace } from '../vendor/grow-loop/src/workspace.mjs';
import { isMain } from './entry.mjs';

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--repo' || !args[1].trim())) {
    console.error('Usage: node scripts/workspace.mjs [--repo <dir>]');
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(projectWorkspace(args[1]), null, 2));
  }
}
