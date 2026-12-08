import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import { sanitizeWorkspacePath } from '../src/lib/agentUtils';
import { WORKSPACE_DIR, ensureDirectories } from './storage';

const execFileAsync = promisify(execFile);

export interface WorkspaceMediaProbeResult {
  path: string;
  exists: boolean;
  sizeBytes: number;
  mimeType: string;
  mediaKind: 'video' | 'audio' | 'image' | 'other';
  isZeroBytes: boolean;
  looksLikeHtmlOrText: boolean;
  validMedia: boolean;
  browserCompatible: boolean;
  needsTranscode: boolean;
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  diagnosis: string;
}

const BROWSER_MP4_VIDEO_CODECS = new Set(['h264', 'avc1', 'vp9', 'av1']);
const BROWSER_MP4_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'flac']);
const BROWSER_WEBM_VIDEO_CODECS = new Set(['vp8', 'vp9', 'av1']);
const BROWSER_WEBM_AUDIO_CODECS = new Set(['opus', 'vorbis']);

export function getExplicitMediaMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mp4':
    case '.m4v':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.mov':
      return 'video/quicktime';
    case '.mkv':
      return 'video/x-matroska';
    case '.avi':
      return 'video/x-msvideo';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.ogg':
      return 'audio/ogg';
    case '.m4a':
      return 'audio/mp4';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.svg':
      return 'image/svg+xml';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.md':
    case '.txt':
      return 'text/plain; charset=utf-8';
    default:
      return 'application/octet-stream';
  }
}

function classifyMediaKind(ext: string): WorkspaceMediaProbeResult['mediaKind'] {
  if (['.mp4', '.m4v', '.webm', '.mov', '.mkv', '.avi'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.ogg', '.m4a'].includes(ext)) return 'audio';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext)) return 'image';
  return 'other';
}

export function detectTextOrHtmlStub(
  sample: Buffer,
  ext: string
): { isStub: boolean; reason?: string } {
  const kind = classifyMediaKind(ext);
  if (kind === 'other' || ext === '.svg') {
    return { isStub: false };
  }
  if (sample.length === 0) {
    return { isStub: true, reason: 'El archivo tiene 0 bytes.' };
  }

  const headUtf8 = sample.subarray(0, Math.min(sample.length, 256)).toString('utf-8').trimStart();
  const lowerHead = headUtf8.toLowerCase();

  if (
    lowerHead.startsWith('<!doctype html') ||
    lowerHead.startsWith('<html') ||
    lowerHead.startsWith('<?xml') ||
    lowerHead.startsWith('<head') ||
    lowerHead.startsWith('<body')
  ) {
    return {
      isStub: true,
      reason: `El archivo ${ext} contiene HTML en lugar de datos multimedia binarios (posible página de bloqueo o redirección).`,
    };
  }

  if (lowerHead.startsWith('{') && (lowerHead.includes('"error"') || lowerHead.includes('"message"'))) {
    return {
      isStub: true,
      reason: `El archivo ${ext} contiene una respuesta JSON de error en lugar de datos multimedia binarios.`,
    };
  }

  // Video/audio/raster binaries almost never consist exclusively of printable ASCII characters in the first 128 bytes
  const slice = sample.subarray(0, Math.min(sample.length, 128));
  const hasNullOrBinary = slice.some((b) => b < 9 || (b > 13 && b < 32) || b > 126);
  if (!hasNullOrBinary && kind === 'video') {
    return {
      isStub: true,
      reason: `El archivo ${ext} contiene texto plano en lugar de un contenedor de video binario.`,
    };
  }

  return { isStub: false };
}

function hasValidImageMagicBytes(sample: Buffer, ext: string): boolean {
  if (ext === '.svg') {
    const text = sample.toString('utf-8').toLowerCase();
    return text.includes('<svg');
  }
  if (sample.length < 4) return false;
  if (ext === '.png') {
    return sample[0] === 0x89 && sample[1] === 0x50 && sample[2] === 0x4e && sample[3] === 0x47;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return sample[0] === 0xff && sample[1] === 0xd8 && sample[2] === 0xff;
  }
  if (ext === '.gif') {
    return sample.subarray(0, 4).toString('ascii') === 'GIF8';
  }
  if (ext === '.webp') {
    return (
      sample.length >= 12 &&
      sample.subarray(0, 4).toString('ascii') === 'RIFF' &&
      sample.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return true;
}

export async function probeWorkspaceMedia(
  relativePath: string
): Promise<WorkspaceMediaProbeResult> {
  ensureDirectories();
  const cleanRel = relativePath
    .replace(/^\/app\/applet\//i, '')
    .replace(/^\/?\.?\/?workspace\//i, '')
    .replace(/^\/+/, '')
    .trim();

  const fullPath = sanitizeWorkspacePath(WORKSPACE_DIR, cleanRel);
  const ext = path.extname(fullPath).toLowerCase();
  const mimeType = getExplicitMediaMimeType(fullPath);
  const mediaKind = classifyMediaKind(ext);

  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return {
      path: cleanRel,
      exists: false,
      sizeBytes: 0,
      mimeType,
      mediaKind,
      isZeroBytes: false,
      looksLikeHtmlOrText: false,
      validMedia: false,
      browserCompatible: false,
      needsTranscode: false,
      diagnosis: `No existe el archivo "${cleanRel}" en ./workspace.`,
    };
  }

  const stat = fs.statSync(fullPath);
  if (stat.size === 0) {
    return {
      path: cleanRel,
      exists: true,
      sizeBytes: 0,
      mimeType,
      mediaKind,
      isZeroBytes: true,
      looksLikeHtmlOrText: false,
      validMedia: false,
      browserCompatible: false,
      needsTranscode: false,
      diagnosis: `Archivo vacío (0 bytes): "${cleanRel}". La descarga o generación falló sin escribir datos.`,
    };
  }

  const fd = fs.openSync(fullPath, 'r');
  const sample = Buffer.alloc(Math.min(stat.size, 512));
  try {
    fs.readSync(fd, sample, 0, sample.length, 0);
  } finally {
    fs.closeSync(fd);
  }

  const stubCheck = detectTextOrHtmlStub(sample, ext);
  if (stubCheck.isStub) {
    return {
      path: cleanRel,
      exists: true,
      sizeBytes: stat.size,
      mimeType,
      mediaKind,
      isZeroBytes: false,
      looksLikeHtmlOrText: true,
      validMedia: false,
      browserCompatible: false,
      needsTranscode: false,
      diagnosis: stubCheck.reason || `Contenido no binario en "${cleanRel}".`,
    };
  }

  if (mediaKind === 'image') {
    const validImg = hasValidImageMagicBytes(sample, ext);
    return {
      path: cleanRel,
      exists: true,
      sizeBytes: stat.size,
      mimeType,
      mediaKind,
      isZeroBytes: false,
      looksLikeHtmlOrText: false,
      validMedia: validImg,
      browserCompatible: validImg,
      needsTranscode: false,
      diagnosis: validImg
        ? `Imagen válida (${mimeType}, ${stat.size} bytes).`
        : `Cabecera de imagen corrupta o no coincide con extensión ${ext}.`,
    };
  }

  if (mediaKind === 'other') {
    return {
      path: cleanRel,
      exists: true,
      sizeBytes: stat.size,
      mimeType,
      mediaKind,
      isZeroBytes: false,
      looksLikeHtmlOrText: false,
      validMedia: stat.size > 0,
      browserCompatible: true,
      needsTranscode: false,
      diagnosis: `Archivo presente (${stat.size} bytes).`,
    };
  }

  // Video or audio: inspect streams with ffprobe
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=format_name,duration:stream=index,codec_type,codec_name,width,height',
        '-of',
        'json',
        fullPath,
      ],
      { timeout: 12000 }
    );
    const parsed = JSON.parse(stdout || '{}') as {
      format?: { format_name?: string; duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
      }>;
    };

    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    const durationNum = parsed.format?.duration ? Number(parsed.format.duration) : undefined;
    const durationSeconds =
      durationNum !== undefined && Number.isFinite(durationNum)
        ? Number(durationNum.toFixed(2))
        : undefined;

    if (mediaKind === 'video') {
      if (!videoStream || !videoStream.codec_name) {
        return {
          path: cleanRel,
          exists: true,
          sizeBytes: stat.size,
          mimeType,
          mediaKind,
          isZeroBytes: false,
          looksLikeHtmlOrText: false,
          validMedia: false,
          browserCompatible: false,
          needsTranscode: false,
          audioCodec: audioStream?.codec_name,
          durationSeconds,
          diagnosis: `El archivo "${cleanRel}" no contiene ninguna pista de video válida según ffprobe.`,
        };
      }

      const vCodec = videoStream.codec_name.toLowerCase();
      const aCodec = audioStream?.codec_name?.toLowerCase();

      let browserCompatible = false;
      if (ext === '.mp4' || ext === '.m4v') {
        browserCompatible =
          BROWSER_MP4_VIDEO_CODECS.has(vCodec) &&
          (!aCodec || BROWSER_MP4_AUDIO_CODECS.has(aCodec));
      } else if (ext === '.webm') {
        browserCompatible =
          BROWSER_WEBM_VIDEO_CODECS.has(vCodec) &&
          (!aCodec || BROWSER_WEBM_AUDIO_CODECS.has(aCodec));
      }

      const needsTranscode = !browserCompatible;
      return {
        path: cleanRel,
        exists: true,
        sizeBytes: stat.size,
        mimeType,
        mediaKind,
        isZeroBytes: false,
        looksLikeHtmlOrText: false,
        validMedia: true,
        browserCompatible,
        needsTranscode,
        videoCodec: vCodec,
        audioCodec: aCodec,
        width: videoStream.width,
        height: videoStream.height,
        durationSeconds,
        diagnosis: browserCompatible
          ? `Video reproducible en navegador (${vCodec}${aCodec ? ` + ${aCodec}` : ''}, ${videoStream.width ?? '?'}x${videoStream.height ?? '?'}, ${durationSeconds ?? '?'}s).`
          : `Contenedor/códec no óptimo para navegador (${ext} con video=${vCodec}${aCodec ? `, audio=${aCodec}` : ''}). Conviene transcodificar a MP4 H.264/AAC (+faststart).`,
      };
    }

    // Audio
    if (!audioStream || !audioStream.codec_name) {
      return {
        path: cleanRel,
        exists: true,
        sizeBytes: stat.size,
        mimeType,
        mediaKind,
        isZeroBytes: false,
        looksLikeHtmlOrText: false,
        validMedia: false,
        browserCompatible: false,
        needsTranscode: false,
        durationSeconds,
        diagnosis: `El archivo "${cleanRel}" no contiene una pista de audio válida.`,
      };
    }

    const aCodec = audioStream.codec_name.toLowerCase();
    const browserCompatible = ['.mp3', '.wav', '.ogg', '.m4a'].includes(ext);
    return {
      path: cleanRel,
      exists: true,
      sizeBytes: stat.size,
      mimeType,
      mediaKind,
      isZeroBytes: false,
      looksLikeHtmlOrText: false,
      validMedia: true,
      browserCompatible,
      needsTranscode: !browserCompatible,
      audioCodec: aCodec,
      durationSeconds,
      diagnosis: `Audio válido (${aCodec}, ${durationSeconds ?? '?'}s).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      path: cleanRel,
      exists: true,
      sizeBytes: stat.size,
      mimeType,
      mediaKind,
      isZeroBytes: false,
      looksLikeHtmlOrText: false,
      validMedia: false,
      browserCompatible: false,
      needsTranscode: false,
      diagnosis: `Contenedor multimedia dañado o no legible por ffprobe (${stat.size} bytes): ${msg.slice(0, 180)}`,
    };
  }
}

export async function transcodeVideoToBrowserMp4(
  relativePath: string,
  targetRelativePath?: string
): Promise<{
  ok: true;
  sourcePath: string;
  outputPath: string;
  probe: WorkspaceMediaProbeResult;
}> {
  const probe = await probeWorkspaceMedia(relativePath);
  if (!probe.exists) {
    throw new Error(probe.diagnosis);
  }
  if (probe.isZeroBytes || probe.looksLikeHtmlOrText || !probe.validMedia) {
    throw new Error(`No se puede convertir "${probe.path}": ${probe.diagnosis}`);
  }

  const srcFull = sanitizeWorkspacePath(WORKSPACE_DIR, probe.path);
  const srcExt = path.extname(srcFull).toLowerCase();

  let outRel = targetRelativePath
    ? targetRelativePath
        .replace(/^\/app\/applet\//i, '')
        .replace(/^\/?\.?\/?workspace\//i, '')
        .replace(/^\/+/, '')
        .trim()
    : '';
  if (!outRel) {
    if (srcExt === '.mp4') {
      outRel = probe.path;
    } else {
      outRel = `${probe.path.slice(0, -srcExt.length || undefined)}.mp4`;
    }
  }
  if (!outRel.toLowerCase().endsWith('.mp4')) {
    outRel = `${outRel}.mp4`;
  }

  const outFull = sanitizeWorkspacePath(WORKSPACE_DIR, outRel);
  fs.mkdirSync(path.dirname(outFull), { recursive: true });

  const inPlace = path.resolve(srcFull) === path.resolve(outFull);
  const tempOut = inPlace
    ? `${outFull}.repaired.${Date.now()}.mp4`
    : outFull;

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        srcFull,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'fast',
        '-crf',
        '23',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        tempOut,
      ],
      { timeout: 120000 }
    );
    if (inPlace) {
      fs.renameSync(tempOut, outFull);
    }
  } catch (err) {
    if (inPlace && fs.existsSync(tempOut)) {
      fs.rmSync(tempOut, { force: true });
    }
    throw new Error(
      `Falló la transcodificación FFmpeg a MP4 H.264: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const finalProbe = await probeWorkspaceMedia(outRel);
  if (!finalProbe.validMedia || !finalProbe.browserCompatible) {
    throw new Error(`El archivo convertido no pasó validación final: ${finalProbe.diagnosis}`);
  }

  return {
    ok: true,
    sourcePath: probe.path,
    outputPath: outRel,
    probe: finalProbe,
  };
}

export function streamMediaFileWithRanges(
  req: Request,
  res: Response,
  fullPath: string
): void {
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.status(404).json({ error: 'Archivo no encontrado.' });
    return;
  }

  const stat = fs.statSync(fullPath);
  const ext = path.extname(fullPath).toLowerCase();
  const mimeType = getExplicitMediaMimeType(fullPath);

  if (stat.size === 0) {
    res.status(422).json({
      error: 'Archivo multimedia vacío (0 bytes). La descarga o generación falló.',
      code: 'EMPTY_MEDIA_FILE',
      sizeBytes: 0,
    });
    return;
  }

  const fd = fs.openSync(fullPath, 'r');
  const sample = Buffer.alloc(Math.min(stat.size, 512));
  try {
    fs.readSync(fd, sample, 0, sample.length, 0);
  } finally {
    fs.closeSync(fd);
  }

  const stub = detectTextOrHtmlStub(sample, ext);
  if (stub.isStub) {
    res.status(422).json({
      error: stub.reason || 'El archivo no contiene datos binarios multimedia válidos.',
      code: 'INVALID_MEDIA_CONTAINER',
      sizeBytes: stat.size,
    });
    return;
  }

  res.setHeader('Content-Type', mimeType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'no-store');

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
    const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, '').split('-');
    let start = rawStart ? Number.parseInt(rawStart, 10) : 0;
    let end = rawEnd ? Number.parseInt(rawEnd, 10) : stat.size - 1;

    if (!rawStart && rawEnd) {
      const suffixLength = Number.parseInt(rawEnd, 10);
      start = Math.max(0, stat.size - suffixLength);
      end = stat.size - 1;
    }

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start >= stat.size ||
      end < start
    ) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      return;
    }

    end = Math.min(end, stat.size - 1);
    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', String(chunkSize));
    fs.createReadStream(fullPath, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(stat.size));
  fs.createReadStream(fullPath).pipe(res);
}
