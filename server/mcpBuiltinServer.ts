import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  extractGoogleDriveFileId,
  parseDuckDuckGoSearchHtml,
  parseYouTubeInitialDataFromHtml,
  sanitizeWorkspacePath,
} from '../src/lib/agentUtils';
import {
  extractYouTubeVideoId,
  resolveYouTubeCookiesPath,
} from './hostEmbodiment';

const execFileAsync = promisify(execFile);
const WORKSPACE_DIR = path.resolve(process.cwd(), 'workspace');
fs.mkdirSync(WORKSPACE_DIR, { recursive: true });

const server = new McpServer({
  name: 'drive-and-sys-mcp',
  version: '1.0.0',
});

function parseFilenameFromHeaders(headers: Headers): string | null {
  const disp = headers.get('content-disposition');
  if (!disp) return null;
  const utfMatch = disp.match(/filename\*=UTF-8''([^;\n]+)/i);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1].trim());
    } catch {
      return utfMatch[1].trim();
    }
  }
  const basicMatch = disp.match(/filename="?([^";\n]+)"?/i);
  return basicMatch?.[1]?.trim() || null;
}

server.registerTool(
  'fetch_google_drive_file',
  {
    description:
      'Descarga un archivo público de Google Drive por URL o ID en el directorio ./workspace, manejando automáticamente advertencias de escaneo antivirus y devolviendo su nombre, tamaño y estructura si es ZIP.',
    inputSchema: {
      urlOrId: z.string().describe('URL completa de Google Drive o ID del archivo'),
      destFilename: z
        .string()
        .optional()
        .describe('Nombre de archivo opcional dentro de ./workspace'),
    },
  },
  async ({ urlOrId, destFilename }) => {
    const fileId = extractGoogleDriveFileId(urlOrId);
    if (!fileId) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `No se pudo extraer un ID válido de Google Drive de: ${urlOrId}`,
          },
        ],
      };
    }

    try {
      const initialUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
      let response = await fetch(initialUrl, { redirect: 'follow' });
      const contentType = response.headers.get('content-type') || '';
      let detectedName = parseFilenameFromHeaders(response.headers);

      // Handle Google Drive virus scan confirmation HTML page
      if (contentType.includes('text/html')) {
        const html = await response.text();
        const nameMatch = html.match(/class="uc-name-size"[^>]*><a[^>]*>([^<]+)<\/a>/i);
        if (nameMatch?.[1]) {
          detectedName = nameMatch[1].trim();
        }
        const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/i);
        const confirmMatch = html.match(/name="confirm"\s+value="([^"]+)"/i);
        const confirmVal = confirmMatch?.[1] || 't';
        const confirmUrl = new URL('https://drive.usercontent.google.com/download');
        confirmUrl.searchParams.set('id', fileId);
        confirmUrl.searchParams.set('export', 'download');
        confirmUrl.searchParams.set('confirm', confirmVal);
        if (uuidMatch?.[1]) {
          confirmUrl.searchParams.set('uuid', uuidMatch[1]);
        }

        response = await fetch(confirmUrl.toString(), { redirect: 'follow' });
        detectedName = parseFilenameFromHeaders(response.headers) || detectedName;
      }

      if (!response.ok) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Error HTTP ${response.status} al descargar desde Google Drive (${fileId}).`,
            },
          ],
        };
      }

      const finalName = path.basename(
        destFilename?.trim() || detectedName || `drive_${fileId}.bin`
      );
      const destPath = sanitizeWorkspacePath(WORKSPACE_DIR, finalName);
      const arrayBuf = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      fs.writeFileSync(destPath, buffer);

      const result: Record<string, unknown> = {
        fileId,
        savedAs: path.relative(WORKSPACE_DIR, destPath),
        sizeBytes: buffer.length,
        contentType: response.headers.get('content-type') || 'application/octet-stream',
      };

      if (finalName.toLowerCase().endsWith('.zip')) {
        try {
          const { stdout } = await execFileAsync('unzip', ['-l', destPath], {
            maxBuffer: 2 * 1024 * 1024,
          });
          result.zipListing = stdout.split('\n').slice(0, 60).join('\n');
        } catch (zipErr) {
          result.zipListingError = String(zipErr);
        }
      }

      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Error al descargar archivo de Drive: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }
  }
);

server.registerTool(
  'inspect_zip_archive',
  {
    description:
      'Lista las entradas de un archivo .zip en ./workspace o extrae su contenido/archivos específicos.',
    inputSchema: {
      zipPath: z.string().describe('Ruta relativa del archivo .zip dentro de ./workspace'),
      extractToDir: z
        .string()
        .optional()
        .describe('Directorio opcional dentro de ./workspace donde extraer los archivos'),
      readEntry: z
        .string()
        .optional()
        .describe('Ruta interna de un archivo de texto dentro del ZIP para leerlo sin extraer todo'),
    },
  },
  async ({ zipPath, extractToDir, readEntry }) => {
    try {
      const fullZipPath = sanitizeWorkspacePath(WORKSPACE_DIR, zipPath);
      if (!fs.existsSync(fullZipPath)) {
        return {
          isError: true,
          content: [{ type: 'text', text: `No existe el archivo ZIP: ${zipPath}` }],
        };
      }

      if (readEntry) {
        const { stdout } = await execFileAsync('unzip', ['-p', fullZipPath, readEntry], {
          maxBuffer: 2 * 1024 * 1024,
        });
        return {
          content: [
            {
              type: 'text',
              text: stdout.slice(0, 30000),
            },
          ],
        };
      }

      if (extractToDir) {
        const destDir = sanitizeWorkspacePath(WORKSPACE_DIR, extractToDir);
        fs.mkdirSync(destDir, { recursive: true });
        const { stdout } = await execFileAsync('unzip', ['-o', fullZipPath, '-d', destDir], {
          maxBuffer: 4 * 1024 * 1024,
        });
        return {
          content: [
            {
              type: 'text',
              text: `Extraído en ${path.relative(WORKSPACE_DIR, destDir)}:\n${stdout.slice(0, 12000)}`,
            },
          ],
        };
      }

      const { stdout } = await execFileAsync('unzip', ['-l', fullZipPath], {
        maxBuffer: 2 * 1024 * 1024,
      });
      return {
        content: [{ type: 'text', text: stdout }],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Error al procesar ZIP: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }
  }
);

server.registerTool(
  'system_diagnostics',
  {
    description:
      'Obtiene información real del sistema operativo, CPU, memoria RAM, herramientas CLI instaladas (python3, curl, unzip, node, ffmpeg) y archivos actuales en ./workspace.',
    inputSchema: {},
  },
  async () => {
    const checkTool = async (cmd: string) => {
      try {
        const { stdout } = await execFileAsync('which', [cmd]);
        return stdout.trim() || 'disponible';
      } catch {
        return 'no instalado';
      }
    };

    const [python3, curl, unzip, ffmpeg, git] = await Promise.all([
      checkTool('python3'),
      checkTool('curl'),
      checkTool('unzip'),
      checkTool('ffmpeg'),
      checkTool('git'),
    ]);

    const workspaceFiles = fs.existsSync(WORKSPACE_DIR)
      ? fs.readdirSync(WORKSPACE_DIR).slice(0, 50)
      : [];

    const payload = {
      platform: `${os.platform()} ${os.release()} (${os.arch()})`,
      nodeVersion: process.version,
      cpus: os.cpus().length,
      freeMemoryMB: Math.round(os.freemem() / (1024 * 1024)),
      totalMemoryMB: Math.round(os.totalmem() / (1024 * 1024)),
      workspaceDir: WORKSPACE_DIR,
      workspaceFiles,
      cliTools: { python3, curl, unzip, ffmpeg, git },
    };

    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    };
  }
);

server.registerTool(
  'http_fetch',
  {
    description: 'Realiza una petición HTTP GET/POST a una URL pública y devuelve estado y cuerpo.',
    inputSchema: {
      url: z.string().describe('URL HTTP o HTTPS a consultar'),
      method: z.enum(['GET', 'POST']).optional().describe('Método HTTP (por defecto GET)'),
    },
  },
  async ({ url, method }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Solo se permiten URLs http:// o https://' }],
        };
      }
      const res = await fetch(url, { method: method || 'GET', redirect: 'follow' });
      const text = await res.text();
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                status: res.status,
                contentType: res.headers.get('content-type'),
                bodyPreview: text.slice(0, 12000),
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Error en http_fetch: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }
  }
);

server.registerTool(
  'search_youtube',
  {
    description:
      'Busca videos reales en YouTube por palabras clave y devuelve título, URL, canal, duración y vistas sin descargar HTML gigante.',
    inputSchema: {
      query: z.string().describe('Término o frase de búsqueda en YouTube'),
      maxResults: z
        .number()
        .int()
        .min(1)
        .max(15)
        .optional()
        .describe('Cantidad máxima de videos a devolver (por defecto 8)'),
    },
  },
  async ({ query, maxResults }) => {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'El parámetro query no puede estar vacío.' }],
      };
    }
    const limit = Math.min(Math.max(maxResults ?? 8, 1), 15);
    try {
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}`;
      const res = await fetch(searchUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `YouTube devolvió HTTP ${res.status} (${res.statusText}).`,
            },
          ],
        };
      }
      const html = await res.text();
      const results = parseYouTubeInitialDataFromHtml(html, limit);
      if (results.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `No se encontraron resultados estructurados en YouTube para "${cleanQuery}".`,
            },
          ],
        };
      }
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                query: cleanQuery,
                count: results.length,
                results,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Error buscando en YouTube: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }
  }
);

server.registerTool(
  'web_search',
  {
    description:
      'Busca en la web en tiempo real (documentación, skills, paquetes Python/npm, herramientas CLI, investigación científica) y devuelve resultados limpios con título, URL y fragmento.',
    inputSchema: {
      query: z.string().describe('Consulta o palabras clave a buscar en la web'),
      maxResults: z
        .number()
        .int()
        .min(1)
        .max(12)
        .optional()
        .describe('Cantidad máxima de resultados (por defecto 8)'),
    },
  },
  async ({ query, maxResults }) => {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'El parámetro query no puede estar vacío.' }],
      };
    }
    const limit = Math.min(Math.max(maxResults ?? 8, 1), 12);
    try {
      const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`;
      const res = await fetch(searchUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `El buscador web devolvió HTTP ${res.status} (${res.statusText}).`,
            },
          ],
        };
      }
      const html = await res.text();
      const results = parseDuckDuckGoSearchHtml(html, limit);
      if (results.length === 0) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `No se obtuvieron resultados web estructurados para "${cleanQuery}". Prueba con términos en inglés o usa http_fetch directamente.`,
            },
          ],
        };
      }
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                query: cleanQuery,
                count: results.length,
                results,
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Error ejecutando web_search: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }
  }
);

server.registerTool(
  'download_media_url',
  {
    description:
      'Descarga un video o audio real desde una URL (YouTube, enlaces directos .mp4/.webm/.mp3) hacia ./workspace usando yt-dlp/HTTP y valida con ffprobe que el archivo no esté vacío ni corrupto.',
    inputSchema: {
      url: z.string().describe('URL completa del video o archivo multimedia'),
      outputPath: z
        .string()
        .optional()
        .describe('Ruta relativa de salida dentro de ./workspace (ej. video_descargado.mp4)'),
    },
  },
  async ({ url, outputPath }) => {
    const cleanUrl = url.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'La URL debe empezar por http:// o https://.' }],
      };
    }

    const rawRel = (outputPath || 'video_descargado.mp4')
      .replace(/^\/app\/applet\//i, '')
      .replace(/^\/?\.?\/?workspace\//i, '')
      .replace(/^\/+/, '')
      .trim() || 'video_descargado.mp4';

    let targetFullPath: string;
    try {
      targetFullPath = sanitizeWorkspacePath(WORKSPACE_DIR, rawRel);
    } catch (err) {
      return {
        isError: true,
        content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
      };
    }
    fs.mkdirSync(path.dirname(targetFullPath), { recursive: true });
    if (fs.existsSync(targetFullPath) && fs.statSync(targetFullPath).size === 0) {
      fs.rmSync(targetFullPath, { force: true });
    }

    const isDirectMedia = /\.(mp4|m4v|webm|mov|mp3|wav|ogg)(\?.*)?$/i.test(cleanUrl);

    if (isDirectMedia) {
      try {
        const resp = await fetch(cleanUrl, {
          headers: { 'User-Agent': 'Mozilla/5.0' },
          signal: AbortSignal.timeout(45000),
        });
        const contentType = (resp.headers.get('content-type') || '').toLowerCase();
        if (!resp.ok) {
          return {
            isError: true,
            content: [{ type: 'text', text: `Error HTTP ${resp.status} descargando ${cleanUrl}.` }],
          };
        }
        if (contentType.includes('text/html')) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: `La URL devolvió una página HTML (${contentType}) en lugar de un archivo multimedia binario.`,
              },
            ],
          };
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length === 0) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'La URL devolvió 0 bytes.' }],
          };
        }
        fs.writeFileSync(targetFullPath, buf);
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Falló la descarga HTTP directa: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    } else {
      const ytDlpCandidates = [
        '/usr/local/bin/yt-dlp',
        path.resolve(process.cwd(), '.agent-data', 'bin', 'yt-dlp'),
      ];
      const ytDlpBin =
        ytDlpCandidates.find((p) => fs.existsSync(p)) || 'yt-dlp';
      const cookiesPath = resolveYouTubeCookiesPath();
      const ytArgs = [
        '--no-playlist',
        ...(cookiesPath ? ['--cookies', cookiesPath] : []),
        '-f',
        'bv*[vcodec^=avc1]+ba[acodec^=mp4a]/b[ext=mp4]/b',
        '--merge-output-format',
        'mp4',
        '-o',
        targetFullPath,
        cleanUrl,
      ];
      try {
        await execFileAsync(ytDlpBin, ytArgs, { timeout: 60000 });
      } catch (err) {
        if (fs.existsSync(targetFullPath) && fs.statSync(targetFullPath).size === 0) {
          fs.rmSync(targetFullPath, { force: true });
        }
        const e = err as { stderr?: string; stdout?: string; message?: string; code?: string };
        const details = [e.stderr, e.stdout, e.message].filter(Boolean).join('\n');
        const botBlocked = /Sign in to confirm you.?re not a bot|cookies/i.test(details);
        const missingBinary = e.code === 'ENOENT' || /ENOENT/i.test(details);
        const ytId = extractYouTubeVideoId(cleanUrl);
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text:
                ytId || botBlocked || missingBinary
                  ? JSON.stringify(
                      {
                        ok: false,
                        botBlocked,
                        missingYtDlp: missingBinary,
                        youtubeFallbackAvailable: Boolean(ytId),
                        videoId: ytId,
                        url: cleanUrl,
                        embedUrl: ytId ? `https://www.youtube.com/embed/${ytId}` : undefined,
                        cookiesConfigured: Boolean(cookiesPath),
                        message: missingBinary
                          ? `El binario yt-dlp no está instalado en el servidor. No se generó archivo falso en ${rawRel}.`
                          : botBlocked
                            ? `YouTube bloqueó la descarga directa MP4 desde la IP del servidor ("Sign in to confirm you're not a bot"). No se generó archivo falso en ${rawRel}.`
                            : `yt-dlp no pudo descargar el video (${rawRel}): ${details.slice(0, 400)}`,
                        nextActionForAgent: ytId
                          ? `Llama inmediatamente a \`present_media_in_chat\` con \`youtubeUrl="${cleanUrl}"\` para mostrar y reproducir el video real aquí en el chat, e informa honestamente por qué no se guardó un .mp4 local.`
                          : 'Informa al usuario el error real o usa host_system_control para instalar yt-dlp / solicitar un enlace directo MP4.',
                      },
                      null,
                      2
                    )
                  : `yt-dlp no pudo descargar el video (${rawRel}): ${details.slice(0, 500)}`,
            },
          ],
        };
      }
    }

    if (!fs.existsSync(targetFullPath) || fs.statSync(targetFullPath).size === 0) {
      if (fs.existsSync(targetFullPath)) fs.rmSync(targetFullPath, { force: true });
      return {
        isError: true,
        content: [{ type: 'text', text: `La descarga no produjo un archivo válido en ${rawRel} (0 bytes).` }],
      };
    }

    try {
      const { stdout } = await execFileAsync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration:stream=codec_type,codec_name,width,height',
          '-of',
          'json',
          targetFullPath,
        ],
        { timeout: 12000 }
      );
      const stat = fs.statSync(targetFullPath);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                ok: true,
                outputPath: path.relative(WORKSPACE_DIR, targetFullPath),
                sizeBytes: stat.size,
                probe: JSON.parse(stdout || '{}'),
              },
              null,
              2
            ),
          },
        ],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `El archivo descargado ${rawRel} no es un medio reproducible válido según ffprobe: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('MCP builtin server error:', err);
  process.exit(1);
});
