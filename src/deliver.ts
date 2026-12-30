import { messageForCode } from './errors.js';
import { formatDuration, transcriptToSrt, transcriptToTxt } from './bot/format.js';
import { parseVideoId, type ChannelId } from './ids.js';
import type { DeliveryOutcome, DeliveryView } from './jobs.js';
import { loggerFor, type LogFields, type LogSink } from './log.js';
import {
  createVideoMetadata,
  MIME_TYPES,
  renderTranscriptFile,
  type SavedFile,
  type VideoMetadata,
} from './save.js';
import {
  resolveTenant,
  tenantExtension,
  type FileExtension,
  type JobOrigin,
  type Tenant,
} from './tenants.js';
import type { Transcript } from './transcript.js';
import {
  bound,
  createDiscordApi,
  deliverToTenant,
  type DiscordApiFactory,
  type DiscordAttachment,
} from './discord/deliver.js';

export {
  createDiscordApi,
  DiscordError,
  type DiscordApi,
  type DiscordApiFactory,
  type DiscordAttachment,
  type DiscordChannel,
} from './discord/deliver.js';

// Service-side Discord delivery: after a job settles, the service posts its
// outcome into the Discord channel or thread the verified caller named,
// using the tenant's own file-deliverer bot token. The caller's bot never
// holds a Discord token — it only names the target.

// Discord message content is capped at 2000 characters.
const MAX_MESSAGE_CHARS = 2000;
// How many transcript lines the summary shows before the attachment carries
// the rest.
const FIRST_LINES = 3;

function savedLine(saved: SavedFile | undefined): string | undefined {
  if (saved === undefined) return undefined;
  return saved.type === 'google-drive'
    ? `Saved to Drive: ${saved.url}`
    : `Saved to NAS: ${saved.path}`;
}

const ATTACHMENT_FORMAT: Record<
  FileExtension,
  (transcript: Transcript, meta: VideoMetadata, now: Date) => string
> = {
  '.txt': (t) => transcriptToTxt(t),
  '.srt': (t) => transcriptToSrt(t),
  '.md': (t, meta, now) => renderTranscriptFile(t, meta, '.md', now),
};

// The message plus attachment a settled job becomes. A done job gets one
// bounded summary — language, covered length and the first transcript
// lines, with the Drive link when the transcript was saved — and the full
// transcript attached in the tenant's destination extension (`.txt` by
// default); a failed job gets one short line carrying the fixed error code.
// Transcript text reaches the message as ordinary post text, bounded,
// whitespace-collapsed and posted with all mentions disabled.
function renderDelivery(
  outcome: DeliveryOutcome,
  extension: FileExtension,
  meta: VideoMetadata,
  now: Date,
): {
  content: string;
  attachment?: DiscordAttachment;
} {
  const transcript = outcome.transcript;
  if (transcript === undefined || outcome.error !== undefined) {
    const code = outcome.error?.code ?? 'internal_error';
    return { content: `Transcript failed: ${code}` };
  }
  const covered = transcript.blocks.reduce((max, b) => Math.max(max, b.end), 0);
  // The source, metadata and saved-link lines always survive the cap: only
  // the transcript excerpt is bounded, to whatever room they leave.
  const head = [
    `Transcript: ${transcript.source_url}`,
    `Language: ${transcript.language} — ${formatDuration(covered)} covered`,
  ];
  if (transcript.gaps?.length) head.push(`Ranges without text: ${transcript.gaps.length}`);
  const excerptLines: string[] = [];
  for (const block of transcript.blocks.slice(0, FIRST_LINES)) {
    const text = block.text.replace(/\s+/g, ' ').trim();
    if (text !== '') excerptLines.push(`- ${text}`);
  }
  const link = savedLine(outcome.saved);
  const fixed = [...head, ...(link === undefined ? [] : [link])].join('\n');
  // The excerpt sits between head and link, so it pays for its own leading
  // separator; the head-to-link separator already counts in `fixed`.
  const excerptBudget =
    excerptLines.length === 0 ? 0 : MAX_MESSAGE_CHARS - fixed.length - 1;
  const excerpt =
    excerptBudget >= 1 ? bound(excerptLines.join('\n'), excerptBudget) : '';
  const parts = [head.join('\n')];
  if (excerpt !== '') parts.push(excerpt);
  if (link !== undefined) parts.push(link);
  return {
    content: parts.join('\n'),
    attachment: {
      name: `${transcript.video_id}${extension}`,
      data: ATTACHMENT_FORMAT[extension](transcript, meta, now),
      mimeType: MIME_TYPES[extension],
    },
  };
}

export interface DelivererDeps {
  // The tenants document source — the same loader the saver uses, re-read
  // so a config edit takes effect without a restart.
  loadTenants: () => Tenant[];
  // Builds the Discord client from the tenant's delivery token; tests
  // inject a fake. Unset means the real discord.com REST client.
  discord?: DiscordApiFactory;
  metadata?: (videoId: string) => Promise<VideoMetadata>;
  now?: () => Date;
  log?: LogSink;
}

// Returns the after-job hook the runner calls once an outcome exists for a
// job whose verified caller named `deliverTo`. The origin is an already-
// authenticated claim. The post goes out only when the resolved tenant
// still has discord_delivery and Discord reports the target — or a
// thread's parent — among that tenant's configured channel ids; anything
// else is delivery_refused with nothing posted. Every failure is reported
// in the view as delivery.failed with a fixed code, never thrown text.
export function createTranscriptDeliverer(
  deps: DelivererDeps,
): (origin: JobOrigin, deliverTo: ChannelId, outcome: DeliveryOutcome) => Promise<DeliveryView | undefined> {
  const log = loggerFor(deps.log);
  const discord = deps.discord ?? ((token: string) => createDiscordApi({ token }));
  const metadata = deps.metadata ?? createVideoMetadata();
  const failed = (code: 'delivery_failed' | 'delivery_refused' | 'invalid_config'): DeliveryView => ({
    status: 'failed',
    code,
    message: messageForCode(code),
  });
  return async (origin, deliverTo, outcome) => {
    const tenant = resolveTenant(deps.loadTenants(), origin);
    const fields: LogFields = { tenant: tenant?.id, channel: deliverTo };
    const token = (process.env[tenant?.discord_delivery?.token_env ?? ''] ?? '').trim();
    if (tenant === undefined || tenant.discord_delivery === undefined || token === '') {
      log('delivery_failed', { ...fields, code: 'invalid_config' });
      return failed('invalid_config');
    }
    const extension = tenantExtension(tenant);
    const result = await deliverToTenant(
      tenant,
      deliverTo,
      async () => {
        const meta =
          extension === '.md' && outcome.transcript !== undefined && outcome.error === undefined
            ? await metadata(outcome.transcript.video_id)
            : {};
        const now = deps.now?.() ?? new Date();
        return renderDelivery(outcome, extension, meta, now);
      },
      { discord },
    );
    if (result.status === 'sent') {
      log('delivery_sent', {
        ...fields,
        video: outcome.transcript === undefined ? undefined : parseVideoId(outcome.transcript.video_id),
      });
      return { status: 'sent', message_id: result.message_id };
    }
    // The transcript deliverer has one failure code for a post Discord refused.
    const code = result.code === 'attachment_too_large' ? 'delivery_failed' : result.code;
    log('delivery_failed', { ...fields, code });
    return failed(code);
  };
}
