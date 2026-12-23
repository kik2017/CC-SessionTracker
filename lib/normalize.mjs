// Raw hook payload -> one log event (SCHEMA.md section 1). Nothing else of the payload is kept.
import { createHash } from 'node:crypto';

const str = v => (typeof v === 'string' && v ? v : undefined);

const SECRET_KEY = '(?:pass(?:word)?|secret|token|api[_-]?key|authorization|bearer|credential)';
const KEY_VALUE = new RegExp(
  `([\\w.-]*${SECRET_KEY}[\\w.-]*["']?\\s*[:=]\\s*)((?:basic|bearer|token)\\s+[^\\s"']+|"[^"]*"?|'[^']*'?|[^\\s"'&;,]+)`, 'gi');

// Well-known key shapes, whatever their length: sk-…, ghp_…, xoxb-…, AKIA…
const KEY_PREFIX = /\b(?:(?:sk|pk|rk)-[\w-]{16,}|gh[pousr]_\w{20,}|xox[abpr]-[\w-]{10,}|AKIA[0-9A-Z]{16})/g;
const UUID = /^(?:local_)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// A long unbroken run that mixes letters and digits looks like a key. Paths are left alone:
// "/" and "\" break the run, and ids such as session uuids are recognised and kept.
const looksLikeKey = run => /[0-9]/.test(run) && /[A-Za-z]/.test(run) && !UUID.test(run);

export function redact(text) {
  return text
    .replace(/(Bearer\s+).+/gi, '$1[redacted]')
    .replace(KEY_VALUE, '$1[redacted]')
    .replace(KEY_PREFIX, '[redacted]')
    .replace(/[A-Za-z0-9_\-+=]{32,}/g, run => (looksLikeKey(run) ? '[redacted]' : run));
}

// One redacted line, cut after redacting so a cut can never leave half a secret unrecognised.
function line(v, max) {
  if (typeof v !== 'string') return undefined;
  return redact(v.replace(/\s+/g, ' ').trim()).slice(0, max) || undefined;
}
const firstLine = text => line(text.split('\n').find(l => l.trim()), 120);
const unix = text => text.replace(/\r\n/g, '\n');
const hash = text => createHash('sha1').update(unix(text).trim()).digest('hex');

const SUMMARY_FIELD = {
  Read: 'file_path', Edit: 'file_path', Write: 'file_path', NotebookEdit: 'file_path',
  Glob: 'pattern', Grep: 'pattern', WebSearch: 'query', Agent: 'description', Skill: 'skill',
};

function summarize(name, input) {
  let text;
  if (name === 'Bash' || name === 'PowerShell') {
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
  const started = /Started session "(.*?)" \(session_id: (local_[\w-]+)(?:, name: ([^)\s]+))?\)/.exec(text);
  const proposed = /Proposed ".*?" \(task_id: (task_[\w-]+)\)/.exec(text);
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
  const re = /The session "[^\n]*?" you started \((local_[\w-]+)\) (?:finished a turn\. Its Claude Code session is ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})|failed to start)/g;
  const notes = [...prompt.matchAll(re)].map(m => ({ childAppId: m[1], childSid: m[2], failedToStart: !m[2] }));
  return notes.length ? notes : undefined;
}

const PHASE = { PreToolUse: 'pre', PostToolUse: 'post', PostToolUseFailure: 'failed' };

export function normalize(p, now) {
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
    if (PHASE[ev]) e.spawn = parseSpawn(name, input, p.tool_response, PHASE[ev]);
  }

  if (ev === 'UserPromptSubmit' && typeof p.prompt === 'string') {
    e.child = parseChild(p.prompt);
    e.notes = parseNotes(p.prompt);
    // <task-notification>: how a background agent or workflow ended (completed, killed, failed…)
    const tasks = [...p.prompt.matchAll(/<task-id>([\w-]+)<\/task-id>[\s\S]*?<status>(\w+)<\/status>/g)]
      .map(m => ({ id: m[1], status: m[2] }));
    if (tasks.length) e.tasks = tasks;
    e.prompt = e.child?.firstLine ?? firstLine(withoutReminders(p.prompt) || p.prompt);
  }
  if (ev === 'Notification') e.notif = { type: str(p.notification_type), message: line(p.message, 160) };
  if (ev === 'SessionStart') e.start = { source: str(p.source) };
  if (ev === 'SessionEnd') e.end = { reason: str(p.reason) };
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
