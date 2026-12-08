import { exec } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeWorkspacePath } from '../src/lib/agentUtils';
import type { BashExecutionResult, WorkspaceFileItem } from '../src/types';
import { WORKSPACE_DIR, ensureDirectories } from './storage';

const MAX_OUTPUT_CHARS = 32000;
const BASH_HISTORY: BashExecutionResult[] = [];

function truncateOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return (
    text.slice(0, MAX_OUTPUT_CHARS) +
    `\n... [salida truncada: ${text.length - MAX_OUTPUT_CHARS} caracteres omitidos]`
  );
}

export function runBashCommand(
  command: string,
  timeoutMs = 45000,
  subdir = ''
): Promise<BashExecutionResult> {
  ensureDirectories();
  const safeTimeout = Math.min(Math.max(Number(timeoutMs) || 45000, 1000), 120000);
  const cwd = subdir ? sanitizeWorkspacePath(WORKSPACE_DIR, subdir) : WORKSPACE_DIR;
  fs.mkdirSync(cwd, { recursive: true });

  const start = Date.now();
  return new Promise((resolve) => {
    exec(
      command,
      {
        cwd,
        shell: '/bin/bash',
        timeout: safeTimeout,
        maxBuffer: 8 * 1024 * 1024,
        env: {
          ...process.env,
          WORKSPACE_DIR,
          TERM: 'xterm-256color',
        },
      },
      (error, stdout, stderr) => {
        const durationMs = Date.now() - start;
        let exitCode: number | null = 0;
        let finalStderr = stderr || '';

        if (error) {
          exitCode = typeof error.code === 'number' ? error.code : 1;
          if (error.killed) {
            finalStderr += `\n[Proceso terminado por límite de tiempo: ${safeTimeout} ms]`;
          } else if (!finalStderr && error.message) {
            finalStderr = error.message;
          }
        }

        const result: BashExecutionResult = {
          id: crypto.randomUUID(),
          command,
          stdout: truncateOutput(stdout || ''),
          stderr: truncateOutput(finalStderr),
          exitCode,
          durationMs,
          cwd,
          executedAt: new Date().toISOString(),
        };

        BASH_HISTORY.unshift(result);
        if (BASH_HISTORY.length > 50) {
          BASH_HISTORY.pop();
        }
        resolve(result);
      }
    );
  });
}

export function getBashHistory(): BashExecutionResult[] {
  return BASH_HISTORY;
}

export function listWorkspaceFiles(subdir = ''): WorkspaceFileItem[] {
  ensureDirectories();
  const targetDir = subdir ? sanitizeWorkspacePath(WORKSPACE_DIR, subdir) : WORKSPACE_DIR;
  if (!fs.existsSync(targetDir)) {
    return [];
  }
  const entries = fs.readdirSync(targetDir, { withFileTypes: true });
  return entries
    .map((entry) => {
      const fullPath = path.join(targetDir, entry.name);
      const stat = fs.statSync(fullPath);
      return {
        name: entry.name,
        relativePath: path.relative(WORKSPACE_DIR, fullPath),
        isDirectory: entry.isDirectory(),
        sizeBytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

export function readWorkspaceFile(relativePath: string, maxChars = 40000): {
  path: string;
  sizeBytes: number;
  content: string;
  truncated: boolean;
} {
  ensureDirectories();
  const fullPath = sanitizeWorkspacePath(WORKSPACE_DIR, relativePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Archivo no encontrado: ${relativePath}`);
  }
  const stat = fs.statSync(fullPath);
  if (stat.isDirectory()) {
    throw new Error(`La ruta es un directorio, no un archivo: ${relativePath}`);
  }
  const buf = fs.readFileSync(fullPath);
  // Check for binary data
  const sample = buf.subarray(0, Math.min(buf.length, 512));
  const isBinary = sample.includes(0);
  if (isBinary) {
    return {
      path: relativePath,
      sizeBytes: stat.size,
      content: `[Archivo binario (${stat.size} bytes). Usa bash shell o herramientas de inspección para analizarlo.]`,
      truncated: false,
    };
  }
  const text = buf.toString('utf-8');
  const limit = Math.min(Math.max(maxChars, 500), 100000);
  const truncated = text.length > limit;
  return {
    path: relativePath,
    sizeBytes: stat.size,
    content: truncated ? text.slice(0, limit) + '\n... [contenido truncado]' : text,
    truncated,
  };
}

export function writeWorkspaceFile(relativePath: string, content: string): {
  path: string;
  sizeBytes: number;
} {
  ensureDirectories();
  const fullPath = sanitizeWorkspacePath(WORKSPACE_DIR, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf-8');
  const stat = fs.statSync(fullPath);
  return {
    path: path.relative(WORKSPACE_DIR, fullPath),
    sizeBytes: stat.size,
  };
}

export function deleteWorkspaceFile(relativePath: string): boolean {
  ensureDirectories();
  const fullPath = sanitizeWorkspacePath(WORKSPACE_DIR, relativePath);
  if (!fs.existsSync(fullPath)) return false;
  fs.rmSync(fullPath, { recursive: true, force: true });
  return true;
}
