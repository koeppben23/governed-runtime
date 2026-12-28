/** Private native host + deterministic wire provider. Not installed-product or governance proof. */
import { createServer } from 'node:http';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  ClientError,
  OpenCode,
  isServiceUnavailableError,
  type SessionInfo,
  type SessionInboxUser,
  type PluginListOutput,
} from '@opencode/client';
import {
  createIsolatedOpenCodeEnvironment,
  resolvePinnedOpenCodeHost,
  type PinnedOpenCodeHost,
} from './opencode-live-host-test-helpers.js';

/** Exact pinned-host answer while location plugins are still loading. */
const LOCATION_ACTIVATING = 'Location plugins did not finish activating';

/**
 * Wait for location plugin activation through an ordinary registry read.
 *
 * The pinned host bounds how long one request waits for location plugins. When
 * loading outlasts that wait it answers with HTTP 503 `ServiceUnavailableError`
 * and the message above; activation then continues and a later read succeeds.
 * A failed activation is NOT reported this way: the plugin surfaces with state
 * `failed`, which callers assert through `plugin.list`.
 *
 * `@opencode/client` 2.6.7's generated `agent.list` descriptor does not declare
 * 503, so against the pinned 2.2.5 host the generated client maps that same
 * response to `ClientError(UnexpectedStatus, status 503)` without exposing the
 * message. Both representations of that exact transient activation answer are
 * retried within one overall deadline; every other error is rethrown unchanged.
 *
 * @returns how many times the host deferred the read (diagnostic only).
 */
function isTransientLocationActivationError(error: unknown): boolean {
  if (isServiceUnavailableError(error) && error.message === LOCATION_ACTIVATING) return true;
  if (!(error instanceof ClientError) || error.reason !== 'UnexpectedStatus') return false;
  const cause = error.cause;
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'status' in cause &&
    (cause as { readonly status?: unknown }).status === 503
  );
}

export async function awaitLocationActivation(
  client: Pick<ReturnType<typeof OpenCode.make>, 'agent'>,
  location: { directory: string },
  timeoutMs = 60_000,
  pauseMs = 500,
): Promise<number> {
  const signal = AbortSignal.timeout(timeoutMs);
  for (let deferrals = 0; ; deferrals++) {
    try {
      await client.agent.list({ location }, { signal });
      return deferrals;
    } catch (error) {
      if (signal.aborted || !isTransientLocationActivationError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  }
}

/** A location read can precede registration on newer hosts. Missing required
 * plugins are transient; an explicitly failed/inactive plugin is never retried. */
export async function awaitNativePlugins(
  client: Pick<ReturnType<typeof OpenCode.make>, 'plugin'>,
  location: { directory: string },
  required: (plugins: PluginListOutput['data']) => boolean,
  timeoutMs = 60_000,
  pauseMs = 100,
): Promise<void> {
  const signal = AbortSignal.timeout(timeoutMs);
  for (;;) {
    const plugins = await client.plugin.list({ location }, { signal });
    if (plugins.data.some((plugin) => plugin.state.status !== 'active'))
      throw new Error(`Native fixture plugin activation failed: ${JSON.stringify(plugins)}`);
    if (required(plugins.data)) return;
    if (signal.aborted)
      throw new Error(`Native fixture plugin registration timed out: ${JSON.stringify(plugins)}`);
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}

/**
 * Shell-neutral `node -e` command for native shell-tool fixtures. The script travels
 * as base64 (no quotes or backslashes to escape). The pinned host runs Windows shell
 * commands in PowerShell, where a quoted executable needs the call operator.
 */
export function nativeNodeCommand(script: string): string {
  const code = `eval(Buffer.from('${Buffer.from(script).toString('base64')}','base64').toString())`;
  return `${process.platform === 'win32' ? '& ' : ''}"${process.execPath}" -e "${code}"`;
}

export interface NativeProbeReply {
  text?: string;
  tool?: { name: string; arguments: Record<string, unknown> };
  /** Explicit interruption control; leaves the provider request unanswered. */
  hold?: boolean;
}
export interface NativeHostProbe {
  root: string;
  project: string;
  env: NodeJS.ProcessEnv;
  host: PinnedOpenCodeHost;
  reportedVersion: string;
  client: ReturnType<typeof OpenCode.make>;
  location: { directory: string };
  requests: Array<{ body: Record<string, unknown>; sessionID: string }>;
  errors: string[];
  close(): Promise<void>;
  restart(signal?: 'SIGTERM' | 'SIGKILL'): Promise<void>;
  output(): string;
  session(agent?: string): Promise<SessionInfo>;
  prompt(sessionID: string, text?: string): Promise<SessionInboxUser>;
  entries<T = unknown>(): Promise<T[]>;
}
export async function createNativeHostProbe(
  options: {
    /** Explicit incident reproduction target; does not change the canonical candidate pin. */
    host?: PinnedOpenCodeHost;
    agent?: string;
    product?: boolean;
    /** Explicit component-only setup in the product's private test namespace.
     * Never installed or reported as trusted operator acceptance. */
    productTestSetup?: string;
    /** Test-only crash barrier after the real host interrupt, before settlement returns. */
    productInterruptBarrier?: boolean;
    git?: boolean;
    plugin?: string;
    modelOutput?: number;
    body?: Record<string, unknown>;
    flowguardConfig?: string;
    prepare?: (project: string, env: NodeJS.ProcessEnv) => Promise<void>;
    script?: (
      body: Record<string, unknown>,
      sessionID: string,
      index: number,
    ) => NativeProbeReply | Promise<NativeProbeReply>;
  } = {},
): Promise<NativeHostProbe> {
  const host = options.host ?? resolvePinnedOpenCodeHost();
  const root = await mkdtemp(join(tmpdir(), 'fg-native-host-'));
  const project = join(root, 'project');
  const env = createIsolatedOpenCodeEnvironment(root, host);
  const requests: Array<{ body: Record<string, unknown>; sessionID: string }> = [];
  const errors: string[] = [];
  let processHandle: ChildProcess | undefined;
  let output = '';
  const provider = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      const sessionID = request.headers['x-opencode-session-id'];
      if (typeof sessionID !== 'string') throw new Error('Missing native session header');
      requests.push({ body, sessionID });
      const requestIndex = requests.length;
      const reply = await (options.script?.(body, sessionID, requestIndex) ?? { text: 'OK' });
      if (reply.hold) return;
      const delta = reply.tool
        ? {
            tool_calls: [
              {
                index: 0,
                id: `call_${requestIndex}`,
                type: 'function',
                function: {
                  name: reply.tool.name,
                  arguments: JSON.stringify(reply.tool.arguments),
                },
              },
            ],
          }
        : { content: reply.text ?? 'OK' };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const base = {
        id: `chatcmpl-${requestIndex}`,
        object: 'chat.completion.chunk',
        created: 1,
        model: 'probe',
      };
      for (const value of [
        {
          ...base,
          choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }],
        },
        {
          ...base,
          choices: [{ index: 0, delta: {}, finish_reason: reply.tool ? 'tool_calls' : 'stop' }],
        },
        {
          ...base,
          choices: [],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        },
      ])
        response.write(`data: ${JSON.stringify(value)}\n\n`);
      response.end('data: [DONE]\n\n');
    } catch (error) {
      errors.push(String(error));
      response.writeHead(500);
      response.end();
    }
  });
  const stopHost = async (signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM') => {
    if (processHandle && processHandle.exitCode === null && processHandle.signalCode === null) {
      const child = processHandle;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => child.kill('SIGKILL'), 5_000);
        child.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill(signal);
      });
    }
  };
  const startHost = async (): Promise<string> => {
    processHandle = spawn(
      host.command,
      [...host.argsPrefix, 'serve', '--hostname=127.0.0.1', '--port=0'],
      {
        cwd: project,
        env: { ...env, OPENCODE_PASSWORD: 'native-test' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const child = processHandle;
    let startupOutput = '';
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Host startup timed out: ${output}`)),
        60_000,
      );
      const receive = (chunk: Buffer) => {
        output += chunk.toString();
        startupOutput += chunk.toString();
        const match = startupOutput.match(/listening on\s+(https?:\/\/\S+)/);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]!);
        }
      };
      child.stdout?.on('data', receive);
      child.stderr?.on('data', receive);
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Host exited ${code}: ${output}`));
      });
    });
  };
  const close = async () => {
    await stopHost();
    provider.closeAllConnections();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    await rm(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 });
    if (host.env.npm_config_cache)
      await rm(host.env.npm_config_cache, {
        recursive: true,
        force: true,
        maxRetries: 30,
        retryDelay: 100,
      });
  };
  try {
    await mkdir(project, { recursive: true });
    if (options.git !== false) execFileSync('git', ['init', '--quiet', project]);
    const reportedVersion = execFileSync(host.command, [...host.argsPrefix, '--version'], {
      env,
      encoding: 'utf8',
      timeout: 60_000,
    }).trim();
    if (reportedVersion !== host.version)
      throw new Error(`Expected ${host.version}, received ${reportedVersion}`);
    if (options.agent) {
      await mkdir(join(project, '.opencode/agents'), { recursive: true });
      await writeFile(join(project, '.opencode/agents/flowguard-reviewer.md'), options.agent);
    }
    if (options.product) {
      const plugin = join(project, '.opencode/plugins/flowguard/index.ts');
      await mkdir(dirname(plugin), { recursive: true });
      await writeFile(
        plugin,
        options.productTestSetup === undefined
          ? `export { default } from ${JSON.stringify(new URL('../../dist/integration/plugin.js', import.meta.url).href)};\n`
          : `import { Plugin } from '@opencode/plugin';
import Product from ${JSON.stringify(new URL('../../dist/integration/plugin.js', import.meta.url).href)};
export default Plugin.define({ id: Product.id, async setup(ctx) {
  const diagnosticContext = { ...ctx, session: { ...ctx.session,
    ${
      options.productInterruptBarrier
        ? `interrupt: async input => {
      const result = await ctx.session.interrupt(input);
      const { existsSync, appendFileSync } = await import('node:fs');
      if (existsSync(ctx.location.directory + '/interrupt-settlement-barrier')) {
        appendFileSync(ctx.location.directory + '/observer.jsonl', JSON.stringify({ hook: 'settlement-interrupt-returned', input }) + '\\n');
        await new Promise(() => {});
      }
      return result;
    },`
        : ''
    }
    hook: (name, callback) =>
    ctx.session.hook(name, async (event) => { try { return await callback(event); }
      catch (error) { console.error('[component-fixture hook]', name, error); throw error; } }) } };
  const productCleanup = await Product.setup(diagnosticContext);
  const fixtureCleanup = await (async () => { ${options.productTestSetup} })();
  return async () => { await fixtureCleanup?.(); await productCleanup?.(); };
} });\n`,
      );
    }
    if (options.plugin) {
      const plugin = join(project, '.opencode/plugins/00-observer/index.ts');
      await mkdir(dirname(plugin), { recursive: true });
      await writeFile(plugin, `import { Plugin } from '@opencode/plugin';\n${options.plugin}`);
    }
    if (options.flowguardConfig) {
      await mkdir(join(project, '.opencode'), { recursive: true });
      await writeFile(join(project, '.opencode/flowguard.json'), options.flowguardConfig);
    }
    await new Promise<void>((resolve, reject) => {
      provider.once('error', reject);
      provider.listen(0, '127.0.0.1', resolve);
    });
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('No provider address');
    await writeFile(
      join(project, 'opencode.json'),
      JSON.stringify({
        model: 'capture/probe',
        permissions: [{ action: '*', resource: '*', effect: 'allow' }],
        providers: {
          capture: {
            package: '@opencode/ai/providers/openai-compatible',
            settings: { baseURL: `http://127.0.0.1:${address.port}/v1`, apiKey: 'test-only' },
            ...(options.body ? { body: options.body } : {}),
            models: {
              probe: {
                name: 'Probe',
                capabilities: { tools: true },
                limit: { context: 128_000, output: options.modelOutput ?? 8_192 },
                variants: [{ id: 'chosen', settings: { reasoningEffort: 'high' } }],
              },
            },
          },
        },
      }),
    );
    await writeFile(join(project, 'observer.jsonl'), '');
    await options.prepare?.(project, env);
    const baseUrl = await startHost();
    let client = OpenCode.make({
      baseUrl,
      headers: { Authorization: `Basic ${Buffer.from('opencode:native-test').toString('base64')}` },
    });
    const location = { directory: project };
    const settle = async () => {
      const deferrals = await awaitLocationActivation(client, location);
      if (deferrals > 0) output += `[fixture] location activation deferred ${deferrals} read(s)\n`;
    };
    await settle();
    await awaitNativePlugins(
      client,
      location,
      (plugins) =>
        (!options.product || plugins.some((plugin) => plugin.id === 'flowguard')) &&
        (!options.plugin ||
          plugins.some(
            (plugin) =>
              plugin.source.type === 'local' && plugin.source.path.endsWith('00-observer'),
          )),
    );
    return {
      root,
      project,
      env,
      host,
      reportedVersion,
      get client() {
        return client;
      },
      location,
      requests,
      errors,
      close,
      async restart(signal = 'SIGTERM') {
        await stopHost(signal);
        client = OpenCode.make({
          baseUrl: await startHost(),
          headers: {
            Authorization: `Basic ${Buffer.from('opencode:native-test').toString('base64')}`,
          },
        });
        await settle();
      },
      output: () => output,
      async session(agent = 'build') {
        return client.session.create({
          title: 'Native host probe',
          location,
          agent,
          model: { providerID: 'capture', id: 'probe', variant: 'chosen' },
        });
      },
      async prompt(sessionID: string, text = 'Execute the probe.') {
        const admission = await client.session.prompt({ sessionID, text });
        await client.session.wait({ sessionID }, { signal: AbortSignal.timeout(60_000) });
        return admission;
      },
      async entries<T = unknown>(): Promise<T[]> {
        return (await readFile(join(project, 'observer.jsonl'), 'utf8'))
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as T);
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
