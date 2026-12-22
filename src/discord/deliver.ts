const DISCORD_API = 'https://discord.com/api/v10';

export class DiscordError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'DiscordError';
    this.status = status;
  }
}

export interface DiscordChannel {
  id: string;
  guild_id?: string;
  parent_id?: string;
  // Discord channel type. Absent means unknown; 10, 11 and 12 are threads.
  type?: number;
}

export interface DiscordAttachment {
  name: string;
  // A string is UTF-8 text (copy.md); a Uint8Array is sent byte for byte.
  data: string | Uint8Array;
  mimeType?: string;
}

export interface DiscordApi {
  channel(channelId: string): Promise<DiscordChannel | undefined>;
  postMessage(
    channelId: string,
    content: string,
    attachment?: DiscordAttachment,
    nonce?: string,
  ): Promise<string>;
}

export type DiscordApiFactory = (token: string) => DiscordApi;

export interface DiscordDeliveryTenant {
  discord_guild_id?: string;
  discord_channel_ids?: string[];
  discord_delivery?: { token_env: string };
}

export interface TenantDeliveryMessage {
  content: string;
  nonce?: string;
  attachment?: DiscordAttachment;
}

export type TenantDeliveryResult =
  | { status: 'sent'; message_id: string }
  | {
      status: 'failed';
      discord_status?: number;
      code: 'delivery_failed' | 'delivery_refused' | 'invalid_config' | 'attachment_too_large';
    };

// Discord's bot upload cap is near 10 MiB (not verified live); a larger
// attachment is a fixed failure before any post.
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function attachmentBytes(data: string | Uint8Array): number {
  return typeof data === 'string' ? Buffer.byteLength(data, 'utf8') : data.byteLength;
}

// The message may be built lazily: deliverToTenant calls it only after the
// target is authorized, so a refused target costs no metadata or rendering.
export type TenantDeliveryInput =
  | TenantDeliveryMessage
  | (() => Promise<TenantDeliveryMessage> | TenantDeliveryMessage);

export interface DeliverToTenantDeps {
  discord?: DiscordApiFactory;
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? Reflect.get(value, key)
    : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

// The real REST client. https://discord.com only — the base URL is a
// constant, and every request passes `redirect: 'manual'` so a redirect is
// a failure, never followed: the bot token rides only the first request to
// the fixed Discord host. The token lives in the Authorization header for
// the lifetime of one call and is never part of a log line or an error.
export function createDiscordApi(options: {
  token: string;
  fetchImpl?: typeof fetch;
}): DiscordApi {
  const doFetch = options.fetchImpl ?? fetch;

  const request = async (path: string, init: RequestInit): Promise<Response> => {
    let res: Response;
    try {
      res = await doFetch(`${DISCORD_API}${path}`, {
        ...init,
        redirect: 'manual',
        headers: { authorization: `Bot ${options.token}`, ...(init.headers ?? {}) },
      });
    } catch {
      throw new DiscordError('Discord API unreachable');
    }
    return res;
  };

  return {
    async channel(channelId) {
      const res = await request(`/channels/${encodeURIComponent(channelId)}`, {});
      if (res.status === 404) return undefined;
      if (!res.ok) throw new DiscordError(`Discord API error ${res.status}`, res.status);
      const body: unknown = await res.json();
      const channel: DiscordChannel = { id: str(field(body, 'id')) ?? channelId };
      const guild = str(field(body, 'guild_id'));
      const parent = str(field(body, 'parent_id'));
      if (guild !== undefined) channel.guild_id = guild;
      if (parent !== undefined) channel.parent_id = parent;
      const type = field(body, 'type');
      if (typeof type === 'number') channel.type = type;
      return channel;
    },

    async postMessage(channelId, content, attachment, nonce) {
      const form = new FormData();
      // allowed_mentions.parse = [] turns every mention in the posted text
      // into plain text: remote transcript lines can never ping anyone.
      form.set(
        'payload_json',
        JSON.stringify({
          content,
          allowed_mentions: { parse: [] },
          ...(nonce === undefined ? {} : { nonce, enforce_nonce: true }),
        }),
      );
      if (attachment !== undefined) {
        form.set(
          'files[0]',
          new Blob([attachment.data], { type: attachment.mimeType ?? 'text/plain' }),
          attachment.name,
        );
      }
      const res = await request(`/channels/${encodeURIComponent(channelId)}/messages`, {
        method: 'POST',
        body: form,
      });
      if (!res.ok) throw new DiscordError(`Discord API error ${res.status}`, res.status);
      const body: unknown = await res.json();
      const id = str(field(body, 'id'));
      if (id === undefined) throw new DiscordError('Discord returned no message id');
      return id;
    },
  };
}

// Discord's 2000-character cap counts UTF-16 code units; stepping by code
// point keeps a surrogate pair whole instead of cutting one in half.
export function bound(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = '';
  for (const ch of text) {
    if (out.length + ch.length > max - 1) break;
    out += ch;
  }
  return `${out}…`;
}

function tenantDeliveryToken(tenant: DiscordDeliveryTenant): string {
  return (process.env[tenant.discord_delivery?.token_env ?? ''] ?? '').trim();
}

const THREAD_TYPES = new Set([10, 11, 12]);

// A thread is allowed only when its parent_id is present and listed; its own
// id never counts, so a known thread type (10, 11, 12) without parent_id fails
// closed. A channel inside a category carries a non-thread type and its own id
// is checked. A channel with a parent and no type is treated as a thread.
function targetAllowed(tenant: DiscordDeliveryTenant, targetId: string, channel: DiscordChannel | undefined): boolean {
  if (channel === undefined) return false;
  const channels = tenant.discord_channel_ids ?? [];
  const isThread =
    (channel.type !== undefined && THREAD_TYPES.has(channel.type)) ||
    (channel.type === undefined && channel.parent_id !== undefined);
  const inChannels = isThread
    ? channel.parent_id !== undefined && channels.includes(channel.parent_id)
    : channels.includes(targetId);
  const inGuild =
    tenant.discord_guild_id === undefined || channel.guild_id === tenant.discord_guild_id;
  return inChannels && inGuild;
}

export async function deliverToTenant(
  tenant: DiscordDeliveryTenant,
  target: string,
  input: TenantDeliveryInput,
  deps: DeliverToTenantDeps = {},
): Promise<TenantDeliveryResult> {
  const token = tenantDeliveryToken(tenant);
  if (tenant.discord_delivery === undefined || token === '') {
    return { status: 'failed', code: 'invalid_config' };
  }
  const discord = deps.discord ?? ((value: string) => createDiscordApi({ token: value }));
  const api = discord(token);
  let channel: DiscordChannel | undefined;
  try {
    channel = await api.channel(target);
  } catch (err) {
    return {
      status: 'failed',
      code: 'delivery_failed',
      ...(err instanceof DiscordError && err.status !== undefined ? { discord_status: err.status } : {}),
    };
  }
  if (!targetAllowed(tenant, target, channel)) {
    return { status: 'failed', code: 'delivery_refused' };
  }
  try {
    const message = typeof input === 'function' ? await input() : input;
    if (message.attachment !== undefined && attachmentBytes(message.attachment.data) > MAX_ATTACHMENT_BYTES) {
      return { status: 'failed', code: 'attachment_too_large' };
    }
    const message_id = await api.postMessage(target, message.content, message.attachment, message.nonce);
    return { status: 'sent', message_id };
  } catch (err) {
    if (err instanceof DiscordError && err.status === 413 && (typeof input === 'function' || input.nonce === undefined)) {
      return { status: 'failed', code: 'attachment_too_large' };
    }
    return {
      status: 'failed',
      code: 'delivery_failed',
      ...(err instanceof DiscordError && err.status !== undefined ? { discord_status: err.status } : {}),
    };
  }
}
