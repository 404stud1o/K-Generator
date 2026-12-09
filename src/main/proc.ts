import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions extends SpawnOptions {
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  signal?: AbortSignal;
  keepOutput?: boolean; // default true; set false for very chatty tools
}

const running = new Set<ChildProcess>();

export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const { onStdout, onStderr, signal, keepOutput = true, ...spawnOpts } = opts;
    const child = spawn(cmd, args, { windowsHide: true, ...spawnOpts });
    running.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      if (keepOutput) stdout += d;
      onStdout?.(d);
    });
    child.stderr?.on('data', (d: string) => {
      if (keepOutput) stderr = (stderr + d).slice(-200000);
      onStderr?.(d);
    });
    const abort = (): void => {
      child.kill('SIGKILL');
    };
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (e) => {
      running.delete(child);
      reject(e);
    });
    child.on('close', (code) => {
      running.delete(child);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) reject(new Error('Cancelled'));
      else resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export async function runOk(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const r = await run(cmd, args, opts);
  if (r.code !== 0) {
    const tail = r.stderr.trim().split(/\r?\n/).slice(-6).join('\n');
    throw new Error(`${cmd.split(/[\\/]/).pop()} failed (exit ${r.code}).\n${tail}`);
  }
  return r;
}

export function killAll(): void {
  for (const c of running) c.kill('SIGKILL');
}

/** Parses "HH:MM:SS.ms" from ffmpeg logs. */
export function ffTime(s: string): number {
  const m = /(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(s);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}
