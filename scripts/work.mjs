import { spawn } from 'node:child_process';
import { open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { runtimePost } from './runtime-client.mjs';
import { startHeartbeat, stopHeartbeat } from './heartbeat.mjs';
import { isMain } from './entry.mjs';

// Mid-interview checks read one bounded excerpt. No shell or command execution.
async function readFact(file, lines = '1:120') {
  const range = /^([1-9]\d{0,6}):([1-9]\d{0,6})$/.exec(lines);
  if (!range || +range[2] < +range[1] || range[2] - range[1] >= 200)
    throw Error('Use --lines first:last (up to 200 lines).');
  const root = await realpath(process.cwd());
  const local = candidate => {
    const rel = path.relative(root, candidate);
    return rel && !path.isAbsolute(rel) && !rel.split(path.sep).some(part =>
      /^(?:\.\.|\.git|\.env(?:\..*)?|.*\.(?:pfx|pem|key)|\.npmrc|\.pypirc|\.ssh|\.aws|\.netrc|credentials(?:\..*)?)$/i.test(part));
  };
  if (path.isAbsolute(file) || file.includes(':') || !local(path.resolve(root, file)))
    throw Error('Use a non-sensitive project-relative file.');
  const target = await realpath(path.resolve(root, file));
  if (!local(target)) throw Error('File outside the project or sensitive.');
  const info = await stat(target);
  if (!info.isFile() || info.size > 2 * 1024 * 1024) throw Error('Choose a small text file (up to 2 MiB).');
  const handle = await open(target, 'r');
  try {
    const opened = await handle.stat();
    if (opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size)
      throw Error('File changed while opening, check the source again.');
    const text = await handle.readFile('utf8');
    if (text.includes('\0')) throw Error('Expected text.');
    const excerpt = text.split(/\r?\n/).slice(range[1] - 1, +range[2]).join('\n');
    if (excerpt.length > 24000) throw Error('Narrow the line range.');
    console.log(excerpt);
  } finally {
    await handle.close();
  }
}

export async function timedCodeRead(options, command, args = []) {
  const fact = Boolean(options.fact);
  if (fact === Boolean(options.finalRound) || (fact && command))
    throw Error('Use --fact FILE [--lines first:last] or --final-round -- COMMAND.');
  const heartbeat = await startHeartbeat(options, { ownerPid: process.pid });
  if (heartbeat.status !== 'heartbeat_started') throw Error('The session has finished');
  const bound = { ...options, instanceId: heartbeat.instance_id },
    operationId = randomUUID();
  let started = false,
    exitCode = null;
  try {
    await runtimePost(bound, '/ai/work', {
      action: 'start',
      operation_id: operationId,
      final_round: !fact,
      ...(fact && { targeted: true })
    });
    started = true;
    if (fact) {
      exitCode = 1;
      await readFact(options.fact, options.lines);
      exitCode = 0;
      return exitCode;
    }
    exitCode = await new Promise((resolve, reject) => {
      const child = spawn(command, args, { stdio: 'inherit', windowsHide: true, shell: false });
      child.once('error', reject);
      child.once('exit', code => resolve(code ?? 1));
    });
    return exitCode;
  } finally {
    try {
      if (started)
        await runtimePost(bound, '/ai/work', {
          action: 'end',
          operation_id: operationId,
          exit_code: exitCode
        });
    } finally {
      await stopHeartbeat(bound, heartbeat.heartbeat_id).catch(() => {});
    }
  }
}
if (isMain(import.meta.url)) {
  const args = process.argv.slice(2),
    at = args.indexOf('--'),
    value = name => args[args.indexOf(name) + 1];
  if (args.includes('--help'))
    console.log('node scripts/work.mjs --url <origin> --session <id> --fact <project-relative file> [--lines 1:120]\n' +
      'node scripts/work.mjs --url <origin> --session <id> --final-round -- <executable> [args...]\nWrap each project-code read command; logs start/end and owns a heartbeat. No shell interpolation.'
    );
  else
    try {
      const flags = at < 0 ? args : args.slice(0, at);
      const fact = flags.includes('--fact');
      if (fact ? at >= 0 || !value('--fact') : at < 0 || !args[at + 1])
        throw Error('Provide a single --fact file or a command after --');
      process.exitCode = await timedCodeRead(
        {
          url: value('--url'),
          sessionId: value('--session'),
          finalRound: flags.includes('--final-round'),
          fact: fact && value('--fact'),
          lines: flags.includes('--lines') ? value('--lines') : undefined
        },
        fact ? null : args[at + 1],
        args.slice(at + 2)
      );
    } catch (error) {
      console.error(error.message);
      process.exitCode = 2;
    }
}
