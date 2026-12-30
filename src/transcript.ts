export interface TranscriptBlock {
  start: number;
  end: number;
  text: string;
}

// How a transcript was made: from a manual caption track, from the
// speech-recognition track (a job whose tenant sets `captions` to
// "manual-or-auto"), or by Gemini.
export type TranscriptSource = 'captions:manual' | 'captions:auto' | 'gemini';

export interface Transcript {
  video_id: string;
  source_url: string;
  language: string;
  blocks: TranscriptBlock[];
  source: TranscriptSource;
  gaps?: TranscriptGap[];
}

export interface TranscriptGap {
  start: number;
  end: number;
}

export const GAP_MARKER = 'No text for this part: no speech was found, or the model gave no answer.';

export function transcriptRows(transcript: Transcript): (TranscriptBlock & { gap?: true })[] {
  if (!transcript.gaps?.length) return transcript.blocks;
  const gaps: (TranscriptBlock & { gap?: true })[] = transcript.gaps.map((gap) => ({ ...gap, text: GAP_MARKER, gap: true }));
  return [...transcript.blocks, ...gaps]
    .sort((a, b) => a.start - b.start);
}
