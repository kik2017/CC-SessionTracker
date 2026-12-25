// Adds or removes the dashboard's hooks in the user-level settings of Claude Code or Codex (lib/hooks.mjs).
//
//   node hooks.mjs show      print what install would add; changes nothing
//   node hooks.mjs install   back up the file, then add the hooks
//   node hooks.mjs remove    back up the file, then remove only the dashboard's hooks
//
// --tool codex works on Codex's hooks.json; without it, on Claude Code's settings.json.
import { runHooks } from './lib/hooks.mjs';

process.exitCode = runHooks(process.argv.slice(2));
