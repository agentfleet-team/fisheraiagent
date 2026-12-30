import { transcriptRows, type Transcript } from '../transcript.js';

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

// 3661.5 -> "1:01:01", 62 -> "1:02"
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function srtTimestamp(seconds: number): string {
  const total = Math.max(0, seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const ms = Math.round((total - Math.floor(total)) * 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

export function transcriptToTxt(transcript: Transcript): string {
  const lines = transcriptRows(transcript).map(
    (b) => `[${formatDuration(b.start)}${b.gap ? ` - ${formatDuration(b.end)}` : ''}] ${b.text}`,
  );
  return `Transcript: ${transcript.source_url}\nLanguage: ${transcript.language}\n\n${lines.join('\n')}\n`;
}

export function transcriptToSrt(transcript: Transcript): string {
  return transcriptRows(transcript)
    .map(
      (b, i) =>
        `${i + 1}\n${srtTimestamp(b.start)} --> ${srtTimestamp(b.end)}\n${b.text}`,
    )
    .join('\n\n')
    .concat('\n');
}


