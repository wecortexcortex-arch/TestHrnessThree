import { GoogleGenAI } from '@google/genai';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { sanitizeWorkspacePath } from '../src/lib/agentUtils';
import { WORKSPACE_DIR } from './storage';

const execFileAsync = promisify(execFile);

export type GeminiTtsVoice = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

function splitTextForTtsChunks(text: string, maxLen = 180): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!?¿¡;:])\s+/);
  const chunks: string[] = [];
  let buf = '';

  for (const sent of sentences) {
    if (!sent) continue;
    if ((buf + ' ' + sent).trim().length <= maxLen) {
      buf = (buf + ' ' + sent).trim();
    } else {
      if (buf) chunks.push(buf);
      if (sent.length <= maxLen) {
        buf = sent;
      } else {
        const words = sent.split(/\s+/);
        let wordBuf = '';
        for (const w of words) {
          if ((wordBuf + ' ' + w).trim().length <= maxLen) {
            wordBuf = (wordBuf + ' ' + w).trim();
          } else {
            if (wordBuf) chunks.push(wordBuf);
            wordBuf = w;
          }
        }
        buf = wordBuf;
      }
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

async function synthesizeChunkedGoogleTtsEs(
  text: string,
  targetFull: string,
  cleanSilences: boolean
): Promise<void> {
  const chunks = splitTextForTtsChunks(text, 175);
  if (chunks.length === 0) {
    throw new Error('Texto vacío para locución TTS.');
  }

  const tmpDir = `${targetFull}.tts_tmp_${Date.now()}`;
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    const chunkFiles: string[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const chunkUrl = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(chunks[i])}&tl=es&client=tw-ob`;
      const resp = await fetch(chunkUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
          Referer: 'https://translate.google.com/',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) {
        throw new Error(`TTS HTTP ${resp.status}`);
      }
      const arr = Buffer.from(await resp.arrayBuffer());
      if (arr.byteLength < 256) {
        throw new Error('TTS devolvió audio vacío');
      }
      const chunkPath = path.join(tmpDir, `chunk_${String(i).padStart(3, '0')}.mp3`);
      fs.writeFileSync(chunkPath, arr);
      chunkFiles.push(chunkPath);
    }

    const concatList = path.join(tmpDir, 'concat.txt');
    fs.writeFileSync(
      concatList,
      chunkFiles.map((cf) => `file '${cf.replace(/'/g, "'\\''")}'`).join('\n') + '\n',
      'utf-8'
    );

    const ext = path.extname(targetFull).toLowerCase();
    const filters = cleanSilences
      ? 'atempo=1.08,silenceremove=start_periods=1:start_silence=0.08:start_threshold=-40dB:stop_periods=-1:stop_duration=0.4:stop_threshold=-40dB,loudnorm=I=-16:TP=-1.5:LRA=11'
      : 'atempo=1.08,loudnorm=I=-16:TP=-1.5:LRA=11';

    const codecArgs =
      ext === '.mp3'
        ? ['-c:a', 'libmp3lame', '-b:a', '192k']
        : ext === '.m4a' || ext === '.aac'
          ? ['-c:a', 'aac', '-b:a', '160k']
          : ['-c:a', 'pcm_s16le'];

    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatList,
        '-af',
        filters,
        '-ar',
        '44100',
        ...codecArgs,
        targetFull,
      ],
      { maxBuffer: 4 * 1024 * 1024 }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function generateVoiceoverFile(params: {
  text: string;
  outputRelPath: string;
  voiceName?: GeminiTtsVoice;
  style?: string;
  cleanSilences?: boolean;
}): Promise<{
  path: string;
  sizeBytes: number;
  durationSeconds: number | null;
  model: string;
  voiceName: GeminiTtsVoice;
}> {
  const text = params.text.trim();
  if (!text) {
    throw new Error('El texto para la locución no puede estar vacío.');
  }

  const voiceName: GeminiTtsVoice = params.voiceName || 'Charon';
  const style =
    params.style?.trim() ||
    'Spanish science documentary narrator, clear, engaging, measured pace';
  const targetFull = sanitizeWorkspacePath(WORKSPACE_DIR, params.outputRelPath);
  fs.mkdirSync(path.dirname(targetFull), { recursive: true });

  let modelUsed = 'gemini-3.8-flash-lite-tts';
  let usedGemini = false;

  if (process.env.GEMINI_API_KEY) {
    try {
      const ttsAi = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      let response: Awaited<ReturnType<typeof ttsAi.models.generateContent>> | undefined;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          response = await ttsAi.models.generateContent({
            model: modelUsed,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text,
                    speechMetadata: { style },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          });
          break;
        } catch {
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      }
      const base64Audio =
        response?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (base64Audio) {
        const wavBuffer = Buffer.from(base64Audio, 'base64');
        const ext = path.extname(targetFull).toLowerCase();
        const needsTranscode = ext === '.mp3' || ext === '.aac' || ext === '.m4a' || params.cleanSilences;

        if (!needsTranscode && ext === '.wav') {
          fs.writeFileSync(targetFull, wavBuffer);
        } else {
          const tmpWav = `${targetFull}.raw.wav`;
          fs.writeFileSync(tmpWav, wavBuffer);
          try {
            const filters = params.cleanSilences
              ? 'silenceremove=start_periods=1:start_silence=0.1:start_threshold=-42dB:stop_periods=-1:stop_duration=0.4:stop_threshold=-42dB,loudnorm=I=-16:TP=-1.5:LRA=11'
              : 'loudnorm=I=-16:TP=-1.5:LRA=11';
            const codecArgs =
              ext === '.mp3'
                ? ['-c:a', 'libmp3lame', '-b:a', '192k']
                : ext === '.m4a' || ext === '.aac'
                  ? ['-c:a', 'aac', '-b:a', '160k']
                  : ['-c:a', 'pcm_s16le'];
            await execFileAsync(
              'ffmpeg',
              ['-y', '-i', tmpWav, '-af', filters, ...codecArgs, targetFull],
              { maxBuffer: 2 * 1024 * 1024 }
            );
          } finally {
            if (fs.existsSync(tmpWav)) {
              fs.unlinkSync(tmpWav);
            }
          }
        }
        usedGemini = true;
      }
    } catch {
      usedGemini = false;
    }
  }

  if (!usedGemini) {
    modelUsed = 'google-tts-es-neural-fallback';
    await synthesizeChunkedGoogleTtsEs(text, targetFull, params.cleanSilences !== false);
  }

  let durationSeconds: number | null = null;
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      targetFull,
    ]);
    const parsed = Number.parseFloat(stdout.trim());
    if (Number.isFinite(parsed)) {
      durationSeconds = Math.round(parsed * 100) / 100;
    }
  } catch {
    // ignore ffprobe failure
  }

  const stat = fs.statSync(targetFull);
  return {
    path: path.relative(WORKSPACE_DIR, targetFull),
    sizeBytes: stat.size,
    durationSeconds,
    model: modelUsed,
    voiceName,
  };
}
