export type ViewTab = 'chat' | 'lab' | 'bash' | 'memory' | 'mcp';

export type LocalModelId = 'local-qwen3.5-2b-heretic' | 'local-qwen2.5-1.5b';

export type ApiModelPresetId =
  | 'gemini-4-hydrogen'
  | 'gemini-3.1-flash-lite'
  | 'gemini-2.5-flash'
  | 'gemini-2.5-pro';

export type WebLlmPresetId =
  | 'web-llm'
  | 'web-google-ia'
  | 'web-gemini'
  | 'web-chatgpt'
  | 'web-custom';

export type WebBrowserEngine = 'auto' | 'chromium' | 'firefox';

export interface WebLlmConfig {
  url: string;
  description: string;
  presetId?: string;
  computerGovernance?: boolean;
  browserEngine?: WebBrowserEngine;
}

export type ModelId = LocalModelId | ApiModelPresetId | WebLlmPresetId | (string & {});

export interface MemoryEntry {
  id: string;
  key: string;
  category: string;
  content: string;
  tags: string[];
  source: 'usuario' | 'agente' | 'sistema';
  createdAt: string;
  updatedAt: string;
}

export interface ChatEmbedMediaItem {
  kind: 'youtube' | 'workspace';
  title: string;
  youtubeId?: string;
  youtubeUrl?: string;
  embedUrl?: string;
  channelName?: string;
  path?: string;
  note?: string;
}

export interface ToolExecutionTrace {
  id: string;
  toolName: string;
  category: 'bash' | 'memory' | 'mcp' | 'workspace';
  args: Record<string, unknown>;
  status: 'running' | 'completed' | 'error';
  output?: string;
  summary?: string;
  durationMs?: number;
  mediaPaths?: string[];
  embedItems?: ChatEmbedMediaItem[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  model?: string;
  traces?: ToolExecutionTrace[];
  error?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  model: ModelId;
  webLlmConfig?: WebLlmConfig;
  systemInstruction: string;
  enabledTools: {
    bash: boolean;
    memory: boolean;
    mcp: boolean;
  };
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface BashExecutionResult {
  id: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  cwd: string;
  executedAt: string;
}

export interface WorkspaceFileItem {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  sizeBytes: number;
  updatedAt: string;
}

export type McpTransportType = 'stdio' | 'http' | 'sse';

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerConfig {
  id: string;
  name: string;
  description: string;
  transport: McpTransportType;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  enabled: boolean;
  builtin?: boolean;
}

export interface McpServerStatus extends McpServerConfig {
  connected: boolean;
  error?: string;
  tools: McpToolInfo[];
  lastCheckedAt?: string;
}

export type TemporalNodeKind =
  | 'task'
  | 'fact'
  | 'artifact'
  | 'capability'
  | 'decision'
  | 'insight';

export type TemporalNodeState =
  | 'active'
  | 'pending'
  | 'blocked'
  | 'completed'
  | 'archived';

export type TemporalEdgeRelation =
  | 'depends_on'
  | 'produces'
  | 'supersedes'
  | 'blocks'
  | 'next_step'
  | 'related_to'
  | 'resolved_by';

export interface TemporalNode {
  id: string;
  key: string;
  label: string;
  kind: TemporalNodeKind;
  summary: string;
  state: TemporalNodeState;
  validFrom: string;
  validTo: string | null;
  version: number;
  ownerAgent: string;
  importance: number;
  accessCount: number;
  lastAccessedAt: string;
  tags: string[];
  metadata?: Record<string, unknown>;
}

export interface TemporalEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  relation: TemporalEdgeRelation;
  weight: number;
  validFrom: string;
  validTo: string | null;
  note?: string;
}

export interface TemporalEvent {
  id: string;
  timestamp: string;
  actor: string;
  action: 'create_node' | 'update_node' | 'supersede_node' | 'create_edge' | 'dream_cycle';
  nodeId?: string;
  summary: string;
}

export interface DreamAction {
  id: string;
  title: string;
  rationale: string;
  suggestedPrompt: string;
  priority: 'alta' | 'media' | 'baja';
  targetNodeKey?: string;
  status: 'proposed' | 'executed' | 'dismissed';
  createdAt: string;
  updatedAt: string;
}

export interface DreamCycleLog {
  id: string;
  timestamp: string;
  trigger: 'idle' | 'manual';
  nodesConsolidated: number;
  edgesCreated: number;
  actionsGenerated: number;
  summary: string;
}

export interface HybridMemorySnapshot {
  version: number;
  updatedAt: string;
  nodes: TemporalNode[];
  edges: TemporalEdge[];
  events: TemporalEvent[];
  dreamActions: DreamAction[];
  dreamLogs: DreamCycleLog[];
}

export interface DreamEngineStatus {
  idleSeconds: number;
  idleThresholdSeconds: number;
  activeAgentRuns: number;
  lastDreamAt: string | null;
  isDreaming: boolean;
}

export type ComplexityTier = 'baja' | 'media' | 'alta' | 'frontera';

export type MethodologyTopology =
  | 'celula_lineal'
  | 'pod_estrellado'
  | 'pipeline_dag'
  | 'multi_celula_consenso';

export interface ComplexityDimension {
  label: string;
  score: number;
  detail: string;
}

export interface MethodologyChoice {
  name: string;
  code: MethodologyTopology;
  rationale: string;
  cadence: string;
  reviewGates: string[];
}

export interface ComplexityEvaluation {
  score: number;
  tier: ComplexityTier;
  evaluatedBy: string;
  evaluatedAt: string;
  dimensions: ComplexityDimension[];
  bottlenecksDetected: string[];
  methodology: MethodologyChoice;
}

export interface TargetAudienceSegment {
  segment: string;
  profile: string;
  painPoint: string;
  channel: string;
}

export interface BrandIdentity {
  name: string;
  tagline: string;
  positioning: string;
  mission: string;
  vision: string;
  values: string[];
  targetAudience: TargetAudienceSegment[];
}

export interface MarketInsight {
  id: string;
  title: string;
  sourceTitle: string;
  sourceUrl: string;
  summary: string;
  metricLabel: string;
  metricValue: string;
}

export interface AudienceCommentInsight {
  id: string;
  authorOrContext: string;
  platform: string;
  sentiment: 'positivo' | 'neutral' | 'frustracion' | 'demanda';
  painPoint: string;
  quoteSummary: string;
  sourceUrl?: string;
}

export interface LabChartBar {
  label: string;
  value: number;
  note?: string;
}

export interface LabChartSeries {
  id: string;
  title: string;
  subtitle: string;
  unit: string;
  bars: LabChartBar[];
}

export interface OrgAgentRole {
  id: string;
  name: string;
  title: string;
  department: string;
  reportsToRoleId: string | null;
  tier: number;
  specialty: string;
  assignedModel: ModelId;
  webLlmConfig?: WebLlmConfig;
  systemPrompt: string;
  allowedTools: Array<'bash' | 'memory' | 'mcp' | 'tts'>;
  connectors?: string[];
  currentThought?: string;
  lastCommand?: string;
  latestArtifacts?: string[];
  validationCriteria: string[];
  status: 'listo' | 'trabajando' | 'validando' | 'completado';
  deliverablesCount: number;
  sandboxTier?: RoleSandboxTier;
  experienceLevel?: RoleExperienceLevel;
  experiencePoints?: number;
  knownTools?: KnownRoleTool[];
  playbookMarkdown?: string;
  sensoryProfile?: SensoryModality[];
  employmentKind?: 'base' | 'temporal';
  hiredForTaskId?: string;
}

export interface CommChannel {
  id: string;
  name: string;
  purpose: string;
  protocol:
    | 'handoff_validado'
    | 'bus_eventos'
    | 'revision_cruzada'
    | 'asignacion_humana';
  participantRoleIds: string[];
  bottleneckMitigation: string;
  maxHopLatencyLabel: string;
}

export interface BottleneckGuard {
  bottleneck: string;
  mitigation: string;
  impactMetric: string;
}

export interface LabExternalTool {
  id: string;
  name: string;
  category:
    | 'programa_externo'
    | 'opensource'
    | 'medicion_manipulacion'
    | 'skill_plugin'
    | 'api_conector';
  purpose: string;
  actionPlan?: 'usar' | 'verificar' | 'instalar' | 'desinstalar';
  resourceImpact?: string;
  installCommand?: string;
  uninstallCommand?: string;
  checkCommand?: string;
  status: 'instalado' | 'disponible' | 'recomendado' | 'desinstalado';
  repoOrUrl?: string;
  notes?: string;
}

export interface LabComputerResources {
  cpuModel: string;
  cpuCores: number;
  loadAvg1m: number;
  ramTotalGb: number;
  ramFreeGb: number;
  ramUsedPercent: number;
  diskTotalGb: number;
  diskFreeGb: number;
  tmpCacheBytes: number;
  gpuSummary: string;
  activeRenderProcesses: number;
  maxParallelRenders: number;
  llmBrainActive: string;
  ttsEngineActive: string;
  plannedInstalls: string[];
  plannedUninstalls: string[];
  capturedAt: string;
}

export interface EngineeringArchitecture {
  architectureStyle: string;
  infrastructureStack: string[];
  dataFlowSteps: string[];
  bottleneckGuards: BottleneckGuard[];
  optimizationSummary: string;
  externalTools?: LabExternalTool[];
  measurementTools?: string[];
  antiPatterns?: {
    design: string[];
    technical: string[];
    readmeMustInclude: string[];
    readmeMustAvoid: string[];
  };
}

export type LabActivityKind =
  | 'chat'
  | 'thought'
  | 'question'
  | 'command'
  | 'connector'
  | 'artifact'
  | 'memory'
  | 'complexity';

export interface LabActivityEntry {
  id: string;
  kind: LabActivityKind;
  roleId: string;
  roleName: string;
  roleTitle: string;
  toRoleId?: string;
  toRoleName?: string;
  channelId?: string;
  connectorName?: string;
  command?: string;
  commandOutput?: string;
  thought?: string;
  message: string;
  artifactPaths?: string[];
  memoryKey?: string;
  modelUsed?: string;
  createdAt: string;
}

export interface ChannelMessage {
  id: string;
  channelId: string;
  fromRoleId: string;
  fromName: string;
  toRoleId?: string;
  kind:
    | 'propuesta'
    | 'artefacto'
    | 'validacion'
    | 'revision_humana'
    | 'alerta_cuello';
  content: string;
  artifactPaths?: string[];
  validationStatus: 'pendiente' | 'aprobado' | 'requiere_ajuste';
  createdAt: string;
}

export interface TacitKnowledgeEntry {
  id: string;
  kind: 'acierto' | 'error' | 'tacito';
  roleId: string;
  roleName: string;
  sceneId?: string;
  title: string;
  learning: string;
  mitigationOrReuse: string;
  syncedGraphKey: string;
  createdAt: string;
}

export interface HumanAssignment {
  id: string;
  title: string;
  instructions: string;
  assigneeLabel: string;
  status: 'pendiente' | 'completada';
  notes: string;
  completedAt?: string;
}

export interface ValidationCheckItem {
  label: string;
  passed: boolean;
}

export type LabSceneStatus =
  | 'pendiente'
  | 'en_progreso'
  | 'revision_humana'
  | 'validada'
  | 'con_observaciones';

export interface LabScene {
  id: string;
  index: number;
  title: string;
  durationSec: number;
  visualObjective: string;
  cameraAnd3dSpec: string;
  narrationScript: string;
  assignedRoleId: string;
  status: LabSceneStatus;
  humanAssignment: HumanAssignment;
  validationChecklist: ValidationCheckItem[];
  artifactPaths: string[];
  lastRunModel?: string;
  lastValidationNote?: string;
  updatedAt: string;
}

export type LabTaskLaneStatus = 'pendiente' | 'ejecutando' | 'completada' | 'error';

export interface LabTaskLane {
  roleId: string;
  roleName: string;
  roleTitle: string;
  assignedModel: ModelId;
  webLlmConfig?: WebLlmConfig;
  waveIndex: number;
  subtaskTitle: string;
  objective: string;
  expectedArtifact: string;
  status: LabTaskLaneStatus;
  liveNote?: string;
  outputSummary?: string;
  artifactPaths: string[];
  traceCount: number;
  durationMs?: number;
  error?: string;
}

export interface LabQaArtifactReview {
  id: string;
  targetRoleId: string;
  targetRoleName: string;
  artifactPath: string;
  verdict: 'aprobado' | 'correcciones_requeridas';
  feedback: string;
  resolved?: boolean;
  createdAt: string;
}

export interface LabTaskAttachment {
  name: string;
  path: string;
  sizeBytes?: number;
  mimeType?: string;
}

export interface LabTimelineClip {
  id: string;
  roleId: string;
  roleName: string;
  roleTitle: string;
  department?: string;
  reportsToRoleId?: string | null;
  employmentKind: 'base' | 'temporal';
  startSec: number;
  durationSec: number;
  phaseLabel: string;
  dependsOnRoleIds?: string[];
  stageGateLabel?: string;
  artifactPaths?: string[];
  qaVerdict?: 'aprobado' | 'correcciones_requeridas' | 'pendiente';
  qaFeedback?: string;
  qaContinuous?: boolean;
  status: LabTaskLaneStatus;
  colorToken: 'blue' | 'emerald' | 'amber' | 'violet' | 'rose' | 'cyan';
}

export interface LabTaskRun {
  id: string;
  title: string;
  prompt: string;
  outputDir: string;
  executionMode: 'paralelo' | 'secuencial';
  modelStrategy: 'default_compartido' | 'por_puesto';
  sharedModelUsed?: ModelId;
  status: 'ejecutando' | 'completado' | 'con_observaciones';
  parallelBatchSummary: string;
  lanes: LabTaskLane[];
  attachments?: LabTaskAttachment[];
  totalDurationSec?: number;
  hiredRoles?: OrgAgentRole[];
  timelineClips?: LabTimelineClip[];
  qaReviews?: LabQaArtifactReview[];
  generatedSceneIds: string[];
  masterArtifactPaths: string[];
  createdAt: string;
  completedAt?: string;
}

export interface EmbeddedBrowserState {
  open: boolean;
  engine: 'chromium' | 'firefox';
  url: string;
  title: string;
  viewportWidth: number;
  viewportHeight: number;
  screenshotDataUrl?: string;
  lastAction?: string;
  error?: string;
  updatedAt: string;
}

export type RoleSandboxTier =
  | 'readonly_web'
  | 'audio_studio'
  | 'qa_auditor'
  | 'workspace_sandbox'
  | 'orchestrator';

export type RoleExperienceLevel = 'novato' | 'competente' | 'experto';

export type SensoryModality =
  | 'tacto_accesibilidad'
  | 'ojos_vision'
  | 'oidos_audio'
  | 'manos_ejecucion';

export interface KnownRoleTool {
  name: string;
  kind: 'builtin' | 'mcp' | 'script' | 'sensory';
  description: string;
  verifiedCommand?: string;
  masteryCount: number;
  successRate: number;
  lastUsedAt?: string;
}

export interface ArtifactHandoffContract {
  id: string;
  taskId: string;
  fromRoleId: string;
  fromRoleName: string;
  toRoleIds: string[];
  artifactPath: string;
  sizeBytes: number;
  sha256: string;
  schemaValid: boolean;
  keyFacts: string[];
  createdAt: string;
}

export type CentralBoardEventType =
  | 'task_created'
  | 'role_started'
  | 'role_completed'
  | 'role_failed'
  | 'role_respawned'
  | 'artifact_handed_off'
  | 'delegation_escalated'
  | 'security_blocked'
  | 'playbook_learned'
  | 'tool_mastered';

export interface CentralBoardEvent {
  id: string;
  seq: number;
  labId: string;
  taskId?: string;
  type: CentralBoardEventType;
  roleId?: string;
  roleName?: string;
  summary: string;
  payload?: Record<string, unknown>;
  createdAt: string;
}

export interface DelegationOrder {
  id: string;
  taskId?: string;
  fromRoleId: string;
  fromRoleName: string;
  targetRoleId: string;
  targetRoleTitle: string;
  reason: string;
  subtask: string;
  status: 'pendiente' | 'reasignada' | 'rechazada';
  createdAt: string;
}

export type CognitiveDiagnosticDiscipline =
  | 'psicologia_cognitiva'
  | 'psicologia_social'
  | 'metacognicion'
  | 'seguridad_cognitiva'
  | 'resiliencia_stateless'
  | 'inferencia_kv_cache'
  | 'jerarquia_sensorial';

export interface CognitiveDiagnosticCheck {
  id: string;
  discipline: CognitiveDiagnosticDiscipline;
  title: string;
  hypothesis: string;
  passed: boolean;
  metricLabel: string;
  detail: string;
  durationMs: number;
}

export interface CognitiveDiagnosticReport {
  runAt: string;
  totalPassed: number;
  totalChecks: number;
  overallScore: number;
  checks: CognitiveDiagnosticCheck[];
}

export type StressBenchmarkBlockId = 1 | 2 | 3 | 4 | 5;

export interface StressBenchmarkItem {
  id: number;
  blockId: StressBenchmarkBlockId;
  blockTitle: string;
  name: string;
  category: string;
  passed: boolean;
  durationMs: number;
  historyTokens: number;
  handoffTokens: number;
  tokenSavingsPct: number;
  statePreserved: boolean;
  artifactVerified: boolean;
  breakPointNote?: string;
  metricLabel: string;
  detail: string;
}

export interface StressBenchmarkBlockSummary {
  blockId: StressBenchmarkBlockId;
  title: string;
  objective: string;
  passed: number;
  total: number;
  avgTokenSavingsPct: number;
  durationMs: number;
  breakPointsObserved: number;
}

export interface StressBenchmarkSuiteReport {
  runAt: string;
  scope: 'all' | StressBenchmarkBlockId;
  totalTests: number;
  totalPassed: number;
  totalFailed: number;
  passRatePct: number;
  avgTokenSavingsPct: number;
  totalHistoryTokens: number;
  totalHandoffTokens: number;
  totalDurationMs: number;
  contextBreakThresholds: string[];
  blocks: StressBenchmarkBlockSummary[];
  results: StressBenchmarkItem[];
}

export interface LabSummaryItem {
  id: string;
  name: string;
  tier: ComplexityTier;
  score: number;
  scenesCount: number;
  tasksCount: number;
  defaultModel: ModelId;
  updatedAt: string;
}

export interface LabEnterprise {
  id: string;
  version: number;
  architectureReady?: boolean;
  defaultModel?: ModelId;
  defaultWebLlmConfig?: WebLlmConfig;
  parallelMode?: 'paralelo' | 'secuencial';
  problemStatement: string;
  brand: BrandIdentity;
  complexity: ComplexityEvaluation;
  marketStudies: MarketInsight[];
  audienceComments: AudienceCommentInsight[];
  charts: LabChartSeries[];
  engineering: EngineeringArchitecture;
  computerResources?: LabComputerResources;
  orgChart: OrgAgentRole[];
  channels: CommChannel[];
  channelMessages: ChannelMessage[];
  activityStream?: LabActivityEntry[];
  tacitKnowledge: TacitKnowledgeEntry[];
  scenes: LabScene[];
  tasks?: LabTaskRun[];
  memoryGraphKeys: string[];
  centralBoardSummary?: {
    totalEvents: number;
    activeHandoffs: number;
    securityBlocks: number;
    delegations: number;
    lastSeq: number;
  };
  recentBoardEvents?: CentralBoardEvent[];
  handoffContracts?: ArtifactHandoffContract[];
  delegationOrders?: DelegationOrder[];
  createdAt: string;
  updatedAt: string;
}

export type LabIntelEntityKind =
  | 'persona'
  | 'creador'
  | 'canal'
  | 'articulo'
  | 'video'
  | 'competidor'
  | 'organizacion';

export type LabIntelRelationType =
  | 'autor_de'
  | 'creador_de'
  | 'competidor_de'
  | 'contacto_de'
  | 'pertenece_a'
  | 'referenciado_en';

export interface LabIntelEntity {
  id: string;
  kind: LabIntelEntityKind;
  name: string;
  roleOrCategory?: string;
  email?: string;
  phone?: string;
  channelName?: string;
  subscribersCount?: string;
  website?: string;
  socialHandle?: string;
  sourceUrl?: string;
  sourceTitle?: string;
  notes?: string;
  verifiedFields: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LabIntelRelation {
  id: string;
  fromEntityId: string;
  toEntityId: string;
  relationType: LabIntelRelationType;
  evidenceUrl?: string;
  note?: string;
  createdAt: string;
}

export interface LabRoleExpertiseRecord {
  roleId: string;
  roleName: string;
  roleTitle: string;
  employmentKind: 'base' | 'temporal';
  experienceLevel: RoleExperienceLevel;
  xp: number;
  knownTools: KnownRoleTool[];
  updatedAt: string;
}

export interface LabIsolatedMemoryState {
  labId: string;
  memories: MemoryEntry[];
  graph: HybridMemorySnapshot;
  intelEntities: LabIntelEntity[];
  intelRelations: LabIntelRelation[];
  roleExpertise: LabRoleExpertiseRecord[];
  chatMessages: ChatMessage[];
  updatedAt: string;
}




