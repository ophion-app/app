/// <reference lib="es2024.promise" />

import { request, type IncomingMessage } from 'node:http';

export interface OllamaTutorOptions {
  endpoint: string;
  models: readonly { modelId: string; label: string; digest: string }[];
  timeoutMs?: number;
}

export interface TutorModel {
  providerId: string;
  modelId: string;
  label: string;
  locality: 'local' | 'external';
  cost:
    | { kind: 'no-provider-charge' }
    | { kind: 'unknown' }
    | {
      kind: 'metered';
      currency: string;
      inputPerMillion: number;
      outputPerMillion: number;
      asOf: string;
    };
}

export interface TutorModelRequest {
  providerId: string;
  modelId: string;
  messages: readonly {
    role: 'system' | 'user' | 'assistant';
    text: string;
  }[];
  signal: AbortSignal;
}

type DoneEvent = {
  type: 'done';
  reason: 'stop' | 'length';
  usage?: { inputTokens: number; outputTokens: number };
};

export type TutorModelEvent = { type: 'text'; delta: string } | DoneEvent;

export interface TutorModelAdapter {
  listModels(signal: AbortSignal): Promise<readonly TutorModel[]>;
  stream(request: TutorModelRequest): AsyncIterable<TutorModelEvent>;
}

type ErrorCode =
  | 'aborted' | 'timeout' | 'cloud_unverified' | 'model_unavailable'
  | 'invalid_input' | 'unavailable' | 'invalid_response' | 'limit_exceeded';

export class TutorModelError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode) {
    super(`Tutor model: ${code}`);
    this.name = 'TutorModelError';
    this.code = code;
  }
}

const PROVIDER_ID = 'ollama';
const MAX_DEADLINE_MS = 120_000;
const MAX_MESSAGES = 32;
const MAX_INPUT_BYTES = 16 * 1024;
const MAX_OUTPUT_TOKENS = 512;
const MAX_OUTPUT_BYTES = 16 * 1024;
const MAX_FRAME_BYTES = 8 * 1024;
const MAX_FRAMES = 2048;
const MAX_STREAM_BYTES = 512 * 1024;
const MAX_TAGS_BYTES = 256 * 1024;
const MAX_STATUS_BYTES = 4 * 1024;

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const parseJson = (bytes: Uint8Array): unknown => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return JSON.parse(text);
  } catch {
    throw new TutorModelError('invalid_response');
  }
};

const openResponse = async (
  endpoint: URL,
  path: string,
  mediaType: string,
  signal: AbortSignal,
  body?: string,
): Promise<IncomingMessage> => {
  // Direct, one-shot socket: no proxy, redirect following, or retry.
  const { promise, resolve, reject } = Promise.withResolvers<IncomingMessage>();
  const outgoing = request(new URL(path, endpoint), {
    agent: false,
    method: body === undefined ? 'GET' : 'POST',
    signal,
    headers: body === undefined ? undefined : {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    },
  }, resolve);
  outgoing.on('error', reject);
  outgoing.end(body);
  const response = await promise;
  if (response.statusCode !== 200) {
    response.destroy();
    throw new TutorModelError('unavailable');
  }
  const type = response.headers['content-type']?.split(';', 1)[0]?.trim();
  if (type !== mediaType || response.headers['content-encoding']) {
    response.destroy();
    throw new TutorModelError('invalid_response');
  }
  return response;
};

const getJson = async (
  endpoint: URL, path: string, limitBytes: number, signal: AbortSignal,
): Promise<unknown> => {
  const response = await openResponse(endpoint, path, 'application/json', signal);
  const chunks: Buffer[] = [];
  let sizeBytes = 0;
  try {
    for await (const chunk of response as AsyncIterable<Buffer>) {
      sizeBytes += chunk.length;
      if (sizeBytes > limitBytes) throw new TutorModelError('limit_exceeded');
      chunks.push(chunk);
    }
    return parseJson(Buffer.concat(chunks, sizeBytes));
  } finally {
    response.destroy();
  }
};

const verifyCloudDisabled = async (endpoint: URL, signal: AbortSignal) => {
  // Ollama v0.40.15 StatusHandler reports the serving process's policy.
  try {
    const status = await getJson(endpoint, '/api/status', MAX_STATUS_BYTES, signal);
    if (typeof status === 'object' && status !== null && 'cloud' in status) {
      const { cloud } = status;
      if (typeof cloud !== 'object' || cloud === null || !('disabled' in cloud) ||
        cloud.disabled !== true || !('source' in cloud)) {
        throw new TutorModelError('cloud_unverified');
      }
      const { source } = cloud;
      if (source === 'env' || source === 'config' || source === 'both') return;
    }
  } catch {
    signal.throwIfAborted();
  }
  throw new TutorModelError('cloud_unverified');
};

const getTags = async (endpoint: URL, signal: AbortSignal): Promise<unknown[]> => {
  const data = await getJson(endpoint, '/api/tags', MAX_TAGS_BYTES, signal);
  if (typeof data !== 'object' || data === null || !('models' in data) ||
    !Array.isArray(data.models)) {
    throw new TutorModelError('invalid_response');
  }
  return data.models;
};

type ConfiguredModel = OllamaTutorOptions['models'][number];

const isInstalled = ({ modelId, digest }: ConfiguredModel, tags: unknown[]) => {
  let match = false;
  for (const tag of tags) {
    if (typeof tag !== 'object' || tag === null) continue;
    const name = 'name' in tag ? tag.name : undefined;
    const model = 'model' in tag ? tag.model : undefined;
    if (name !== modelId && model !== modelId) continue;
    if (match || name !== modelId || model !== modelId ||
      !('digest' in tag) || tag.digest !== digest ||
      'remote_host' in tag || 'remote_model' in tag) {
      return false;
    }
    match = true;
  }
  return match;
};

const encodeChat = (model: string, messages: TutorModelRequest['messages']) => {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    throw new TutorModelError('invalid_input');
  }
  let sizeBytes = 0;
  const content = [];
  for (const message of messages) {
    const { role, text } = message;
    if ((role !== 'system' && role !== 'user' && role !== 'assistant') ||
      typeof text !== 'string') {
      throw new TutorModelError('invalid_input');
    }
    sizeBytes += Buffer.byteLength(text);
    if (sizeBytes > MAX_INPUT_BYTES) throw new TutorModelError('limit_exceeded');
    content.push({ role, content: text });
  }
  return JSON.stringify({
    model, messages: content, stream: true, options: { num_predict: MAX_OUTPUT_TOKENS },
  });
};

async function* readFrames(response: IncomingMessage): AsyncGenerator<unknown> {
  const pending = Buffer.allocUnsafe(MAX_FRAME_BYTES);
  let pendingBytes = 0;
  let totalBytes = 0;
  let frames = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_STREAM_BYTES) throw new TutorModelError('limit_exceeded');
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(0x0a, start);
      const end = newline === -1 ? chunk.length : newline;
      const part = chunk.subarray(start, end);
      if (pendingBytes + part.length > MAX_FRAME_BYTES) {
        throw new TutorModelError('limit_exceeded');
      }
      if (newline === -1 || pendingBytes !== 0) part.copy(pending, pendingBytes);
      if (newline === -1) {
        pendingBytes += part.length;
        break;
      }
      if (++frames > MAX_FRAMES) throw new TutorModelError('limit_exceeded');
      const frame = pendingBytes === 0 ? part : pending.subarray(0, pendingBytes + part.length);
      pendingBytes = 0;
      yield parseJson(frame);
      start = end + 1;
    }
  }
  // A partial final record may be a truncated success marker.
  if (pendingBytes !== 0) throw new TutorModelError('invalid_response');
}

const readDelta = (frame: unknown, model: string) => {
  if (typeof frame !== 'object' || frame === null) {
    throw new TutorModelError('invalid_response');
  }
  if ('error' in frame) throw new TutorModelError('unavailable');
  if (!('model' in frame) || frame.model !== model ||
    !('done' in frame) || typeof frame.done !== 'boolean' || !('message' in frame)) {
    throw new TutorModelError('invalid_response');
  }
  const { message } = frame;
  if (typeof message !== 'object' || message === null ||
    !('role' in message) || message.role !== 'assistant' ||
    !('content' in message) || typeof message.content !== 'string' ||
    'tool_calls' in message || 'images' in message) {
    throw new TutorModelError('invalid_response');
  }
  return { delta: message.content, frame, done: frame.done };
};

const readDone = (frame: object): DoneEvent => {
  const reason = 'done_reason' in frame ? frame.done_reason : undefined;
  const inputTokens = 'prompt_eval_count' in frame ? frame.prompt_eval_count : undefined;
  const outputTokens = 'eval_count' in frame ? frame.eval_count : undefined;
  if (reason !== 'stop' && reason !== 'length') {
    throw new TutorModelError('invalid_response');
  }
  // Ollama omits zero metrics. A reported half-pair is not a full usage count.
  return isCount(inputTokens) && isCount(outputTokens)
    ? { type: 'done', reason, usage: { inputTokens, outputTokens } }
    : { type: 'done', reason };
};

const operation = (caller: AbortSignal, timeoutMs: number) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new TutorModelError('timeout')), timeoutMs);
  timeout.unref();
  const signal = AbortSignal.any([caller, controller.signal]);
  return { signal, close: () => clearTimeout(timeout) };
};

const normalizedError = (error: unknown, signal: AbortSignal) => {
  if (signal.aborted) {
    return new TutorModelError(
      signal.reason instanceof TutorModelError && signal.reason.code === 'timeout'
        ? 'timeout' : 'aborted',
    );
  }
  return error instanceof TutorModelError ? error : new TutorModelError('unavailable');
};

/** Trusts the operator-owned Ollama listener and model store, not arbitrary local processes. */
export const createOllamaTutor = (options: OllamaTutorOptions): TutorModelAdapter => {
  const { timeoutMs = 60_000 } = options;
  if (options.endpoint !== options.endpoint.trim() ||
    !/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::[1-9]\d{0,4})?\/?$/.test(options.endpoint) ||
    !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_DEADLINE_MS) {
    throw new TutorModelError('invalid_input');
  }
  const endpoint = URL.parse(options.endpoint);
  if (!endpoint) throw new TutorModelError('invalid_input');

  const models = new Map<string, ConfiguredModel>();
  for (const { modelId, label, digest } of options.models) {
    if (!/^(?:[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*:[a-z0-9][a-z0-9._-]*$/.test(modelId) ||
      modelId.length > 200 || /:(?:cloud|local)$|-cloud$/.test(modelId) ||
      !/^[a-f0-9]{64}$/.test(digest) || !label.trim() || models.has(modelId)) {
      throw new TutorModelError('invalid_input');
    }
    models.set(modelId, { modelId, label, digest });
  }

  return {
    async listModels(caller) {
      if (models.size === 0) return [];
      const { signal, close } = operation(caller, timeoutMs);
      try {
        signal.throwIfAborted();
        await verifyCloudDisabled(endpoint, signal);
        const tags = await getTags(endpoint, signal);
        signal.throwIfAborted();
        const available: TutorModel[] = [];
        for (const model of models.values()) {
          if (isInstalled(model, tags)) available.push({
            providerId: PROVIDER_ID, modelId: model.modelId, label: model.label,
            locality: 'local', cost: { kind: 'no-provider-charge' },
          });
        }
        return available;
      } catch (error) {
        throw normalizedError(error, signal);
      } finally {
        close();
      }
    },

    async *stream({ providerId, modelId, messages, signal: caller }) {
      const { signal, close } = operation(caller, timeoutMs);
      let response: IncomingMessage | undefined;
      let done: DoneEvent | undefined;
      try {
        signal.throwIfAborted();
        const model = providerId === PROVIDER_ID ? models.get(modelId) : undefined;
        if (!model) throw new TutorModelError('model_unavailable');
        // Force local routing even if the tag or cloud policy changes after preflight.
        const localModel = `${modelId}:local`;
        const body = encodeChat(localModel, messages);
        await verifyCloudDisabled(endpoint, signal);
        const tags = await getTags(endpoint, signal);
        if (!isInstalled(model, tags)) throw new TutorModelError('model_unavailable');
        signal.throwIfAborted();
        response = await openResponse(endpoint, '/api/chat', 'application/x-ndjson', signal, body);
        let outputBytes = 0;
        for await (const value of readFrames(response)) {
          signal.throwIfAborted();
          if (done) throw new TutorModelError('invalid_response');
          const parsed = readDelta(value, localModel);
          if (parsed.done) done = readDone(parsed.frame);
          if (parsed.delta) {
            outputBytes += Buffer.byteLength(parsed.delta);
            if (outputBytes > MAX_OUTPUT_BYTES) throw new TutorModelError('limit_exceeded');
            yield { type: 'text', delta: parsed.delta };
          }
        }
        signal.throwIfAborted();
        if (!done) throw new TutorModelError('invalid_response');
      } catch (error) {
        throw normalizedError(error, signal);
      } finally {
        response?.destroy();
        close();
      }
      yield done;
    },
  };
};
