// Adds or removes the dashboard's hooks in the user-level Claude Code settings (lib/hooks.mjs).
//
//   node hooks.mjs show      print what install would add; changes nothing
//   node hooks.mjs install   back up settings.json, then add the hooks
//   node hooks.mjs remove    back up settings.json, then remove only the dashboard's hooks
import { runHooks } from './lib/hooks.mjs';

process.exitCode = runHooks(process.argv.slice(2));
