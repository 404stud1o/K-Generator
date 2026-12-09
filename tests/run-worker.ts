// Manual check on a real song: `npx tsx tests/run-worker.ts <ffmpeg> <audio> <model> <outDir>`
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';

const [ffmpeg, mixPath, modelPath, outDir] = process.argv.slice(2);
const w = new Worker(new URL('../src/main/analysis/worker.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
const t0 = Date.now();
w.on('message', (m: { type: string; fraction?: number; stage?: string; result?: unknown; message?: string }) => {
  if (m.type === 'progress') process.stdout.write(`\r${m.stage} ${Math.round((m.fraction ?? 0) * 100)}%   `);
  else {
    console.log('\n', m.type, JSON.stringify(m.result ?? m.message).slice(0, 400), `${((Date.now() - t0) / 1000).toFixed(1)} s`);
    void w.terminate();
  }
});
const job = process.env.JOB ?? 'separate';
w.postMessage(
  job === 'tempo'
    ? { type: 'tempo', ffmpeg, path: mixPath }
    : { type: 'separate', ffmpeg, mixPath, modelPath, vocalsOut: join(outDir!, 'vocals.flac'), instrumentalOut: join(outDir!, 'inst.flac'), whisperWav: join(outDir!, 'vocals16k.wav'), providers: (process.env.EP ?? 'dml').split(',') }
);
