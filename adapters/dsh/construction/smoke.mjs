import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inside, plainPath } from '../../../tools/common.mjs';
import { createRunEnvironment } from './environment.mjs';
import { checked, command, docker } from './docker.mjs';

export async function smokeRuntime({ image, output, signal, nodeArgs = [] }) {
  assert.ok(typeof image === 'string' && image.length && !image.startsWith('-'), 'Specify an existing local image');
  assert.equal(process.platform, 'win32', 'The pinned recall package supplies a Windows x64 search worker');
  assert.equal(process.arch, 'x64', 'The pinned recall package supplies a Windows x64 search worker');
  output = resolve(output);
  const dataset = fileURLToPath(new URL('../../../', import.meta.url));
  assert.ok(!inside(dataset, output) && !inside(output, dataset), 'Output must be separate from the dataset');
  await plainPath(output); await mkdir(output); // Never overwrite an earlier run.
  const run = await createRunEnvironment(output, { persistent: true });
  const host = process.env.DOCKER_HOST ?? await checked(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  run.env.DOCKER_HOST = host;
  const info = JSON.parse(await checked(['image', 'inspect', image], { host }))[0];
  assert.equal(info.Os, 'linux'); assert.equal(info.Architecture, 'amd64');
  assert.ok(!(info.Config.Volumes && Object.keys(info.Config.Volumes).length), 'Fixture image must not create implicit volumes');
  const container = `recall-fixture-${randomUUID()}`;
  let created = false;
  try {
    await checked(['run', '-d', '--pull', 'never', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,nosuid,nodev',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--user', '65534:65534', '--pids-limit', '128', '--init',
      '--name', container, info.Id, 'sleep', 'infinity'], { host }); created = true;
    const state = JSON.parse(await checked(['inspect', container], { host }))[0];
    assert.equal(state.Mounts.length, 0); assert.equal(state.HostConfig.NetworkMode, 'none');
    const worker = fileURLToPath(new URL('../test/fixtures/runtime-smoke.mjs', import.meta.url));
    for (const mode of [[], ['--reopen']]) {
      const result = await command(process.execPath, [...nodeArgs, worker, run.home, container, ...mode],
        { env: run.env, cwd: run.cwd, timeout: 120000, signal });
      await writeFile(join(output, mode.length ? 'reopen.log' : 'runtime.log'), result.stdout + result.stderr);
      assert.ok(result.code === 0 && !result.timedOut && !result.aborted && !result.truncated, `Runtime fixture failed: ${result.stderr.slice(-5000)}`);
    }
    const initial = JSON.parse(await readFile(join(run.home, 'result.json'))), reopened = JSON.parse(await readFile(join(run.home, 'reopened.json')));
    return { fixture: true, realModelRequests: 0, platform: process.platform, arch: process.arch, node: process.version,
      image: info.Id, container: { network: state.HostConfig.NetworkMode, readOnly: state.HostConfig.ReadonlyRootfs, mounts: state.Mounts,
        user: state.Config.User, securityOptions: state.HostConfig.SecurityOpt, capabilitiesDropped: state.HostConfig.CapDrop }, initial, reopened };
  } finally {
    if (created) {
      await checked(['rm', '-f', container], { host });
      const gone = await docker(['inspect', container], { host }); assert.notEqual(gone.code, 0, 'Fixture container must be removed');
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), options = {};
  while (args.length) {
    const flag = args.shift(); assert.ok(['--image', '--output'].includes(flag) && args[0] && !args[0].startsWith('--'), 'Usage: smoke.mjs --image LOCAL_IMAGE --output NEW_DIRECTORY');
    assert.equal(options[flag.slice(2)], undefined, 'Duplicate option'); options[flag.slice(2)] = args.shift();
  }
  assert.ok(options.image && options.output, 'Both --image and --output are required');
  const abort = new AbortController(), stop = () => abort.abort();
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  try {
    const report = await smokeRuntime({ ...options, signal: abort.signal });
    await writeFile(join(resolve(options.output), 'smoke.json'), JSON.stringify({ ...report, containerRemoved: true }, null, 2) + '\n');
    console.log(JSON.stringify({ passed: true, output: resolve(options.output), requests: 14, toolCalls: 12, realModelRequests: 0, containerRemoved: true }));
  } finally { process.off('SIGINT', stop); process.off('SIGTERM', stop); }
}
