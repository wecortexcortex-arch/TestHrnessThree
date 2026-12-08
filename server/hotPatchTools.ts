import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { AGENT_DATA_DIR, ensureDirectories } from './storage';

const execFileAsync = promisify(execFile);

const PROJECT_ROOT = process.cwd();
const BACKUP_DIR = path.join(AGENT_DATA_DIR, 'hotpatch-backups');

const ALLOWED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.css',
  '.html',
  '.json',
]);

let frontendInvalidateHook: ((relPath: string) => void) | null = null;

export function registerFrontendHotPatchHook(
  hook: (relPath: string) => void
): void {
  frontendInvalidateHook = hook;
}

export function sanitizeAppSourcePath(inputPath: string): {
  relPath: string;
  fullPath: string;
  isFrontend: boolean;
} {
  const cleaned = inputPath
    .trim()
    .replace(/^\/app\/applet\//i, '')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');

  if (
    !cleaned ||
    cleaned.includes('..') ||
    cleaned.includes('\0') ||
    cleaned.startsWith('.env') ||
    cleaned.startsWith('.git') ||
    cleaned.startsWith('.agent-data') ||
    cleaned.startsWith('node_modules') ||
    cleaned.startsWith('workspace') ||
    cleaned.startsWith('dist')
  ) {
    throw new Error(
      `Ruta bloqueada por seguridad: "${inputPath}". Solo se permite inspeccionar o parchear código de la app (src/, server/, server.ts, index.html).`
    );
  }

  const isTopAllowed = cleaned === 'server.ts' || cleaned === 'index.html';
  const isSrcAllowed = cleaned.startsWith('src/') || cleaned.startsWith('server/');
  if (!isTopAllowed && !isSrcAllowed) {
    throw new Error(
      `Ruta fuera del ámbito editable de la app: "${cleaned}". Usa rutas dentro de src/, server/, server.ts o index.html.`
    );
  }

  const fullPath = path.resolve(PROJECT_ROOT, cleaned);
  if (!fullPath.startsWith(PROJECT_ROOT + path.sep)) {
    throw new Error(`Escape de directorio bloqueado: ${inputPath}`);
  }

  const ext = path.extname(fullPath).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`Extensión no editable en caliente: ${ext}`);
  }

  const isFrontend = cleaned.startsWith('src/') || cleaned === 'index.html';
  return { relPath: cleaned, fullPath, isFrontend };
}

function collectAllowedSourceFiles(): string[] {
  const files: string[] = [];

  for (const top of ['index.html', 'server.ts']) {
    if (fs.existsSync(path.join(PROJECT_ROOT, top))) {
      files.push(top);
    }
  }

  const walk = (dirRel: string) => {
    const abs = path.join(PROJECT_ROOT, dirRel);
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const nextRel = path.posix.join(dirRel, entry.name);
      if (entry.isDirectory()) {
        walk(nextRel);
      } else if (entry.isFile() && ALLOWED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        files.push(nextRel);
      }
    }
  };

  walk('src');
  walk('server');
  return files.sort();
}

export function listAppSourceFiles(params?: {
  query?: string;
  subdir?: string;
  maxMatches?: number;
}): {
  files: Array<{ path: string; sizeBytes: number; isFrontend: boolean }>;
  matches: Array<{ path: string; line: number; preview: string }>;
} {
  const subdir = (params?.subdir || '').trim().replace(/^\/+/, '');
  const query = (params?.query || '').trim();
  const maxMatches = Math.min(Math.max(params?.maxMatches ?? 35, 1), 80);

  const allFiles = collectAllowedSourceFiles().filter(
    (rel) => !subdir || rel === subdir || rel.startsWith(`${subdir}/`) || rel.startsWith(subdir)
  );

  const files = allFiles.map((rel) => {
    const stat = fs.statSync(path.join(PROJECT_ROOT, rel));
    return {
      path: rel,
      sizeBytes: stat.size,
      isFrontend: rel.startsWith('src/') || rel === 'index.html',
    };
  });

  const matches: Array<{ path: string; line: number; preview: string }> = [];
  if (query) {
    let regex: RegExp | null = null;
    try {
      regex = new RegExp(query, 'i');
    } catch {
      regex = null;
    }
    const qLower = query.toLowerCase();

    for (const rel of allFiles) {
      if (matches.length >= maxMatches) break;
      const content = fs.readFileSync(path.join(PROJECT_ROOT, rel), 'utf-8');
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i];
        const hit = regex ? regex.test(lineText) : lineText.toLowerCase().includes(qLower);
        if (hit) {
          matches.push({
            path: rel,
            line: i + 1,
            preview: lineText.trim().slice(0, 160),
          });
          if (matches.length >= maxMatches) break;
        }
      }
    }
  }

  return { files, matches };
}

export function readAppSourceFile(params: {
  path: string;
  startLine?: number;
  endLine?: number;
}): {
  path: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  isFrontend: boolean;
  numberedContent: string;
} {
  const { relPath, fullPath, isFrontend } = sanitizeAppSourcePath(params.path);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`No existe el archivo de la app: ${relPath}`);
  }

  const lines = fs.readFileSync(fullPath, 'utf-8').split('\n');
  const totalLines = lines.length;
  const startLine = Math.max(1, Number(params.startLine) || 1);
  const requestedEnd = Number(params.endLine) || Math.min(totalLines, startLine + 179);
  // Cap single read window to 220 lines to protect local/cloud LLM context windows
  const endLine = Math.min(totalLines, Math.max(startLine, Math.min(requestedEnd, startLine + 219)));

  const numberedContent = lines
    .slice(startLine - 1, endLine)
    .map((line, idx) => `${startLine + idx}: ${line}`)
    .join('\n');

  return {
    path: relPath,
    totalLines,
    startLine,
    endLine,
    isFrontend,
    numberedContent,
  };
}

export async function runTypeScriptCheck(): Promise<{ ok: boolean; output: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      'npx',
      ['tsc', '--noEmit'],
      { cwd: PROJECT_ROOT, timeout: 30000 }
    );
    return {
      ok: true,
      output: [stdout, stderr].filter(Boolean).join('\n').trim() || 'TypeScript OK (0 errores).',
    };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const details = [e.stdout, e.stderr, e.message].filter(Boolean).join('\n').trim();
    return {
      ok: false,
      output: details.slice(0, 2400),
    };
  }
}

export async function patchAppSourceFile(params: {
  path: string;
  searchText: string;
  replaceText: string;
  replaceAll?: boolean;
  reason?: string;
}): Promise<{
  ok: boolean;
  path: string;
  occurrencesReplaced: number;
  backupPath: string;
  rolledBack: boolean;
  hotReloadMode: 'vite_live_reload' | 'server_restart_required';
  verification: string;
  message: string;
}> {
  ensureDirectories();
  const { relPath, fullPath, isFrontend } = sanitizeAppSourcePath(params.path);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`No existe el archivo a parchear: ${relPath}`);
  }
  if (!params.searchText) {
    throw new Error('Debes indicar "searchText" con el fragmento exacto a reemplazar.');
  }
  if (params.searchText === params.replaceText) {
    throw new Error('"replaceText" es idéntico a "searchText"; no hay cambios por aplicar.');
  }

  const originalContent = fs.readFileSync(fullPath, 'utf-8');
  const parts = originalContent.split(params.searchText);
  const occurrences = parts.length - 1;

  if (occurrences === 0) {
    throw new Error(
      `No se encontró exactamente "searchText" dentro de ${relPath}. Lee las líneas con app_read_source e incluye la indentación exacta.`
    );
  }
  if (occurrences > 1 && !params.replaceAll) {
    throw new Error(
      `Se encontraron ${occurrences} coincidencias de "searchText" en ${relPath}. Añade más líneas de contexto para hacerlo único o pasa replaceAll: true.`
    );
  }

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeName = relPath.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const backupPath = path.join(BACKUP_DIR, `${safeName}.${stamp}.bak`);
  fs.writeFileSync(backupPath, originalContent, 'utf-8');

  const updatedContent = params.replaceAll
    ? originalContent.split(params.searchText).join(params.replaceText)
    : parts[0] + params.replaceText + parts.slice(1).join(params.searchText);

  fs.writeFileSync(fullPath, updatedContent, 'utf-8');

  const tsc = await runTypeScriptCheck();
  if (!tsc.ok) {
    fs.writeFileSync(fullPath, originalContent, 'utf-8');
    return {
      ok: false,
      path: relPath,
      occurrencesReplaced: 0,
      backupPath: path.relative(PROJECT_ROOT, backupPath),
      rolledBack: true,
      hotReloadMode: isFrontend ? 'vite_live_reload' : 'server_restart_required',
      verification: tsc.output,
      message: `El parche en ${relPath} rompió la compilación TypeScript y fue revertido automáticamente desde el backup. Corrige los tipos e inténtalo de nuevo.\n${tsc.output}`,
    };
  }

  if (isFrontend) {
    try {
      frontendInvalidateHook?.(relPath);
    } catch {
      // ignore cache invalidation error
    }
  }

  return {
    ok: true,
    path: relPath,
    occurrencesReplaced: params.replaceAll ? occurrences : 1,
    backupPath: path.relative(PROJECT_ROOT, backupPath),
    rolledBack: false,
    hotReloadMode: isFrontend ? 'vite_live_reload' : 'server_restart_required',
    verification: tsc.output,
    message: isFrontend
      ? `Parche aplicado y validado en ${relPath} (${params.reason || 'hot-fix en caliente'}). La caché de Vite se invalidó; recarga la vista para ver el cambio en vivo.`
      : `Parche aplicado y validado en ${relPath} (${params.reason || 'hot-fix en caliente'}). Archivo de backend actualizado; requiere reinicio del servidor para activar la nueva lógica.`,
  };
}
