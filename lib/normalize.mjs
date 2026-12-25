// Raw hook payload -> one log event (SCHEMA.md sections 1 and 7). Nothing else of the payload is kept.
import { createHash } from 'node:crypto';

const str = v => (typeof v === 'string' && v ? v : undefined);

// Only this much of any text is looked at. A summary is at most 160 characters, and the patterns below
// must never run on a whole payload.
const LIMIT = 4000;
// The word the cut goes through is dropped too: half a key might not be recognised.
const capped = text => (text.length > LIMIT ? text.slice(0, LIMIT).replace(/\s\S{0,200}$/, '') : text);

const SECRET_KEY = '(?:pass(?:word)?|secret|token|api[_-]?key|authorization|bearer|credential)';
// name=value and name: value, also in JSON and in JSON escaped inside a string. The name around the
// keyword is bounded, because unbounded runs on both sides take minutes on a long word.
const KEY_VALUE = new RegExp(
  '([\\w.-]{0,40}' + SECRET_KEY + '[\\w.-]{0,60}(?:\\\\{0,4}["\'])?\\s{0,20}[:=]\\s{0,20})(?!\\[redacted\\])'
  + '((?:basic|bearer|token)\\s+[^\\s"\']+|\\\\{1,4}"[^"]*"?|"[^"]*"?|\'[^\']*\'?|[^\\s"\'&;,]+)', 'gi');

// A flag whose name ends in a secret word, then a space and the value: --token x, --api-key x, -Password x.
// "--password-stdin", "--token-file x" and "--max-tokens 100" end in another word and are left alone, as are
// --no-password and the like, and a value that is a variable, another flag or a path.
const SECRET_FLAG = new RegExp(
  '(?<![\\w-])(--?(?=[a-z])(?!(?:no|ask|prompt|with|skip)-)'
  + '(?:[\\w-]{0,40}?(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key|authorization|bearer)'
  + '|(?:[\\w-]{0,40}?[_-])?(?:pass|pwd))(?![\\w-])\\s{1,20})'
  + '(?![-$<>|&();=:]|"\\$[\\w:{}]+"|%\\w+%|id=|(?:\\.{1,2}|~)[\\\\/]|[a-z]:[\\\\/]|/[\\w.-]+/|\\[redacted\\])'
  + '(\\\\{1,4}"[^"]*"?|"[^"]*"?|\'[^\']*\'?|[^\\s"\';|&<>)]+)', 'gi');

// The PowerShell way of turning typed text into a password.
const SECURE_STRING = /(ConvertTo-SecureString\s{1,20}(?:-String\s{1,20})?)("(?!\$)[^"]*"?|'[^']*'?)/gi;
// curl -u name:password. Only after "curl": -u means other things elsewhere (docker run -u 1000:1000).
const CURL_USER = /(\bcurl(?:\.exe)?\b[^\n]{0,600}?\s(?:-u|--user|--proxy-user)(?:\s{1,20}|=)?)(?:(["'])([^"':\s]{0,100}:)(?!\$)[^"']+|([^\s"':]{1,100}:)(?!\$)[^\s"']+)/gi;
// scheme://name:password@host
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/?#:@"']{0,200}:)(?!\$)[^\s/?#"']{1,200}(?=@)/gi;

// Well-known key shapes, whatever their length: sk-…, ghp_…, xoxb-…, AKIA…
const KEY_PREFIX = /\b(?:(?:sk|pk|rk)-[\w-]{16,}|gh[pousr]_\w{20,}|xox[abpr]-[\w-]{10,}|AKIA[0-9A-Z]{16})/g;
const UUID = /^(?:local_)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// A long unbroken run that mixes letters and digits looks like a key. Paths are left alone:
// "/" and "\" break the run, and ids such as session uuids are recognised and kept.
const looksLikeKey = run => /[0-9]/.test(run) && /[A-Za-z]/.test(run) && !UUID.test(run);

export function redact(text) {
  return capped(text)
    .replace(/(Bearer\s+).+/gi, '$1[redacted]')
    .replace(URL_PASSWORD, '$1[redacted]')
    .replace(CURL_USER, (_, flag, quote = '', quoted = '', bare = '') => `${flag}${quote}${quoted}${bare}[redacted]`)
    .replace(SECURE_STRING, '$1[redacted]')
    .replace(SECRET_FLAG, '$1[redacted]')
    .replace(KEY_VALUE, '$1[redacted]')
    .replace(KEY_PREFIX, '[redacted]')
    .replace(/[A-Za-z0-9_\-+=]{32,}/g, run => (looksLikeKey(run) ? '[redacted]' : run));
}

// One redacted line, cut after redacting so a cut can never leave half a secret unrecognised.
export function line(v, max) {
  if (typeof v !== 'string') return undefined;
  return redact(capped(v.trimStart()).replace(/\s+/g, ' ').trim()).slice(0, max) || undefined;
}
export const firstLine = text => line(text.split('\n').find(l => l.trim()), 120);
const unix = text => text.replace(/\r\n/g, '\n');
const hash = text => createHash('sha1').update(unix(text).trim()).digest('hex');

const SHELLS = new Set(['Bash', 'PowerShell']);
const SUMMARY_FIELD = {
  Read: 'file_path', Edit: 'file_path', Write: 'file_path', NotebookEdit: 'file_path',
  Glob: 'pattern', Grep: 'pattern', WebSearch: 'query', Agent: 'description', Skill: 'skill',
};

function summarize(name, input) {
  let text;
  if (SHELLS.has(name)) {
    // " - " rather than ": " so a description ending in "token" does not look like key: value
    text = [input.description, input.command].filter(str).join(' - ');
  } else if (name === 'WebFetch') {
    try { const u = new URL(input.url); text = u.origin + u.pathname; } catch { /* not a URL */ }
  } else if (name === 'Workflow') text = str(input.name) ?? 'inline script';
  else if (name === 'AskUserQuestion') text = input.questions?.[0]?.header;
  else if (name === 'TaskStop') text = input.task_id ?? input.shell_id;
  else text = input[SUMMARY_FIELD[name]] ?? (name === 'NotebookEdit' ? input.notebook_path : undefined);
  return line(text, 100) ?? '';
}

// Codex calls its shell and patch tools by names that change between versions; its hooks use Claude Code's.
const CODEX_SHELL = /^(?:exec|exec_command|shell|shell_command|local_shell|unified_exec|container\.exec|bash|powershell)$/i;
const CODEX_PATCH = /^(?:apply_patch|edit|write)$/i;

function patchedFiles(input) {
  if (input.changes && typeof input.changes === 'object') return Object.keys(input.changes);
  if (str(input.file_path)) return [input.file_path];
  const patch = [input, input.input, input.patch, input.command].flat().find(v => str(v) && v.includes('*** '));
  const files = [];
  for (const m of patch?.matchAll(/^\*\*\* (?:Add|Update|Delete) File: ([^\r\n]{1,300})/gm) ?? []) {
    if (files.push(m[1].trim()) === 20) break; // far more than a summary has room for
  }
  return files;
}

/** The stored name and summary of a Codex tool call (SCHEMA.md 7.2). Any other tool's input is not looked at. */
export function codexTool(name, input) {
  const given = input ?? {};
  if (CODEX_SHELL.test(name)) {
    const command = given.command ?? given.cmd ?? given;
    return { name: 'Shell', summary: line(Array.isArray(command) ? command.filter(str).join(' ') : command, 100) ?? '' };
  }
  if (CODEX_PATCH.test(name)) return { name: 'Patch', summary: line(patchedFiles(given).join(', '), 100) ?? '' };
  return { name: line(name, 120) ?? 'tool', summary: '' };
}

function responseText(r) {
  if (typeof r === 'string') return r;
  const blocks = Array.isArray(r) ? r : r?.content;
  return Array.isArray(blocks) ? blocks.map(b => b?.text ?? '').join('\n') : '';
}

function parseSpawn(name, input, response, phase) {
  if (name === 'Agent') {
    return {
      kind: 'agent', phase,
      subagentType: str(input.subagent_type),
      description: line(input.description, 120),
      agentId: str(response?.agentId),
      status: str(response?.status),
    };
  }
  if (name === 'Workflow') {
    return {
      kind: 'workflow', phase,
      status: str(response?.status),
      runId: str(response?.runId),
      workflowName: line(response?.workflowName ?? input.name, 120),
      transcriptDir: str(response?.transcriptDir),
      taskId: str(response?.taskId), // how the run appears in background_tasks
    };
  }
  if (!/^mcp__.*__start_session$/.test(name)) return undefined;
  const text = responseText(response);
  const started = /Started session "(.{0,300}?)" \(session_id: (local_[\w-]+)(?:, name: ([^)\s]+))?\)/.exec(text);
  const proposed = /Proposed ".{0,300}?" \(task_id: (task_[\w-]+)\)/.exec(text);
  return {
    kind: 'session', phase,
    childAppId: started?.[2],
    title: line(input.title ?? started?.[1], 120),
    name: line(input.name ?? started?.[3], 120),
    proposalId: str(input.proposal_id),
    taskId: proposed?.[1],
    promptHash: str(input.prompt) && hash(input.prompt),
    started: started ? true : undefined,
  };
}

// The wrapper the app puts around the first prompt of a spawned session.
// The app may put <system-reminder> blocks in front of what was actually asked.
const withoutReminders = text => unix(text).replace(/^(\s*<system-reminder>[\s\S]*?<\/system-reminder>)+/, '').trimStart();

function parseChild(prompt) {
  const text = withoutReminders(prompt);
  if (!/^(Background \(from the session|Task:)/.test(text)) return undefined;
  const marker = text.startsWith('Task:') ? 0 : text.indexOf('\n\nTask:');
  const end = text.lastIndexOf('\nShared notes folder for this group of sessions');
  if (marker < 0 || end < 0) return undefined;
  const task = text.slice(text.indexOf('Task:', marker) + 5, end).trim();
  return {
    taskHash: hash(task),
    groupAppId: /side-session-notes[\\/](local_[\w-]+)/.exec(text.slice(end))?.[1],
    firstLine: firstLine(task),
  };
}

// The app's "your child session finished / failed" notes. Model reports may quote them, so skip those.
function parseNotes(prompt) {
  if (/^\s*<(agent-message|task-notification)/.test(prompt)) return undefined;
  const re = /The session "[^\n]{0,300}?" you started \((local_[\w-]+)\) (?:finished a turn\. Its Claude Code session is ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})|failed to start)/g;
  const notes = [...prompt.matchAll(re)].map(m => ({ childAppId: m[1], childSid: m[2], failedToStart: !m[2] }));
  return notes.length ? notes : undefined;
}

const PHASE = { PreToolUse: 'pre', PostToolUse: 'post', PostToolUseFailure: 'failed' };

// A Codex session file is named after its thread. The payload's session_id is shared by a whole tree of threads.
const CODEX_THREAD = /[\\/]rollout-[^\\/]{0,100}?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;

// A Codex hook event. The session file tells the rest, so little is kept, and no path is: the reader finds
// the file by itself inside Codex's own folder.
function normalizeCodex(p, now) {
  const ev = str(p.hook_event_name);
  const sid = CODEX_THREAD.exec(str(p.transcript_path) ?? '')?.[1].toLowerCase() ?? str(p.session_id);
  if (!ev || !sid) return null;
  const name = str(p.tool_name);
  return JSON.parse(JSON.stringify({
    v: 1, ts: now, src: 'hook', app: 'codex', ev, sid,
    cwd: str(p.cwd),
    model: str(p.model?.id ?? p.model),
    pmode: str(p.permission_mode),
    tool: name && { ...codexTool(name, p.tool_input), id: str(p.tool_use_id) },
    start: ev === 'SessionStart' ? { source: str(p.source) } : undefined,
  }));
}

export function normalize(p, now) {
  if (p?._app === 'codex') return normalizeCodex(p, now);
  const ev = str(p?.hook_event_name);
  const sid = str(p?.session_id);
  // PostToolBatch only repeats tool calls already seen one by one.
  if (!ev || !sid || ev === 'PostToolBatch') return null;
  const e = {
    v: 1, ts: now, src: 'hook', ev, sid,
    aid: str(p.agent_id),
    atype: str(p.agent_type),
    prompt_id: str(p.prompt_id),
    cwd: str(p.cwd),
    tpath: str(p.transcript_path),
    atpath: str(p.agent_transcript_path),
    model: str(p.model?.id ?? p.model),
    effort: str(p.effort?.level),
    pmode: str(p.permission_mode),
    title: line(p.session_title, 120),
  };

  const name = str(p.tool_name);
  if (name) { // tool events and PermissionRequest / PermissionDenied
    const input = p.tool_input ?? {};
    e.tool = {
      name,
      id: str(p.tool_use_id),
      summary: summarize(name, input),
      ms: typeof p.duration_ms === 'number' ? p.duration_ms : undefined,
      error: ev === 'PostToolUseFailure' ? line(p.error, 160) : undefined,
      interrupt: typeof p.is_interrupt === 'boolean' ? p.is_interrupt : undefined,
      target: name === 'TaskStop' ? str(input.task_id ?? input.shell_id) : undefined, // the task it stops
    };
    // The summary can be cut before the script's name, so the whole command is looked at, and only the answer kept.
    if (ev === 'PreToolUse' && SHELLS.has(name) && /codex-companion/i.test(str(input.command) ?? '')) e.codexCall = true;
    if (PHASE[ev]) e.spawn = parseSpawn(name, input, p.tool_response, PHASE[ev]);
  }

  if (ev === 'UserPromptSubmit' && typeof p.prompt === 'string') {
    e.child = parseChild(p.prompt);
    e.notes = parseNotes(p.prompt);
    // <task-notification>: how a background agent or workflow ended (completed, killed, failed…)
    const tasks = [...p.prompt.matchAll(/<task-id>([\w-]+)<\/task-id>[\s\S]{0,1000}?<status>(\w+)<\/status>/g)]
      .map(m => ({ id: m[1], status: m[2] }));
    if (tasks.length) e.tasks = tasks;
    e.prompt = e.child?.firstLine ?? firstLine(withoutReminders(p.prompt) || p.prompt);
  }
  if (ev === 'Notification') e.notif = { type: str(p.notification_type), message: line(p.message, 160) };
  if (ev === 'SessionStart') e.start = { source: str(p.source) };
  if (ev === 'SessionEnd') e.end = { reason: str(p.reason) };
  if (ev === 'Interrupt') e.interrupt = { source: line(p.source, 40), reason: line(p.reason, 40) };
  if (ev === 'StopFailure') e.fail = { error: line(p.error ?? p.error_details, 160) };
  if (Array.isArray(p.background_tasks)) {
    e.bg = p.background_tasks.map(t => ({ id: str(t?.id), type: str(t?.type), status: str(t?.status) }));
  }
  if (p.task_id || p.teammate_name) {
    e.task = {
      id: str(p.task_id), subject: line(p.task_subject, 120),
      teammate: line(p.teammate_name, 60), team: line(p.team_name, 60),
    };
  }
  return JSON.parse(JSON.stringify(e)); // drops the undefined fields
}
