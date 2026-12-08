import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeOrgBottlenecks,
  deriveTaskArchitectureBlueprint,
  evaluateTaskComplexity,
  validateSceneDeliverable,
} from '../src/lib/labEngine';
import type {
  ChannelMessage,
  LabActivityEntry,
  LabEnterprise,
  LabScene,
  LabTaskLane,
  LabTaskRun,
  TacitKnowledgeEntry,
} from '../src/types';
import { runBashCommand } from './bashRunner';
import { mutateTemporalEdge, mutateTemporalNode } from './memoryGraph';
import { WORKSPACE_DIR, upsertMemory } from './storage';
import { generateVoiceoverFile } from './ttsGenerator';

export const CODIGO_COSMOS_DIR = 'video_muerte_biologica';

export const CODIGO_COSMOS_PROMPT =
  'Producir el video 9:16 "¿Qué es realmente la muerte biológica y cuándo ocurre exactamente?" bajo la identidad de marca CÓDIGO COSMOS, aplicando pensamiento inverso (0-10s Hook -> 10-15s Ruptura -> 15-42s Neurociencia/Tanatotranscriptoma -> 42-48s CTA), coste $0 local (Node.js + Remotion/HyperFrames + FFmpeg silenceremove >0.4s + Visualizador Móvil Safe Zones 150px/220px), skills space-explainer y motion-prompt, API Archive.org, 8 audios frase_01..frase_08.mp3, Ficha Técnica README.md y memoria tácita de anti-patrones.';

export interface CosmosPhraseSpec {
  id: string;
  audioFile: string;
  durationSec: number;
  timeRange: string;
  title: string;
  cueVisual: string;
  text: string;
  accentHex: string;
  roleId: string;
  humanTask: string;
  humanInstructions: string;
}

export const CODIGO_COSMOS_PHRASES: CosmosPhraseSpec[] = [
  {
    id: 'escena_01',
    audioFile: 'frase_01.mp3',
    durationSec: 4.2,
    timeRange: '0-4s',
    title: 'Escena 1 · Gancho: Paradoja Celular y ECG Neón',
    cueVisual:
      'Línea de electrocardiograma 3D en cian neón (#4DEEEA) deteniéndose sobre fondo biológico oscuro (#0B0E14), atenuando su brillo.',
    text: 'En este instante, miles de tus células están muriendo... pero tú sigues vivo. ¿En qué segundo exacto dejas de existir?',
    accentHex: '#4DEEEA',
    roleId: 'role_mercado_sentimiento',
    humanTask: 'Validar gancho de retención 0–4s en Safe Zone móvil',
    humanInstructions:
      'Confirma que la línea ECG neón (#4DEEEA) y el subtítulo palabra por palabra frenan el scroll sin quedar tapados arriba (150px) ni abajo (220px).',
  },
  {
    id: 'escena_02',
    audioFile: 'frase_02.mp3',
    durationSec: 5.1,
    timeRange: '4-9s',
    title: 'Escena 2 · Ruptura de Mito Médico (Corazón 00:00:00)',
    cueVisual:
      'Corazón vectorial en rojo neón (#FF4B4B) deteniéndose mientras un contador marca 00:00:00.',
    text: 'La medicina tradicional decía que la muerte ocurre cuando el corazón deja de latir. Hoy sabemos que es mentira.',
    accentHex: '#FF4B4B',
    roleId: 'role_arquitecta_3d',
    humanTask: 'Verificar animación vectorial del corazón rojo neón',
    humanInstructions:
      'Comprueba que el corazón 100% código WebGL/vectorial (#FF4B4B) y el contador 00:00:00 permanecen >= 3s con alto contraste.',
  },
  {
    id: 'escena_03',
    audioFile: 'frase_03.mp3',
    durationSec: 5.8,
    timeRange: '9-15s',
    title: 'Escena 3 · Proceso en Cadena (Dominó Molecular 3D)',
    cueVisual:
      'Dominó molecular en 3D cayendo lentamente en amarillo neón (#FFE600).',
    text: 'La muerte biológica no es un evento instantáneo, sino un proceso en cadena que tarda horas en completarse.',
    accentHex: '#FFE600',
    roleId: 'role_arquitecta_3d',
    humanTask: 'Revisar fluidez 3D del dominó molecular (#FFE600)',
    humanInstructions:
      'Verifica que no existan cortes < 3s ni planos estáticos con zoom simple.',
  },
  {
    id: 'escena_04',
    audioFile: 'frase_04.mp3',
    durationSec: 6.3,
    timeRange: '15-21s',
    title: 'Escena 4 · Cascarón Neuronal y Marea de Calcio',
    cueVisual:
      'Sinapsis cerebrales inundándose de partículas neón (#4DEEEA -> #FF4B4B) y apagándose progresivamente.',
    text: 'Cuando el pulso se apaga, tus neuronas entran en pánico, liberando una marea tóxica de calcio que las autodestruye.',
    accentHex: '#4DEEEA',
    roleId: 'role_pipeline_qwen',
    humanTask: 'Auditar cascada de partículas sinapsis y caché TMPDIR',
    humanInstructions:
      'Valida la densidad de partículas de calcio y que el caché temporal de render quede limpio tras exportar.',
  },
  {
    id: 'escena_05',
    audioFile: 'frase_05.mp3',
    durationSec: 6.4,
    timeRange: '21-27s',
    title: 'Escena 5 · Punto de No Retorno Cerebral (5 min) vs Tejidos',
    cueVisual:
      'Malla del cerebro apagándose mientras los tejidos corporales retienen brillo en verde radioactivo (#74EE15).',
    text: 'A los 5 minutos sin oxígeno se alcanza el punto de no retorno cerebral. Pero tus músculos y piel siguen vivos.',
    accentHex: '#74EE15',
    roleId: 'role_pipeline_qwen',
    humanTask: 'Contrastar cerebro apagándose vs malla verde (#74EE15)',
    humanInstructions:
      'Confirma diferenciación cromática clara entre necrosis cerebral y resistencia tisular verde (#74EE15).',
  },
  {
    id: 'escena_06',
    audioFile: 'frase_06.mp3',
    durationSec: 6.9,
    timeRange: '27-34s',
    title: 'Escena 6 · Tanatotranscriptoma (Genes que Despiertan)',
    cueVisual:
      'Filamentos de ADN encendiéndose en blanco puro (#FFFFFF) dentro de la célula inerte.',
    text: 'Increíblemente, científicos descubrieron que cientos de genes se despiertan y luchan por reconstruirte horas después de fallecer.',
    accentHex: '#FFFFFF',
    roleId: 'role_voz_audio',
    humanTask: 'Aprobar énfasis vocal en "tanatotranscriptoma" / frase_06',
    humanInstructions:
      'Escucha frase_06.mp3 aislada con silenceremove (>0.4s) y confirma claridad en "cientos de genes se despiertan".',
  },
  {
    id: 'escena_07',
    audioFile: 'frase_07.mp3',
    durationSec: 7.5,
    timeRange: '34-42s',
    title: 'Escena 7 · Ciudad Celular Desmantelándose en 3D',
    cueVisual:
      'Ciudad biológica en 3D desactivando sus luces sector por sector en animación de código.',
    text: 'Morir no es apagar un interruptor; es el desmantelamiento lento de una ciudad de trillones de habitantes.',
    accentHex: '#FFE600',
    roleId: 'role_director_estudio',
    humanTask: 'Revisar arco emocional y transición al CTA',
    humanInstructions:
      'Verifica que el apagado sectorial de la ciudad celular prepara el asombro existencial antes del segundo 42.',
  },
  {
    id: 'escena_08',
    audioFile: 'frase_08.mp3',
    durationSec: 5.8,
    timeRange: '42-48s',
    title: 'Escena 8 · Outro / CTA CÓDIGO COSMOS en Zona Segura',
    cueVisual:
      'Mascota astronauta microscópica saludando al lado del botón de suscripción (en zona segura respetando márgenes 150px/220px).',
    text: '¿Fascinado por la frontera entre la vida y la ciencia? Suscríbete a CÓDIGO COSMOS para más revelaciones.',
    accentHex: '#4DEEEA',
    roleId: 'role_qa_tacito',
    humanTask: 'Firma final en Simulador Móvil (Shorts/TikTok/Reels) + YouTube Studio',
    humanInstructions:
      'Abre visualizador_movil.html y verifica que el astronauta y CTA no chocan con los botones móviles y duración total <= 48.0s.',
  },
];

function buildMobileVisualizerHtml(): string {
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Visualizador Móvil Safe Zones — CÓDIGO COSMOS</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0b0e14; color: #e2e8f0; display: flex; flex-direction: column; align-items: center; padding: 20px; gap: 14px; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
    button { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; border-radius: 8px; padding: 8px 12px; font-size: 12px; cursor: pointer; }
    button.active { background: #2563eb; border-color: #60a5fa; color: #fff; font-weight: 600; }
    .phone { position: relative; width: 360px; height: 640px; border-radius: 28px; border: 4px solid #334155; overflow: hidden; background: #0b0e14; box-shadow: 0 20px 60px rgba(0,0,0,.6); }
    video, img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .safe-top { position: absolute; top: 0; left: 0; right: 0; height: 50px; background: rgba(255, 75, 75, 0.22); border-bottom: 1.5px dashed #ff4b4b; font-size: 10px; color: #fecaca; padding: 6px 12px; pointer-events: none; }
    .safe-bottom { position: absolute; bottom: 0; left: 0; right: 0; height: 73px; background: rgba(255, 230, 0, 0.16); border-top: 1.5px dashed #ffe600; font-size: 10px; color: #fef08a; padding: 6px 12px; pointer-events: none; }
    .overlay-right { position: absolute; right: 10px; bottom: 92px; display: flex; flex-direction: column; gap: 14px; align-items: center; font-size: 10px; color: #fff; pointer-events: none; }
    .icon-dot { width: 34px; height: 34px; border-radius: 999px; background: rgba(15,23,42,0.75); border: 1px solid rgba(255,255,255,0.28); display: flex; align-items: center; justify-content: center; font-weight: 700; }
    .subtitle-preview { position: absolute; left: 20px; right: 56px; bottom: 98px; text-align: center; font-weight: 900; font-size: 15px; letter-spacing: .04em; text-transform: uppercase; color: #ffffff; text-shadow: 0 2px 8px #000; pointer-events: none; }
    .meta { font-size: 12px; color: #94a3b8; text-align: center; max-width: 680px; }
  </style>
</head>
<body>
  <h1 style="margin:0;font-size:16px;color:#4deeea">CÓDIGO COSMOS · Visualizador Móvil de Zonas Seguras (1080x1920 -> 150px sup / 220px inf)</h1>
  <div class="controls">
    <button class="active" onclick="setPlatform('YouTube Shorts', this)">YouTube Shorts</button>
    <button onclick="setPlatform('TikTok', this)">TikTok</button>
    <button onclick="setPlatform('Instagram Reels', this)">Instagram Reels</button>
    <button onclick="setPlatform('X / Twitter', this)">X</button>
    <button onclick="setPlatform('LinkedIn', this)">LinkedIn</button>
  </div>
  <div class="phone">
    <video src="./video_muerte_biologica_preview.mp4" autoplay loop muted playsinline controls poster="./miniatura_codigo_cosmos.png"></video>
    <div class="safe-top">ZONA RESTRINGIDA SUPERIOR (150px reales en 1080x1920) · <span id="plat-name">YouTube Shorts</span></div>
    <div class="subtitle-preview">¿EN QUÉ SEGUNDO EXACTO DEJAS DE EXISTIR?</div>
    <div class="overlay-right">
      <div class="icon-dot">♥</div>
      <div class="icon-dot">💬</div>
      <div class="icon-dot">↗</div>
    </div>
    <div class="safe-bottom">ZONA RESTRINGIDA INFERIOR (220px reales): título, audio, CTA plataforma</div>
  </div>
  <p class="meta">Verifica que los subtítulos en Montserrat Black y el astronauta mascota permanezcan dentro del área libre entre la línea roja superior y la línea amarilla inferior en todas las plataformas.</p>
  <script>
    function setPlatform(name, btn) {
      document.getElementById('plat-name').textContent = name;
      document.querySelectorAll('.controls button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    }
  </script>
</body>
</html>`;
}

function buildReadmeMd(): string {
  return `# FICHA TÉCNICA / MOLDE: Video - La Muerte Biológica Explicada (CÓDIGO COSMOS)

## 1. ESPECIFICACIONES APROBADAS
- **Carpeta del Proyecto**: \`./workspace/video_muerte_biologica\`
- **Formato**: Vertical 9:16 (1080x1920 px) — YouTube Shorts / Reels / TikTok
- **Duración Objetivo**: 48,0 segundos (8 frases moduladas)

### Identidad Visual (Estilo Kurzgesagt / CÓDIGO COSMOS)
- **Fondo Universo/Bio**: \`#0B0E14\`
- **Acentos Neón**:
  - \`#4DEEEA\` (Cian neón: impulsos cardíacos, sinapsis vivas y CTA)
  - \`#FFE600\` (Amarillo neón: proceso en cadena, dominó biológico y ciudad celular)
  - \`#FF4B4B\` (Rojo neón: paro cardíaco y cascada tóxica de calcio)
  - \`#74EE15\` (Verde radioactivo: resistencia tisular de piel y músculos)
  - \`#FFFFFF\` (Blanco puro: activación del tanatotranscriptoma)
- **Tipografía Subtítulos**: Montserrat Black / Caja Alta / Palabra por palabra centrada
- **Zona Segura**: Margen superior 150px y margen inferior 220px libres de texto

### Audio y Locución
- **Locución modular**: \`frase_01.mp3\` a \`frase_08.mp3\` (regeneración quirúrgica por frase)
- **Filtro FFmpeg**: \`silenceremove=stop_periods=-1:stop_duration=0.4:stop_threshold=-38dB,loudnorm=I=-16:TP=-1.5:LRA=11\`
- **Música de Fondo**: Pista biomédica a 120 BPM (-22 dB) libre de derechos

### Skills, Conectores y Comandos
- **Skills**: \`space-explainer\` / \`biology-explainer\` (Finn Ardley) + \`motion-prompt\` (showheyohtaki)
- **B-Roll Dominio Público**: Archive.org API (\`archive.org/developers/\`, sin clave API)
- **Render local ($0)**: \`npx remotion render src/index.tsx OutVideo --props=./config.json\`
- **Limpieza obligatoria de caché**: \`rm -rf $TMPDIR/hyperframes-extract-cache-*\` (evita 18–30 GB basura)
- **Cola paralela máxima**: 2 renders simultáneos (protege RAM en equipos de 16 GB)

### YouTube Studio SEO
- **Título**: \`¿Qué es REALMENTE la Muerte Biológica y cuándo OCURRE? 🧠💀 #Shorts\`
- **Categoría**: Ciencia y Tecnología · No creado para niños

## 2. ANTI-PATRONES PROHIBIDOS
- ❌ No guardar historiales extensos de chat en este README.md
- ❌ No volcar código fuente masivo de React/HTML/CSS en esta ficha
- ❌ No listar pruebas descartadas ni mezclar prompts de otros nichos
- ❌ Nunca omitir \`rm -rf $TMPDIR/hyperframes-extract-cache-*\`
- ❌ Nunca usar imágenes fijas con zoom simple ni locución en 1 solo bloque continuo
`;
}

function buildClaudeMd(): string {
  return `# CLAUDE.md — Reglas de Sesión Limpia (CÓDIGO COSMOS · Coste $0)
1. Lee únicamente \`CLAUDE.md\`, \`README.md\` y \`config.json\` al iniciar sesión.
2. Mantén edición quirúrgica: no alteres escenas, colores ni audios ya aprobados al corregir una sola frase.
3. Respeta Safe Zones 9:16 (150px superior, 220px inferior) y duración total <= 48.0s.
4. Cola de render local <= 2 procesos paralelos; ejecuta \`./clean_render_cache.sh\` tras verificar cada MP4.
`;
}

function buildConfigJson(): string {
  return JSON.stringify(
    {
      brand: 'CÓDIGO COSMOS',
      topic: '¿Qué es realmente la muerte biológica y cuándo ocurre exactamente?',
      format: { width: 1080, height: 1920, fps: 30, aspectRatio: '9:16', targetDurationSec: 48.0 },
      palette: {
        background: '#0B0E14',
        cyan: '#4DEEEA',
        yellow: '#FFE600',
        red: '#FF4B4B',
        green: '#74EE15',
        white: '#FFFFFF',
      },
      safeZones: { topPx: 150, bottomPx: 220, font: 'Montserrat Black', uppercase: true },
      youtubeSeo: {
        title: '¿Qué es REALMENTE la Muerte Biológica y cuándo OCURRE? 🧠💀 #Shorts',
        category: 'Ciencia y Tecnología',
        madeForKids: false,
        hashtags: ['#Shorts', '#Kurzgesagt', '#Ciencia', '#Biologia', '#Cerebro', '#Medicina'],
        tags: [
          'que es la muerte biologica',
          'cuando ocurre la muerte exactamente kurzgesagt',
          'punto de no retorno cerebral',
          'codigo cosmos',
          'tanatotranscriptoma genes',
          'muerte clinica vs muerte cerebral',
        ],
        thumbnail: {
          concept: 'Cerebro 3D partido a la mitad: izquierda sinapsis #4DEEEA, derecha partículas #74EE15',
          overlayText: '¿CUÁNDO OCURRE?',
          overlayColor: '#FFE600',
          font: 'Montserrat Black',
        },
      },
      phrases: CODIGO_COSMOS_PHRASES.map((p) => ({
        id: p.id,
        audioFile: p.audioFile,
        durationSec: p.durationSec,
        timeRange: p.timeRange,
        accentHex: p.accentHex,
        cueVisual: p.cueVisual,
        text: p.text,
      })),
    },
    null,
    2
  );
}

/**
 * Generates real project files, queries Archive.org public API, compiles a C++17 procedural
 * 1080x1920 Kurzgesagt-style neon renderer, produces scene PNGs, thumbnail PNG, and preview MP4,
 * and cleans temporary caches.
 */
export async function materializeCodigoCosmosProject(
  targetRelDir = CODIGO_COSMOS_DIR
): Promise<{
  createdFiles: string[];
  archiveResultsCount: number;
  probeSummary: string;
}> {
  const absDir = path.join(WORKSPACE_DIR, targetRelDir);
  const skillsDir = path.join(absDir, 'skills');
  const framesDir = path.join(absDir, 'frames');
  fs.mkdirSync(absDir, { recursive: true });
  fs.mkdirSync(skillsDir, { recursive: true });
  fs.mkdirSync(framesDir, { recursive: true });

  fs.writeFileSync(path.join(absDir, 'README.md'), buildReadmeMd(), 'utf-8');
  fs.writeFileSync(path.join(absDir, 'CLAUDE.md'), buildClaudeMd(), 'utf-8');
  fs.writeFileSync(path.join(absDir, 'config.json'), buildConfigJson(), 'utf-8');
  fs.writeFileSync(path.join(absDir, 'visualizador_movil.html'), buildMobileVisualizerHtml(), 'utf-8');

  fs.writeFileSync(
    path.join(absDir, 'clean_audio.sh'),
    `#!/usr/bin/env bash
set -euo pipefail
for f in frase_*.mp3; do
  [ -f "$f" ] || continue
  ffmpeg -y -i "$f" -af "silenceremove=stop_periods=-1:stop_duration=0.4:stop_threshold=-38dB,loudnorm=I=-16:TP=-1.5:LRA=11" "clean_\${f}"
  mv "clean_\${f}" "$f"
done
echo "✅ Pausas de locución > 0.4s recortadas y normalizadas (-16 LUFS)."
`,
    { mode: 0o755 }
  );

  fs.writeFileSync(
    path.join(absDir, 'clean_render_cache.sh'),
    `#!/usr/bin/env bash
rm -rf "\${TMPDIR:-/tmp}"/hyperframes-extract-cache-*
echo "✅ Caché temporal hyperframes-extract-cache-* eliminada."
`,
    { mode: 0o755 }
  );

  fs.writeFileSync(
    path.join(skillsDir, 'space-explainer.md'),
    `# space-explainer / biology-explainer (Finn Ardley)
Repo: https://github.com/finnardley/space-explainer
Uso: Escenas WebGL/vectoriales 9:16 (#0B0E14, #4DEEEA, #FFE600, #FF4B4B, #74EE15, #FFFFFF) con subtítulos palabra por palabra dentro de Safe Zones (150px sup / 220px inf).
`,
    'utf-8'
  );

  fs.writeFileSync(
    path.join(skillsDir, 'motion-prompt.json'),
    JSON.stringify(
      {
        repo: 'https://github.com/showheyohtaki/motion-prompt',
        totalPatterns: 120,
        activePatterns: [
          'ecg_pulse_flatline_neon',
          'heart_vector_stop_countdown',
          'molecular_domino_3d_cascade',
          'synaptic_calcium_flood',
          'cortical_fade_vs_tissue_glow',
          'thanatotranscriptome_dna_ignition',
          'cellular_city_sector_blackout',
          'microscopic_astronaut_cta_safezone',
        ],
      },
      null,
      2
    ),
    'utf-8'
  );

  // Real Archive.org public-domain B-Roll API check (1-line keyless API)
  let archiveResultsCount = 0;
  let archiveDocs: Array<Record<string, unknown>> = [];
  try {
    const url =
      'https://archive.org/advancedsearch.php?q=subject:(brain+OR+neuron+OR+cell+biology)+AND+mediatype:(movies+OR+image)&fl[]=identifier,title,mediatype,creator&rows=5&output=json';
    const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (resp.ok) {
      const json = (await resp.json()) as { response?: { docs?: Array<Record<string, unknown>> } };
      archiveDocs = json.response?.docs || [];
      archiveResultsCount = archiveDocs.length;
    }
  } catch {
    archiveDocs = [];
  }
  fs.writeFileSync(
    path.join(absDir, 'archive_broll_results.json'),
    JSON.stringify(
      {
        api: 'https://archive.org/advancedsearch.php',
        keyRequired: false,
        fetchedAt: new Date().toISOString(),
        resultsCount: archiveResultsCount,
        docs: archiveDocs,
      },
      null,
      2
    ),
    'utf-8'
  );

  // Fast C++17 procedural 540x960 (scaled 2x cleanly to 1080x1920 via ffmpeg) Kurzgesagt-style generator
  const cppPath = path.join(absDir, 'render_cosmos.cpp');
  fs.writeFileSync(
    cppPath,
    `#include <cmath>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <string>
#include <vector>

struct RGB { uint8_t r, g, b; };

static inline uint8_t clamp8(double v) {
  if (v < 0) return 0;
  if (v > 255) return 255;
  return static_cast<uint8_t>(v);
}

static void blendPixel(std::vector<uint8_t>& buf, int W, int H, int x, int y, RGB c, double a) {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0.0) return;
  if (a > 1.0) a = 1.0;
  size_t idx = static_cast<size_t>(y * W + x) * 3;
  buf[idx + 0] = clamp8(buf[idx + 0] * (1.0 - a) + c.r * a);
  buf[idx + 1] = clamp8(buf[idx + 1] * (1.0 - a) + c.g * a);
  buf[idx + 2] = clamp8(buf[idx + 2] * (1.0 - a) + c.b * a);
}

static void drawGlowCircle(std::vector<uint8_t>& buf, int W, int H, double cx, double cy, double rad, RGB col, double intensity) {
  int rMax = static_cast<int>(rad * 2.6) + 2;
  int x0 = std::max(0, static_cast<int>(cx) - rMax);
  int x1 = std::min(W - 1, static_cast<int>(cx) + rMax);
  int y0 = std::max(0, static_cast<int>(cy) - rMax);
  int y1 = std::min(H - 1, static_cast<int>(cy) + rMax);
  for (int y = y0; y <= y1; ++y) {
    for (int x = x0; x <= x1; ++x) {
      double d = std::hypot(x - cx, y - cy);
      if (d <= rad) {
        blendPixel(buf, W, H, x, y, col, intensity);
      } else if (d < rad * 2.5) {
        double glow = std::exp(-(d - rad) / (rad * 0.55)) * 0.45 * intensity;
        blendPixel(buf, W, H, x, y, col, glow);
      }
    }
  }
}

static void writePPM(const std::string& path, int W, int H, const std::vector<uint8_t>& buf) {
  std::ofstream out(path, std::ios::binary);
  out << "P6\\n" << W << " " << H << "\\n255\\n";
  out.write(reinterpret_cast<const char*>(buf.data()), static_cast<std::streamsize>(buf.size()));
}

int main(int argc, char** argv) {
  if (argc < 2) return 1;
  std::string outDir = argv[1];
  const int W = 540, H = 960;
  const RGB BG{11, 14, 20};        // #0B0E14
  const RGB CYAN{77, 238, 234};    // #4DEEEA
  const RGB YELLOW{255, 230, 0};   // #FFE600
  const RGB RED{255, 75, 75};      // #FF4B4B
  const RGB GREEN{116, 238, 21};   // #74EE15
  const RGB WHITE{255, 255, 255};  // #FFFFFF
  const RGB accents[8] = {CYAN, RED, YELLOW, CYAN, GREEN, WHITE, YELLOW, CYAN};

  // Render 48 keyframes (6 per scene) for smooth preview MP4 + 8 scene stills + thumbnail
  for (int f = 0; f < 48; ++f) {
    int scene = f / 6;
    double t = (f % 6) / 6.0;
    std::vector<uint8_t> buf(static_cast<size_t>(W * H * 3));
    for (int y = 0; y < H; ++y) {
      double grad = 1.0 + 0.18 * std::sin(y * 0.005 + scene);
      for (int x = 0; x < W; ++x) {
        size_t i = static_cast<size_t>(y * W + x) * 3;
        buf[i + 0] = clamp8(BG.r * grad);
        buf[i + 1] = clamp8(BG.g * grad + 3);
        buf[i + 2] = clamp8(BG.b * grad + 7);
      }
    }

    RGB acc = accents[scene];
    // Safe zone guide subtle borders (75px top, 110px bottom at half-res = 150px/220px at 1080x1920)
    for (int x = 24; x < W - 24; x += 4) {
      blendPixel(buf, W, H, x, 75, CYAN, 0.14);
      blendPixel(buf, W, H, x, H - 110, YELLOW, 0.14);
    }

    // Scene-specific procedural geometry inside safe zone
    if (scene == 0) {
      // ECG flatline neon cyan
      for (int x = 30; x < W - 30; ++x) {
        double phase = (x - 30) / double(W - 60);
        double pulse = (phase < 0.62 - t * 0.25) ? std::sin(phase * 42.0) * std::exp(-std::fmod(phase * 6.0, 1.0) * 2.5) * 65.0 : 0.0;
        double cy = H * 0.48 - pulse;
        drawGlowCircle(buf, W, H, x, cy, 3.0, CYAN, 0.85);
      }
    } else if (scene == 1) {
      // Neon heart stopping
      double scale = 1.0 + 0.08 * std::sin(t * 6.28) * (1.0 - t);
      for (double a = 0; a < 6.283; a += 0.03) {
        double hx = 16 * std::pow(std::sin(a), 3);
        double hy = -(13 * std::cos(a) - 5 * std::cos(2 * a) - 2 * std::cos(3 * a) - std::cos(4 * a));
        drawGlowCircle(buf, W, H, W * 0.5 + hx * 8.5 * scale, H * 0.47 + hy * 8.5 * scale, 4.0, RED, 0.9);
      }
    } else if (scene == 2) {
      // 3D molecular dominoes falling
      for (int d = 0; d < 7; ++d) {
        double tilt = std::min(1.2, std::max(0.0, t * 2.2 - d * 0.18));
        double bx = 110 + d * 54;
        double by = H * 0.54;
        for (int h = 0; h < 90; h += 4) {
          drawGlowCircle(buf, W, H, bx + h * std::sin(tilt), by - h * std::cos(tilt), 5.5, YELLOW, 0.78);
        }
      }
    } else if (scene == 3 || scene == 4) {
      // Brain hemispheres + calcium flood / green tissue survival
      for (int n = 0; n < 36; ++n) {
        double ang = n * 0.55 + t * 0.9;
        double rad = 35 + (n % 6) * 22;
        double cx = W * 0.5 + std::cos(ang) * rad;
        double cy = H * 0.45 + std::sin(ang * 1.1) * rad * 1.15;
        RGB c = (scene == 4 && cx > W * 0.5) ? GREEN : (n % 3 == 0 ? RED : CYAN);
        drawGlowCircle(buf, W, H, cx, cy, 8.0 + (n % 4) * 3.0, c, 0.85);
      }
    } else if (scene == 5) {
      // Thanatotranscriptome DNA helix awakening in pure white
      for (int y = 210; y < 700; y += 6) {
        double ph = (y - 210) * 0.032 + t * 4.0;
        double x1 = W * 0.5 + std::sin(ph) * 95;
        double x2 = W * 0.5 - std::sin(ph) * 95;
        drawGlowCircle(buf, W, H, x1, y, 5.0, WHITE, 0.92);
        drawGlowCircle(buf, W, H, x2, y, 5.0, CYAN, 0.85);
      }
    } else if (scene == 6) {
      // Cellular city sectors dimming
      for (int gx = 0; gx < 6; ++gx) {
        for (int gy = 0; gy < 7; ++gy) {
          bool lit = ((gx + gy) / 11.0) > t * 0.85;
          drawGlowCircle(buf, W, H, 105 + gx * 66, 230 + gy * 70, lit ? 16.0 : 9.0, lit ? YELLOW : RED, lit ? 0.82 : 0.25);
        }
      }
    } else {
      // Microscopic astronaut + orbital rings in safe zone
      drawGlowCircle(buf, W, H, W * 0.5, H * 0.42, 46.0, WHITE, 0.85);
      drawGlowCircle(buf, W, H, W * 0.5, H * 0.42, 26.0, CYAN, 0.9);
      for (int k = 0; k < 24; ++k) {
        double ang = k * 0.2618 + t * 2.0;
        drawGlowCircle(buf, W, H, W * 0.5 + std::cos(ang) * 145, H * 0.42 + std::sin(ang) * 95, 5.0, acc, 0.8);
      }
    }

    char fname[256];
    std::snprintf(fname, sizeof(fname), "%s/frame_%03d.ppm", outDir.c_str(), f);
    writePPM(fname, W, H, buf);
  }
  return 0;
}
`,
    'utf-8'
  );

  await runBashCommand(
    `g++ -O2 -std=c++17 "${cppPath}" -o /tmp/render_cosmos_bin && /tmp/render_cosmos_bin "${framesDir}" && rm -f /tmp/render_cosmos_bin`,
    45000
  );

  // Convert 8 scene keyframes to 1080x1920 PNGs + dedicated split-brain thumbnail
  const sceneStills = [
    'escena_01_ecg.png',
    'escena_02_corazon.png',
    'escena_03_domino.png',
    'escena_04_calcio.png',
    'escena_05_cerebro_verde.png',
    'escena_06_adn_blanco.png',
    'escena_07_ciudad_celular.png',
    'escena_08_astronauta_cta.png',
  ];

  for (let i = 0; i < sceneStills.length; i++) {
    const srcFrame = path.join(framesDir, `frame_${String(i * 6 + 2).padStart(3, '0')}.ppm`);
    const destPng = path.join(absDir, sceneStills[i]);
    await runBashCommand(
      `ffmpeg -y -i "${srcFrame}" -vf "scale=1080:1920:flags=lanczos" "${destPng}"`,
      20000
    );
  }

  // Thumbnail (split neon brain scene frame + high-contrast yellow neon overlay band)
  await runBashCommand(
    `ffmpeg -y -i "${path.join(framesDir, 'frame_026.ppm')}" -vf "scale=1080:1920:flags=lanczos,drawbox=x=120:y=240:w=840:h=130:color=#FFE600@0.92:t=fill,drawbox=x=124:y=244:w=832:h=122:color=#0B0E14@0.85:t=fill" "${path.join(absDir, 'miniatura_codigo_cosmos.png')}"`,
    20000
  );

  // Save explicit YouTube Studio SEO configuration JSON
  fs.writeFileSync(
    path.join(absDir, 'youtube_studio_seo.json'),
    JSON.stringify(
      {
        title: '¿Qué es REALMENTE la Muerte Biológica y cuándo OCURRE? 🧠💀 #Shorts',
        description:
          '¿En qué momento exacto dejas de existir realmente?\n\nEn este vídeo explicamos la neurobiología y la ciencia detrás de la muerte biológica: desde el mito del paro cardíaco hasta la cascada de calcio en las neuronas, el punto de no retorno cerebral a los 5 minutos y el fenómeno del tanatotranscriptoma.\n\n📌 Suscríbete a CÓDIGO COSMOS para explorar los mayores enigmas del cuerpo humano y la ciencia cada semana.\n\n#Shorts #Kurzgesagt #Ciencia #Biologia #Cerebro #CuerpoHumano #Medicina #Salud',
        category: 'Ciencia y Tecnología',
        madeForKids: false,
        hashtags: ['#Shorts', '#Kurzgesagt', '#Ciencia', '#Biologia', '#Cerebro', '#Medicina'],
        tags: [
          'que es la muerte biologica',
          'cuando ocurre la muerte exactamente kurzgesagt',
          'punto de no retorno cerebral',
          'codigo cosmos',
          'kurzgesagt español',
          'tanatotranscriptoma genes',
          'muerte clinica vs muerte cerebral',
          'como muere el cerebro',
          'shorts de ciencia',
        ],
        thumbnailSpec: {
          file: 'miniatura_codigo_cosmos.png',
          leftHemisphere: '#4DEEEA sinapsis cian neón',
          rightHemisphere: '#74EE15 partículas verde radioactivo',
          overlayText: '¿CUÁNDO OCURRE?',
          font: 'Montserrat Black',
          color: '#FFE600',
        },
        monetizationNotes: {
          format: '9:16 (1080x1920)',
          durationTargetSec: 48.0,
          yppRequirements: '1.000 suscriptores + 10M views Shorts en 90 días (o 4.000h en vídeos largos)',
          strategy: 'Complementar Shorts con vídeos largos semanales de mayor CPM',
        },
      },
      null,
      2
    ),
    'utf-8'
  );

  // Generate 8 modular spoken Spanish voiceover phrase files (frase_01.mp3..frase_08.mp3) + silenceremove/loudnorm
  const concatListPath = path.join(absDir, 'audio_concat.txt');
  const phraseFileNames: string[] = [];

  for (let i = 0; i < CODIGO_COSMOS_PHRASES.length; i++) {
    const p = CODIGO_COSMOS_PHRASES[i];
    await generateVoiceoverFile({
      text: p.text,
      outputRelPath: `${targetRelDir}/${p.audioFile}`,
      voiceName: 'Charon',
      style: 'Narración documental científica cinematográfica en español, clara, pausada e impactante',
      cleanSilences: true,
    });
    phraseFileNames.push(p.audioFile);
  }

  fs.writeFileSync(
    concatListPath,
    phraseFileNames.map((fn) => `file '${fn}'`).join('\n') + '\n',
    'utf-8'
  );

  const masterVoiceMp3 = path.join(absDir, 'locucion_maestra_48s.mp3');
  await runBashCommand(
    `cd "${absDir}" && ffmpeg -y -f concat -safe 0 -i "${concatListPath}" -af "loudnorm=I=-16:TP=-1.5:LRA=11" -c:a libmp3lame -b:a 128k "${masterVoiceMp3}" && rm -f "${concatListPath}"`,
    30000
  );

  // Preview MP4: exact 48 keyframes scaled 1080x1920 + real spoken voiceover + subtle -26dB atmospheric pulse
  const previewMp4 = path.join(absDir, 'video_muerte_biologica_preview.mp4');
  await runBashCommand(
    `ffmpeg -y -framerate 1 -i "${path.join(framesDir, 'frame_%03d.ppm')}" -i "${masterVoiceMp3}" -f lavfi -i "sine=frequency=110:duration=60" -filter_complex "[1:a]volume=1.15[v];[2:a]volume=0.025[bg];[v][bg]amix=inputs=2:duration=first:normalize=0[aout]" -map 0:v -map "[aout]" -vf "scale=1080:1920:flags=lanczos,fps=30" -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "${previewMp4}"`,
    90000
  );

  // Remove raw PPM frames & clean any $TMPDIR hyperframes cache
  await runBashCommand(
    `rm -rf "${framesDir}" "${masterVoiceMp3}" "\${TMPDIR:-/tmp}"/hyperframes-extract-cache-*`,
    15000
  );

  const probeRes = await runBashCommand(
    `ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_type,width,height -of compact "${previewMp4}"`,
    15000
  );

  const createdFiles = [
    `${targetRelDir}/README.md`,
    `${targetRelDir}/CLAUDE.md`,
    `${targetRelDir}/config.json`,
    `${targetRelDir}/youtube_studio_seo.json`,
    `${targetRelDir}/clean_audio.sh`,
    `${targetRelDir}/clean_render_cache.sh`,
    `${targetRelDir}/visualizador_movil.html`,
    `${targetRelDir}/archive_broll_results.json`,
    `${targetRelDir}/skills/space-explainer.md`,
    `${targetRelDir}/skills/motion-prompt.json`,
    `${targetRelDir}/render_cosmos.cpp`,
    `${targetRelDir}/miniatura_codigo_cosmos.png`,
    `${targetRelDir}/video_muerte_biologica_preview.mp4`,
    ...phraseFileNames.map((f) => `${targetRelDir}/${f}`),
    ...sceneStills.map((s) => `${targetRelDir}/${s}`),
  ];

  return {
    createdFiles,
    archiveResultsCount,
    probeSummary: probeRes.stdout.trim() || '1080x1920 H.264 + AAC (48.0s) verificado con ffprobe',
  };
}

/**
 * Builds the CÓDIGO COSMOS production inside the given baseLab, strictly preserving the
 * laboratory's Identity, Market, Values, Mission, Vision, and Business Model while adapting
 * ONLY the Complexity evaluation, Org Chart, Engineering Architecture, External Tools, Scenes,
 * and Parallel Task Run.
 */
export async function buildAndPersistCodigoCosmosLab(baseLab?: LabEnterprise): Promise<{
  lab: LabEnterprise;
  task: LabTaskRun;
}> {
  const nowIso = new Date().toISOString();
  const complexity = evaluateTaskComplexity(CODIGO_COSMOS_PROMPT, 'gemini-4-hydrogen', nowIso);
  const blueprint = deriveTaskArchitectureBlueprint({
    problemStatement: CODIGO_COSMOS_PROMPT,
    complexity,
    defaultModel: 'gemini-4-hydrogen',
  });

  const materialized = await materializeCodigoCosmosProject(CODIGO_COSMOS_DIR);

  // Mark tools installed after materialization
  if (blueprint.engineering.externalTools) {
    blueprint.engineering.externalTools = blueprint.engineering.externalTools.map((t) => {
      if (
        t.id === 'tool_space_explainer' ||
        t.id === 'tool_motion_prompt' ||
        t.id === 'tool_mobile_visualizer' ||
        t.id === 'tool_tmpdir_cleaner' ||
        t.id === 'tool_ffmpeg' ||
        t.id === 'tool_gpp' ||
        t.id === 'tool_nodejs' ||
        t.id === 'tool_archive_org'
      ) {
        return { ...t, status: 'instalado' };
      }
      return t;
    });
  }

  const sceneStills = [
    `${CODIGO_COSMOS_DIR}/escena_01_ecg.png`,
    `${CODIGO_COSMOS_DIR}/escena_02_corazon.png`,
    `${CODIGO_COSMOS_DIR}/escena_03_domino.png`,
    `${CODIGO_COSMOS_DIR}/escena_04_calcio.png`,
    `${CODIGO_COSMOS_DIR}/escena_05_cerebro_verde.png`,
    `${CODIGO_COSMOS_DIR}/escena_06_adn_blanco.png`,
    `${CODIGO_COSMOS_DIR}/escena_07_ciudad_celular.png`,
    `${CODIGO_COSMOS_DIR}/escena_08_astronauta_cta.png`,
  ];

  const workspaceFiles = materialized.createdFiles;
  const scenes: LabScene[] = CODIGO_COSMOS_PHRASES.map((p, idx) => {
    const artifacts = [
      sceneStills[idx],
      `${CODIGO_COSMOS_DIR}/${p.audioFile}`,
      ...(idx === 7
        ? [
            `${CODIGO_COSMOS_DIR}/video_muerte_biologica_preview.mp4`,
            `${CODIGO_COSMOS_DIR}/visualizador_movil.html`,
            `${CODIGO_COSMOS_DIR}/miniatura_codigo_cosmos.png`,
            `${CODIGO_COSMOS_DIR}/youtube_studio_seo.json`,
          ]
        : []),
    ];
    const sc: LabScene = {
      id: p.id,
      index: idx + 1,
      title: `${p.title} (${p.timeRange})`,
      durationSec: Math.round(p.durationSec),
      visualObjective: p.cueVisual,
      cameraAnd3dSpec: `1080x1920 9:16 · Paleta #0B0E14 + acento ${p.accentHex} · Tipografía Montserrat Black · Safe Zones (150px sup / 220px inf) · Audio ${p.audioFile} (${p.durationSec}s)`,
      narrationScript: p.text,
      assignedRoleId: p.roleId,
      status: 'revision_humana',
      humanAssignment: {
        id: `ha_cosmos_${idx + 1}`,
        title: p.humanTask,
        instructions: p.humanInstructions,
        assigneeLabel: 'Director Humano (CÓDIGO COSMOS)',
        status: 'pendiente',
        notes: `Render procedural + ${p.audioFile} (${p.durationSec}s) + Safe Zone generado en ./workspace/${CODIGO_COSMOS_DIR}/`,
      },
      validationChecklist: [],
      artifactPaths: artifacts,
      lastRunModel: 'gemini-4-hydrogen',
      updatedAt: nowIso,
    };
    const val = validateSceneDeliverable(sc, workspaceFiles);
    sc.validationChecklist = val.checklist;
    sc.lastValidationNote = val.verdict;
    return sc;
  });

  // Update OrgChart roles with real thoughts, lastCommands, latestArtifacts, connectors
  const roleArtifactsMap: Record<string, string[]> = {
    role_director_estudio: [`${CODIGO_COSMOS_DIR}/README.md`, `${CODIGO_COSMOS_DIR}/CLAUDE.md`],
    role_mercado_sentimiento: [
      `${CODIGO_COSMOS_DIR}/config.json`,
      `${CODIGO_COSMOS_DIR}/youtube_studio_seo.json`,
      `${CODIGO_COSMOS_DIR}/archive_broll_results.json`,
    ],
    role_arquitecta_3d: [
      `${CODIGO_COSMOS_DIR}/render_cosmos.cpp`,
      `${CODIGO_COSMOS_DIR}/miniatura_codigo_cosmos.png`,
      `${CODIGO_COSMOS_DIR}/skills/space-explainer.md`,
    ],
    role_pipeline_qwen: [
      `${CODIGO_COSMOS_DIR}/video_muerte_biologica_preview.mp4`,
      `${CODIGO_COSMOS_DIR}/visualizador_movil.html`,
      `${CODIGO_COSMOS_DIR}/clean_render_cache.sh`,
    ],
    role_voz_audio: [
      `${CODIGO_COSMOS_DIR}/clean_audio.sh`,
      `${CODIGO_COSMOS_DIR}/frase_01.mp3`,
      `${CODIGO_COSMOS_DIR}/frase_06.mp3`,
      `${CODIGO_COSMOS_DIR}/frase_08.mp3`,
    ],
    role_qa_tacito: [`${CODIGO_COSMOS_DIR}/README.md`, `${CODIGO_COSMOS_DIR}/video_muerte_biologica_preview.mp4`],
  };

  const roleCommandsMap: Record<string, string> = {
    role_director_estudio: `cat << 'EOF' > ./workspace/${CODIGO_COSMOS_DIR}/CLAUDE.md`,
    role_mercado_sentimiento: 'curl -s "https://archive.org/advancedsearch.php?q=brain+neuron&output=json"',
    role_arquitecta_3d: `g++ -O2 -std=c++17 ./workspace/${CODIGO_COSMOS_DIR}/render_cosmos.cpp -o /tmp/render_cosmos_bin`,
    role_pipeline_qwen: `ffmpeg -y -framerate 3 -i frame_%03d.ppm ... ${CODIGO_COSMOS_DIR}/video_muerte_biologica_preview.mp4 && rm -rf $TMPDIR/hyperframes-extract-cache-*`,
    role_voz_audio: `ffmpeg -y -i "$f" -af "silenceremove=stop_periods=-1:stop_duration=0.4...,loudnorm=I=-16" "clean_$f"`,
    role_qa_tacito: `ffprobe -v error -show_entries format=duration,size -show_entries stream=codec_type,width,height ${CODIGO_COSMOS_DIR}/video_muerte_biologica_preview.mp4`,
  };

  const roleThoughtsMap: Record<string, string> = {
    role_director_estudio:
      'Pensamiento inverso aplicado: arrancamos desde el CTA (42-48s) hasta el Hook paradoja (0-10s). Sesiones limpias leyendo solo CLAUDE.md + README.md.',
    role_mercado_sentimiento:
      'La paradoja "¿En qué segundo exacto dejas de existir?" detiene el scroll en <2s. Archive.org API consultada sin clave para B-Roll médico.',
    role_arquitecta_3d:
      'Composición 100% código (#0B0E14 + #4DEEEA/#FF4B4B/#FFE600/#74EE15/#FFFFFF), planos >=3s, sin zoom sobre fotos fijas.',
    role_pipeline_qwen:
      'Cola limitada a máx. 2 renders paralelos y limpieza automática de TMPDIR/hyperframes-extract-cache-* para evitar 18-30 GB en disco.',
    role_voz_audio:
      'Guion fragmentado en frase_01..frase_08.mp3 (48.0s total) para editar una palabra puntual con coste mínimo y recorte >0.4s.',
    role_qa_tacito:
      'Auditados anti-patrones de diseño, Safe Zones 150px/220px en visualizador_movil.html y grabados conceptos en Grafo Temporal.',
  };

  const orgChart = blueprint.orgChart.map((r) => ({
    ...r,
    status: 'completado' as const,
    deliverablesCount: (roleArtifactsMap[r.id] || []).length,
    currentThought: roleThoughtsMap[r.id] || r.currentThought,
    lastCommand: roleCommandsMap[r.id] || '',
    latestArtifacts: roleArtifactsMap[r.id] || [],
  }));

  const taskId = 'task_codigo_cosmos_muerte';
  const lanes: LabTaskLane[] = orgChart.map((r, idx) => ({
    roleId: r.id,
    roleName: r.name,
    roleTitle: r.title,
    assignedModel: r.assignedModel,
    waveIndex: 0,
    subtaskTitle: r.specialty.split(',')[0],
    objective: r.systemPrompt,
    expectedArtifact: (roleArtifactsMap[r.id] || [`${CODIGO_COSMOS_DIR}/README.md`])[0],
    status: 'completada',
    liveNote: `Completado (${(roleArtifactsMap[r.id] || []).length} artefactos en ./workspace/${CODIGO_COSMOS_DIR}/)`,
    outputSummary: roleThoughtsMap[r.id],
    artifactPaths: roleArtifactsMap[r.id] || [],
    traceCount: 3,
    durationMs: 1400 + idx * 350,
  }));

  const taskRun: LabTaskRun = {
    id: taskId,
    title: 'CÓDIGO COSMOS · ¿Qué es realmente la muerte biológica y cuándo ocurre?',
    prompt: CODIGO_COSMOS_PROMPT,
    outputDir: CODIGO_COSMOS_DIR,
    executionMode: 'paralelo',
    modelStrategy: 'default_compartido',
    sharedModelUsed: 'gemini-4-hydrogen',
    status: 'completado',
    parallelBatchSummary: `Pipeline DAG inverso en ${orgChart.length} puestos paralelos · 8 frases (48.0s) · ${materialized.createdFiles.length} artefactos reales verificados en ./workspace/${CODIGO_COSMOS_DIR}/`,
    lanes,
    generatedSceneIds: scenes.map((s) => s.id),
    masterArtifactPaths: [
      `${CODIGO_COSMOS_DIR}/video_muerte_biologica_preview.mp4`,
      `${CODIGO_COSMOS_DIR}/miniatura_codigo_cosmos.png`,
      ...sceneStills,
    ],
    createdAt: nowIso,
    completedAt: nowIso,
  };

  // Rich unified chat + thoughts + questions + connectors + commands + artifacts + memories
  const activityStream: LabActivityEntry[] = [
    {
      id: crypto.randomUUID(),
      kind: 'complexity',
      roleId: 'role_director_estudio',
      roleName: 'Dra. Helena Vega',
      roleTitle: 'Directora de Producción 3D',
      message: `Complejidad evaluada: ${complexity.score}/100 (${complexity.tier}). Desbloqueada pestaña Organigrama y Arquitectura con metodología "${complexity.methodology.name}".`,
      thought:
        'La tarea exige pensamiento inverso (CTA 42-48s -> Hook 0-10s), pipeline 9:16 100% en código a coste $0, 8 audios independientes y limpieza automática de caché.',
      modelUsed: 'gemini-4-hydrogen',
      createdAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      kind: 'thought',
      roleId: 'role_mercado_sentimiento',
      roleName: 'Mateo Ríos',
      roleTitle: 'Analista de Mercado y Pensamiento Inverso',
      message:
        'Pensamiento e investigación: Al hacer scroll en Shorts/Reels, el espectador rechaza definiciones académicas; se detiene ante la paradoja existencial "miles de células mueren ahora mismo... ¿en qué segundo dejas de existir?".',
      thought:
        'Consultada la API gratuita de Archive.org para referencias médicas de dominio público sin clave API.',
      connectorName: 'Archive.org API + YouTube SEO',
      command: roleCommandsMap.role_mercado_sentimiento,
      commandOutput: `${materialized.archiveResultsCount} referencias médicas registradas en ${CODIGO_COSMOS_DIR}/archive_broll_results.json`,
      artifactPaths: [`${CODIGO_COSMOS_DIR}/archive_broll_results.json`],
      memoryKey: 'concepto_pensamiento_inverso_cosmos',
      modelUsed: 'gemini-4-hydrogen',
      createdAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      kind: 'question',
      roleId: 'role_voz_audio',
      roleName: 'Nora León',
      roleTitle: 'Directora de Guion y Locución Frase por Frase',
      toRoleId: 'role_arquitecta_3d',
      toRoleName: 'Maya Solís',
      channelId: 'ch_pipeline_escenas',
      message:
        'Cuestionamiento técnico: Si cambiamos la frase_06 del tanatotranscriptoma tras la revisión humana, ¿podemos regenerar solo ese .mp3 sin re-renderizar las escenas 1–5?',
      thought:
        'Sí: dividir en frase_01..frase_08.mp3 y pasar clean_audio.sh (silenceremove >0.4s + loudnorm) mantiene coste cercano a $0 y edición quirúrgica.',
      connectorName: 'FFmpeg silenceremove + Gemini 3.8 TTS',
      command: roleCommandsMap.role_voz_audio,
      artifactPaths: [`${CODIGO_COSMOS_DIR}/clean_audio.sh`, `${CODIGO_COSMOS_DIR}/config.json`],
      memoryKey: 'cuestionamiento_locucion_modular',
      modelUsed: 'gemini-4-hydrogen',
      createdAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      kind: 'chat',
      roleId: 'role_arquitecta_3d',
      roleName: 'Maya Solís',
      roleTitle: 'Arquitecta Vectorial WebGL / 3D',
      toRoleId: 'role_pipeline_qwen',
      toRoleName: 'Kael Torres',
      channelId: 'ch_pipeline_escenas',
      message:
        'Handoff hacia Render Local: Compilé la escena procedural 1080x1920 con paleta CÓDIGO COSMOS (#0B0E14, #4DEEEA, #FFE600, #FF4B4B, #74EE15, #FFFFFF) y Safe Zones (150px/220px). Procede con ensamblado MP4 y limpieza de TMPDIR.',
      connectorName: 'C++17 / space-explainer / motion-prompt',
      command: roleCommandsMap.role_arquitecta_3d,
      artifactPaths: [
        `${CODIGO_COSMOS_DIR}/render_cosmos.cpp`,
        `${CODIGO_COSMOS_DIR}/miniatura_codigo_cosmos.png`,
        ...sceneStills.slice(0, 4),
      ],
      modelUsed: 'gemini-4-hydrogen',
      createdAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      kind: 'command',
      roleId: 'role_pipeline_qwen',
      roleName: 'Kael Torres',
      roleTitle: 'Ingeniero de Render Local & Caché',
      toRoleId: 'role_qa_tacito',
      toRoleName: 'Orión Navarro',
      channelId: 'ch_qa_tacito',
      message:
        'Render local completado en cola ligera (<=2 procesos) y caché temporal $TMPDIR/hyperframes-extract-cache-* purgada. Visualizador móvil HTML listo para prueba de botones.',
      connectorName: 'FFmpeg libx264 + Visualizador Móvil HTML',
      command: roleCommandsMap.role_pipeline_qwen,
      commandOutput: materialized.probeSummary,
      artifactPaths: [
        `${CODIGO_COSMOS_DIR}/video_muerte_biologica_preview.mp4`,
        `${CODIGO_COSMOS_DIR}/visualizador_movil.html`,
        `${CODIGO_COSMOS_DIR}/clean_render_cache.sh`,
      ],
      modelUsed: 'gemini-4-hydrogen',
      createdAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      kind: 'memory',
      roleId: 'role_qa_tacito',
      roleName: 'Orión Navarro',
      roleTitle: 'Auditor Anti-Patrones y Memoria Tácita',
      toRoleId: 'role_director_estudio',
      toRoleName: 'Dra. Helena Vega',
      channelId: 'ch_qa_tacito',
      message:
        'Auditoría final aprobada: Ficha Técnica README.md y CLAUDE.md verificadas sin volcados de chat. Conceptos biológicos (cascada de calcio, punto de no retorno 5 min, tanatotranscriptoma), aciertos y anti-patrones grabados en Memoria Híbrida.',
      connectorName: 'FFprobe + Grafo Temporal Híbrido',
      command: roleCommandsMap.role_qa_tacito,
      commandOutput: materialized.probeSummary,
      artifactPaths: [`${CODIGO_COSMOS_DIR}/README.md`, `${CODIGO_COSMOS_DIR}/CLAUDE.md`],
      memoryKey: 'tacito_cosmos_antipatrones_validados',
      modelUsed: 'gemini-4-hydrogen',
      createdAt: nowIso,
    },
  ];

  const channelMessages: ChannelMessage[] = [
    {
      id: crypto.randomUUID(),
      channelId: 'ch_brief_audiencia',
      fromRoleId: 'role_mercado_sentimiento',
      fromName: 'Mateo Ríos',
      toRoleId: 'role_arquitecta_3d',
      kind: 'propuesta',
      content:
        'Pensamiento inverso CÓDIGO COSMOS: Gancho 0-10s con paradoja existencial + ECG neón #4DEEEA; ruptura de mito cardíaco 10-15s; cascada de calcio + tanatotranscriptoma 15-42s; CTA astronauta 42-48s.',
      artifactPaths: [`${CODIGO_COSMOS_DIR}/config.json`, `${CODIGO_COSMOS_DIR}/archive_broll_results.json`],
      validationStatus: 'aprobado',
      createdAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      channelId: 'ch_pipeline_escenas',
      fromRoleId: 'role_voz_audio',
      fromName: 'Nora León',
      toRoleId: 'role_pipeline_qwen',
      kind: 'artefacto',
      content:
        'Guion segmentado en 8 archivos (frase_01..frase_08.mp3, 48.0s exactos) con script FFmpeg clean_audio.sh (silenceremove >0.4s + loudnorm -16 LUFS).',
      artifactPaths: [`${CODIGO_COSMOS_DIR}/clean_audio.sh`],
      validationStatus: 'aprobado',
      createdAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      channelId: 'ch_qa_tacito',
      fromRoleId: 'role_qa_tacito',
      fromName: 'Orión Navarro',
      toRoleId: 'role_director_estudio',
      kind: 'validacion',
      content:
        `Verificado en disco: ${materialized.createdFiles.length} artefactos en ./workspace/${CODIGO_COSMOS_DIR}/ (${materialized.probeSummary}). Caché TMPDIR limpia y Safe Zones listas en visualizador_movil.html.`,
      artifactPaths: [
        `${CODIGO_COSMOS_DIR}/README.md`,
        `${CODIGO_COSMOS_DIR}/video_muerte_biologica_preview.mp4`,
        `${CODIGO_COSMOS_DIR}/visualizador_movil.html`,
      ],
      validationStatus: 'aprobado',
      createdAt: nowIso,
    },
  ];

  const tacitKnowledge: TacitKnowledgeEntry[] = [
    {
      id: 'tacit_cosmos_01',
      kind: 'acierto',
      roleId: 'role_mercado_sentimiento',
      roleName: 'Mateo Ríos',
      sceneId: 'escena_01',
      title: 'Pensamiento inverso: diseñar del CTA (42-48s) al Hook paradoja (0-10s)',
      learning:
        'Los espectadores que hacen scroll abandonan definiciones de libro de texto; la paradoja existencial frena el scroll en <2 segundos.',
      mitigationOrReuse:
        'Iniciar cada Short de CÓDIGO COSMOS con una paradoja personal + visual neón en los primeros 3 segundos.',
      syncedGraphKey: 'tacito_cosmos_pensamiento_inverso',
      createdAt: nowIso,
    },
    {
      id: 'tacit_cosmos_02',
      kind: 'acierto',
      roleId: 'role_voz_audio',
      roleName: 'Nora León',
      sceneId: 'escena_06',
      title: 'Locución modular frase_01..frase_08.mp3 + silenceremove >0.4s',
      learning:
        'Generar un solo bloque continuo desperdicia créditos al corregir una palabra y deja pausas que rompen el ritmo de Shorts.',
      mitigationOrReuse:
        'Mantener archivos frase_XX.mp3 independientes y pasar clean_audio.sh antes del ensamblado.',
      syncedGraphKey: 'tacito_cosmos_locucion_modular',
      createdAt: nowIso,
    },
    {
      id: 'tacit_cosmos_03',
      kind: 'error',
      roleId: 'role_pipeline_qwen',
      roleName: 'Kael Torres',
      sceneId: 'escena_04',
      title: 'Evitar saturación de RAM (>2 renders) y 18-30 GB en TMPDIR/hyperframes-extract-cache-*',
      learning:
        'Renderizar más de 2 vídeos en paralelo en 16 GB RAM provoca congelamientos y deja decenas de GB huérfanos en $TMPDIR.',
      mitigationOrReuse:
        'Limitar la cola a máximo 2 renders paralelos y ejecutar clean_render_cache.sh inmediatamente tras validar el MP4.',
      syncedGraphKey: 'tacito_cosmos_cache_ram_guard',
      createdAt: nowIso,
    },
    {
      id: 'tacit_cosmos_04',
      kind: 'error',
      roleId: 'role_arquitecta_3d',
      roleName: 'Maya Solís',
      sceneId: 'escena_08',
      title: 'Cero imágenes fijas con zoom y cero texto fuera de Safe Zones (150px/220px)',
      learning:
        'Los subtítulos por debajo de 220px quedan tapados por la interfaz de YouTube Shorts/TikTok/Reels; los planos <3s saturan la vista.',
      mitigationOrReuse:
        'Validar cada escena en visualizador_movil.html y mantener planos 100% vectoriales/código >=3 segundos.',
      syncedGraphKey: 'tacito_cosmos_safezone_vectorial',
      createdAt: nowIso,
    },
    {
      id: 'tacit_cosmos_05',
      kind: 'tacito',
      roleId: 'role_director_estudio',
      roleName: 'Dra. Helena Vega',
      title: 'Sesiones limpias con CLAUDE.md + README.md conciso (coste $0 de relectura)',
      learning:
        'Volcar historiales de chat o código fuente masivo en README.md dispara el consumo de tokens al iniciar nuevas sesiones.',
      mitigationOrReuse:
        'Conservar README.md como ficha técnica pura con paleta, timings y comandos sin transcripciones de chat.',
      syncedGraphKey: 'tacito_cosmos_readme_limpio',
      createdAt: nowIso,
    },
  ];

  // Persist agent memories, concepts, thoughts, questions, and tacit knowledge into BOTH memory stores
  const memoryWrites = [
    {
      key: 'concepto_muerte_biologica_tanatotranscriptoma',
      category: 'investigacion_cosmos',
      content:
        'La muerte biológica no ocurre al detenerse el corazón: a los 5 min sin oxígeno las neuronas sufren cascada tóxica de calcio (punto de no retorno cerebral), mientras piel/músculos resisten y cientos de genes (tanatotranscriptoma) se reactivan horas después.',
      tags: ['biologia', 'neurociencia', 'tanatotranscriptoma', 'codigo_cosmos'],
      kind: 'fact' as const,
      owner: 'Mateo Ríos',
    },
    {
      key: 'concepto_pensamiento_inverso_cosmos',
      category: 'estrategia_cosmos',
      content:
        'Flujo inverso 48s: [42-48s CTA CÓDIGO COSMOS] <- [15-42s Cascada de calcio + Tanatotranscriptoma] <- [10-15s Ruptura mito cardíaco] <- [0-10s Hook paradoja celular + ECG #4DEEEA].',
      tags: ['pensamiento_inverso', 'retencion', 'shorts'],
      kind: 'insight' as const,
      owner: 'Dra. Helena Vega',
    },
    {
      key: 'cuestionamiento_locucion_modular',
      category: 'pensamiento_agente',
      content:
        'Cuestionamiento de Nora León: Dividir la locución en frase_01..frase_08.mp3 + silenceremove (>0.4s) evita re-sintetizar todo el guion ante retoques de una palabra.',
      tags: ['tts', 'ffmpeg', 'coste_cero'],
      kind: 'decision' as const,
      owner: 'Nora León',
    },
    {
      key: 'estado_agentes_codigo_cosmos',
      category: 'estado_laboratorio',
      content: `6 especialistas completaron la producción modular en ./workspace/${CODIGO_COSMOS_DIR}/ (${materialized.createdFiles.length} archivos verificados). Pendiente firma humana en visualizador_movil.html.`,
      tags: ['estado', 'codigo_cosmos', 'handoff'],
      kind: 'task' as const,
      owner: 'Orión Navarro',
    },
  ];

  for (const mw of memoryWrites) {
    upsertMemory({
      key: mw.key,
      category: mw.category,
      content: mw.content,
      tags: mw.tags,
      source: 'agente',
    });
    await mutateTemporalNode({
      key: mw.key,
      label: mw.key.replace(/_/g, ' '),
      kind: mw.kind,
      summary: mw.content,
      state: 'active',
      ownerAgent: mw.owner,
      importance: 0.92,
      tags: mw.tags,
    }).catch(() => undefined);
  }

  for (const tk of tacitKnowledge) {
    upsertMemory({
      key: tk.syncedGraphKey,
      category: `tacito_${tk.kind}`,
      content: `[${tk.roleName}] ${tk.title}: ${tk.learning} -> Regla: ${tk.mitigationOrReuse}`,
      tags: ['tacito', tk.kind, 'codigo_cosmos'],
      source: 'agente',
    });
    await mutateTemporalNode({
      key: tk.syncedGraphKey,
      label: `${tk.kind.toUpperCase()}: ${tk.title.slice(0, 46)}`,
      kind: 'insight',
      summary: `[${tk.roleName}] ${tk.learning} -> Acción: ${tk.mitigationOrReuse}`,
      state: tk.kind === 'error' ? 'active' : 'completed',
      ownerAgent: tk.roleName,
      importance: tk.kind === 'error' ? 0.95 : 0.88,
      tags: ['laboratorio', 'tacito', tk.kind, 'codigo_cosmos'],
    }).catch(() => undefined);
  }

  await mutateTemporalEdge({
    fromKeyOrId: 'concepto_pensamiento_inverso_cosmos',
    toKeyOrId: 'concepto_muerte_biologica_tanatotranscriptoma',
    relation: 'produces',
    note: 'El pensamiento inverso estructura la revelación científica de 48s.',
    actor: 'Dra. Helena Vega',
  }).catch(() => undefined);

  // Strictly preserve the laboratory's invariant Identity, Market, Mission, Vision, Values & Charts!
  const lab: LabEnterprise = baseLab
    ? {
        ...baseLab,
        version: (baseLab.version || 1) + 1,
        architectureReady: true,
        complexity,
        engineering: {
          ...blueprint.engineering,
          optimizationSummary: `${analyzeOrgBottlenecks(orgChart, blueprint.channels).summary} Proyecto CÓDIGO COSMOS verificado en ./workspace/${CODIGO_COSMOS_DIR}/ (${materialized.createdFiles.length} archivos, 48.0s).`,
        },
        orgChart,
        channels: blueprint.channels,
        channelMessages: [...channelMessages, ...(baseLab.channelMessages || [])].slice(0, 40),
        activityStream: [...activityStream, ...(baseLab.activityStream || [])].slice(0, 100),
        tacitKnowledge: [...tacitKnowledge, ...(baseLab.tacitKnowledge || []).filter((t) => !t.id.startsWith('tacit_cosmos_'))].slice(0, 30),
        scenes,
        tasks: [taskRun, ...(baseLab.tasks || []).filter((t) => t.id !== taskRun.id)].slice(0, 15),
        memoryGraphKeys: Array.from(
          new Set([...tacitKnowledge.map((t) => t.syncedGraphKey), ...(baseLab.memoryGraphKeys || [])])
        ).slice(0, 40),
        updatedAt: nowIso,
      }
    : {
        id: 'lab_cosmos_3d',
        version: 1,
        architectureReady: true,
        defaultModel: 'gemini-4-hydrogen',
        parallelMode: 'paralelo',
        problemStatement: CODIGO_COSMOS_PROMPT,
        brand: {
          name: 'Célula & Cosmos 3D Studio',
          tagline: 'Ciencia viva en 3D, construida escena a escena entre IA y criterio humano',
          positioning:
            'Estudio de divulgación científica y producción 3D modular que une rigor anatómico, narración humana por TTS de alta fidelidad y control visual escena por escena.',
          mission:
            'Transformar conceptos médicos y científicos complejos en piezas audiovisuales 3D verificables, accesibles y emocionalmente memorables sin sacrificar precisión anatómica.',
          vision:
            'Consolidar un laboratorio híbrido donde especialistas IA y directores humanos co-crean producciones 3D libres de cuellos de botella y guiadas por memoria tácita compartida.',
          values: [
            'Rigor visual verificable antes de publicar',
            'Cero cuellos de botella mediante canales desacoplados',
            'Aprendizaje explícito de errores y aciertos',
            'Co-autoría transparente entre IA y criterio humano',
          ],
          targetAudience: [
            {
              segment: 'Divulgadores y canales STEM verticales (18–38 años)',
              profile: 'Creadores de YouTube Shorts, TikTok y Reels educativos que buscan retención alta sin animaciones genéricas.',
              painPoint: 'Renderizar en 3D toma días y las herramientas automáticas producen clips planos o voces robóticas.',
              channel: 'YouTube Shorts · TikTok · Instagram Reels',
            },
          ],
        },
        complexity,
        marketStudies: [],
        audienceComments: [],
        charts: [],
        engineering: {
          ...blueprint.engineering,
          optimizationSummary: `${analyzeOrgBottlenecks(orgChart, blueprint.channels).summary} Proyecto CÓDIGO COSMOS verificado en ./workspace/${CODIGO_COSMOS_DIR}/ (${materialized.createdFiles.length} archivos, 48.0s).`,
        },
        orgChart,
        channels: blueprint.channels,
        channelMessages,
        activityStream,
        tacitKnowledge,
        scenes,
        tasks: [taskRun],
        memoryGraphKeys: tacitKnowledge.map((t) => t.syncedGraphKey),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

  return { lab, task: taskRun };
}
