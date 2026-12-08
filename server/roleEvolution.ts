import fs from 'node:fs';
import path from 'node:path';
import {
  appendPlaybookLearning,
  buildDefaultPlaybookMarkdown,
  computeRoleExperienceLevel,
  deriveInitialKnownTools,
  promoteRoleToolMastery,
  resolveRoleSandboxPolicy,
} from '../src/lib/cognitiveHarness';
import type {
  KnownRoleTool,
  OrgAgentRole,
  RoleExperienceLevel,
  ToolExecutionTrace,
} from '../src/types';
import { appendBoardEvent } from './centralBoard';
import { AGENT_DATA_DIR, ensureDirectories } from './storage';

const ROLES_DIR = path.join(AGENT_DATA_DIR, 'roles');

interface RoleToolboxDiskState {
  roleId: string;
  experiencePoints: number;
  experienceLevel: RoleExperienceLevel;
  knownTools: KnownRoleTool[];
  updatedAt: string;
}

function getRoleFolder(labId: string, roleId: string): string {
  ensureDirectories();
  const safeLab = labId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default_lab';
  const safeRole = roleId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'role';
  const dir = path.join(ROLES_DIR, safeLab, safeRole);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function loadOrInitializeRoleEvolution(
  labId: string,
  role: OrgAgentRole
): {
  role: OrgAgentRole;
  playbookPath: string;
  toolboxPath: string;
} {
  const dir = getRoleFolder(labId, role.id);
  const playbookPath = path.join(dir, 'playbook.md');
  const toolboxPath = path.join(dir, 'toolbox.json');
  const policy = resolveRoleSandboxPolicy(role);

  let playbookMarkdown = role.playbookMarkdown || '';
  if (fs.existsSync(playbookPath)) {
    playbookMarkdown = fs.readFileSync(playbookPath, 'utf-8');
  } else {
    if (!playbookMarkdown.trim()) {
      playbookMarkdown = buildDefaultPlaybookMarkdown(role);
    }
    fs.writeFileSync(playbookPath, playbookMarkdown, 'utf-8');
  }

  let xp = role.experiencePoints ?? 1;
  let knownTools = deriveInitialKnownTools(role);
  if (fs.existsSync(toolboxPath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(toolboxPath, 'utf-8')) as RoleToolboxDiskState;
      if (typeof saved.experiencePoints === 'number') {
        xp = saved.experiencePoints;
      }
      if (Array.isArray(saved.knownTools) && saved.knownTools.length > 0) {
        knownTools = saved.knownTools;
      }
    } catch {
      // fall back to initial tools
    }
  } else {
    const initialState: RoleToolboxDiskState = {
      roleId: role.id,
      experiencePoints: xp,
      experienceLevel: computeRoleExperienceLevel(xp),
      knownTools,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(toolboxPath, JSON.stringify(initialState, null, 2), 'utf-8');
  }

  const experienceLevel = computeRoleExperienceLevel(xp);

  return {
    role: {
      ...role,
      sandboxTier: policy.tier,
      sensoryProfile: policy.sensoryProfile,
      experiencePoints: xp,
      experienceLevel,
      knownTools,
      playbookMarkdown,
    },
    playbookPath,
    toolboxPath,
  };
}

export function hydrateOrgChartEvolution(
  labId: string,
  orgChart: OrgAgentRole[]
): OrgAgentRole[] {
  return orgChart.map((r) => loadOrInitializeRoleEvolution(labId, r).role);
}

export function saveRolePlaybookMarkdown(
  labId: string,
  role: OrgAgentRole,
  playbookMarkdown: string
): OrgAgentRole {
  const { playbookPath, role: hydrated } = loadOrInitializeRoleEvolution(labId, role);
  fs.writeFileSync(playbookPath, playbookMarkdown, 'utf-8');
  return {
    ...hydrated,
    playbookMarkdown,
  };
}

export function evolveRoleAfterExecution(params: {
  labId: string;
  taskId?: string;
  role: OrgAgentRole;
  traces: ToolExecutionTrace[];
  succeeded: boolean;
  learningSummary: string;
  securityBlockedReason?: string;
}): OrgAgentRole {
  const { role: hydrated, playbookPath, toolboxPath } = loadOrInitializeRoleEvolution(
    params.labId,
    params.role
  );

  let nextTools = hydrated.knownTools || [];
  let xpGain = params.succeeded ? 2 : 0;

  for (const tr of params.traces) {
    const ok = tr.status === 'completed';
    const cmdHint =
      tr.toolName === 'run_bash' && typeof tr.args?.command === 'string'
        ? tr.args.command.slice(0, 90)
        : undefined;
    nextTools = promoteRoleToolMastery(nextTools, tr.toolName, ok, cmdHint);
    if (ok) xpGain += 1;
  }

  const nextXp = (hydrated.experiencePoints ?? 1) + xpGain;
  const nextLevel = computeRoleExperienceLevel(nextXp);

  let nextPlaybook = appendPlaybookLearning(hydrated.playbookMarkdown || '', {
    outcome: params.securityBlockedReason
      ? 'bloqueo_seguridad'
      : params.succeeded
        ? 'acierto'
        : 'error',
    summary: params.securityBlockedReason || params.learningSummary,
  });

  if (params.succeeded && params.traces.some((t) => t.status === 'completed')) {
    const bestTool = params.traces.find((t) => t.status === 'completed')?.toolName;
    if (bestTool && !hydrated.knownTools?.some((kt) => kt.name === bestTool)) {
      appendBoardEvent({
        labId: params.labId,
        taskId: params.taskId,
        type: 'tool_mastered',
        roleId: hydrated.id,
        roleName: hydrated.name,
        summary: `${hydrated.name} incorporó nueva herramienta a su caja personal: ${bestTool}`,
      });
    }
  }

  fs.writeFileSync(playbookPath, nextPlaybook, 'utf-8');
  const toolboxState: RoleToolboxDiskState = {
    roleId: hydrated.id,
    experiencePoints: nextXp,
    experienceLevel: nextLevel,
    knownTools: nextTools,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(toolboxPath, JSON.stringify(toolboxState, null, 2), 'utf-8');

  appendBoardEvent({
    labId: params.labId,
    taskId: params.taskId,
    type: 'playbook_learned',
    roleId: hydrated.id,
    roleName: hydrated.name,
    summary: `Manual de ${hydrated.title} actualizado (${nextLevel}, ${nextXp} XP): ${params.learningSummary.slice(0, 140)}`,
  });

  return {
    ...hydrated,
    experiencePoints: nextXp,
    experienceLevel: nextLevel,
    knownTools: nextTools,
    playbookMarkdown: nextPlaybook,
  };
}
