export type StoreText = {zh:string;en:string};
export interface StoreCategory {id:string;title:StoreText}
export type ContentSource = {kind:'github';originalDescription?:string}|{kind:'store';name:string;developer:string};
export interface StoreListing {capabilityProtocol?:import('../packages/extension-sdk/contracts').WorkspaceDependencyProtocol;contentSource?:ContentSource;upgradeFromDigests?:string[];categories?:StoreCategory[];author?:string;origin?:string;repository?:{url:string;directory:string;commit:string;stars?:number;starsObservedAt?:string};validation?:{packageVerifiedAt?:string;sourceCheckedAt?:string};previewSteps?:Array<{title:StoreText;description:StoreText}>;id:string;kind:'skill'|'extension'|'connector';entityName:string;title:StoreText;summary:StoreText;description:StoreText;publisher:string;license:string;tags:string[];trialPrompt:StoreText;runtime:StoreText;setup:StoreText;release:{hostRequirements?:{minVersion:string};platforms?:string[];architectures?:string[];version:string;status:'published'|'yanked'|'revoked';artifactPath:string;artifactSha256:string;artifactSize:number;packageDigest:string;reviewedAt:string;reviewedBy:string;changelog:StoreText}}
export interface EasyedaWindow {port:number;windowId:string;project:string;type:string}
export interface EasyedaStatus {running:boolean;windows:EasyedaWindow[]}
export interface StoreInstallation {origin?:{contentSource?:ContentSource;repository?:{url:string};publisher:string;packageDigest:string};connector?:boolean;sourceId:string;listingId:string;releaseVersion:string;entityId:string;kind:'skill'|'extension'|'connector';locallyModified:boolean;installedAt:string}
export interface StorePage {category?:string;query?:string;kind?:string;tag?:string;limit?:number;cursor?:string}
export interface StoreCatalog {pagination?:{categories?:StoreCategory[];total:number;nextCursor:string|null;tags:{label:string;count:number}[]};source:{id:string;title:string}|null;items:StoreListing[];stale:boolean;error?:string;installed:StoreInstallation[];busy:string[]}
export type ConnectorLaunch = {item:StoreListing;sourceId:string;updateEntityId?:string};
export interface StoreOpen {updateEntityId?:string;sourceId:string;listingId:string}
export interface StoreAddress {managed:boolean;address:string|null}
export interface StoreAPI {
 getAddress():Promise<StoreAddress>;
 setAddress(address:string|null):Promise<StoreAddress>;
 checkUpdates(input?:{entityId?:string}):Promise<{checked:number;failed:number;lastSuccess?:number;updates:{entityId:string;listingId:string;version:string}[];outcomes:Record<string,string>}>;
 updateStatus():Promise<{auto:boolean;lastSuccess?:number}>;
 setAutoUpdates(enabled:boolean):Promise<boolean>;
 updateDetail(input:{entityId:string}):Promise<{item:StoreListing;outcome:string;currentVersion:string}>;
 pendingOpenError():Promise<{code:'STORE_UNTRUSTED_SOURCE'}|null>;onOpenError(listener:(error:{code:'STORE_UNTRUSTED_SOURCE'})=>void):()=>void;catalog(input?:{localOnly?:boolean;refresh?:boolean;refreshIfExpired?:boolean;page?:StorePage;detailId?:string}):Promise<StoreCatalog>;install(input:StoreOpen & {upgradeFromDigest?:string;targetDigest?:string}):Promise<{kind:'skill'|'extension'|'connector';entityId:string;cancelled?:boolean}>;cancel(input:{listingId:string}):Promise<{cancelled:boolean}>;pendingOpen():Promise<StoreOpen|null>;onChanged(listener:()=>void):()=>void;onOpen(listener:(target:StoreOpen)=>void):()=>void}
export type AppInfo = {version:string;channel:'development'|'packaged'|'browser';platform:string;osVersion:string;arch:string;commit:string|null;dirty:boolean|null;builtAt:string|null};
export interface AutomationPolicy {paused:boolean;providerId:string;model:string;dailyLimit:number}
export interface AutomationState {policy:AutomationPolicy;events:{id:string;status:string;attempts:number;data:{type:string;dropped?:number}}[];jobs:{id:string;eventKey:string;status:string;model:string;createdAt:number;error?:string;result?:unknown}[]}
export type ProjectDependency=import('../packages/extension-sdk/contracts').WorkspaceDependencyProtocol;
export type MethodRef={id:string;revision:string};
export interface Skill {capabilityProtocol?:ProjectDependency;workspaceTitle?:StoreText;workspaceSummary?:StoreText;fixedRelease?:{sourceId:string;listingId:string;version:string;packageDigest:string;artifactSha256?:string};builtIn?:{key:string;version:number;digest:string;hostManaged?:boolean};displayName?:string;displayDescription?:string;id:string;name:string;description:string;enabled:boolean;version:number;revision:string;hash:string;path:string;files:string[];sourcePath:string;provenance?:{kind:'github';repository:string;directory:string;requestedRef:string;commit:string};createdAt:string;updatedAt:string}
export interface SkillDetail extends Skill {body:string}
export interface SkillSnapshot {displayName?:string;displayDescription?:string;id:string;name:string;description:string;version:number;hash:string;path:string;body:string}
export interface SkillImportResult {skill?:Skill;duplicate?:Skill;token?:string}
export interface SkillFilePreview {path:string;size:number;kind:'markdown'|'text'|'image'|'unsupported';text?:string;dataUrl?:string;reason?:string}
export interface SkillsAPI {createProjectSkill(input:{name:string;description:string;body:string;capabilityProtocol:ProjectDependency}):Promise<Skill>;listSystem?():Promise<Skill[]>;onChanged?(listener:()=>void):()=>void;readFile(input:{id:string;file:string}):Promise<SkillFilePreview>;list():Promise<Skill[]>;detail(id:string):Promise<SkillDetail>;import(options?:{replaceId?:string;asNew?:boolean;token?:string}):Promise<SkillImportResult|null>;update(input:{id:string;enabled?:boolean;version?:number;capabilityProtocol?:ProjectDependency;name?:string;description?:string;body?:string}):Promise<Skill>;remove(id:string):Promise<void>}
export type Page = 'home' | 'messages' | 'projects' | 'extension-view' | 'plugins' | 'devices' | 'settings' | 'workforce';
export type Theme = 'system' | 'light' | 'dark';
export interface ModelLimits {contextWindow?:number;autoCompactTokenLimit?:number;maxOutputTokens?:number}
export interface ProviderCatalog {removedIds?:string[];legacyDefaultRuns?:string[];defaultId:string|null;providers:ProviderConfig[]}
export type ImageInputCapability = 'unknown'|'supported'|'unsupported';
export interface ProviderConfig { id?:string; name?:string; models?:string[]; baseUrl: string; model: string; executable: string; hasKey: boolean; configured: boolean; detectedExecutable?: string; bundledEngine?: boolean; engineVersion?: string; engineError?: string; protocol?: 'auto'|'responses'|'chat'; webSearch?: 'disabled'|'live'; reasoningSummary?: boolean; limits?:ModelLimits; modelLimits?:Record<string,ModelLimits>; modelImageInputs?:Record<string,ImageInputCapability>; modelToolCalls?:Record<string,ImageInputCapability> }
export interface ProviderInput { id?:string; create?:boolean; name?:string; models?:string[]; baseUrl: string; model: string; executable: string; apiKey?: string; clearKey?: boolean; protocol?: 'auto'|'responses'|'chat'; webSearch?: 'disabled'|'live'; reasoningSummary?: boolean; limits?:ModelLimits; modelLimits?:Record<string,ModelLimits>; modelImageInputs?:Record<string,ImageInputCapability>; modelToolCalls?:Record<string,ImageInputCapability> }
export interface TurnTiming { startedAt: string; entry?: 'new' | 'continuation'; firstResponseMs?: number; workerStartedMs?: number; firstToolMs?: number; finishedAt?: string; durationMs?: number; outcome?: 'completed' | 'failed' | 'interrupted' }
export interface TaskPlan {turnKey:string;explanation:string;steps:{step:string;status:'pending'|'inProgress'|'completed'}[]}
export interface DeliveredFile {kind?:'delivery'|'change';title?:string;id:string;turnKey:string;path:string;name:string;size:number;modifiedAt:string}
export interface FileChange {id:string;path:string;status:'added'|'modified'|'deleted';additions?:number;deletions?:number;reason?:string;hunks?:{oldStart:number;oldLines:number;newStart:number;newLines:number;lines:string[]}[]}
export interface TurnFileChanges {turnKey:string;files:FileChange[];notice?:string}
export interface TaskApp {surfaceGroup?:string;superseded?:boolean;id:string;turnKey:string;title:string;extensionName:string;extensionId:string;resourceUri:string}
export type ModelChoice={providerId?:string;model:string};
export interface ModelChange {id:string;turnKey?:string;requested:ModelChoice;previous:ModelChoice;state:'switching'|'configured'|'applied'|'failed';effective:ModelChoice|null;error?:string;startedAt?:string;finishedAt?:string}
export interface PermissionChange {id:string;requested:'default'|'full';previous:'default'|'full';state:'switching'|'applied'|'configured'|'failed';effective:'default'|'full'|null;error?:string;startedAt?:string;finishedAt?:string}
export interface AgentRun {
  imageInputFailure?:{id:string;text:string;attachments:{name:string;path:string}[];providerId?:string;model:string;baseUrl:string};
  desktopActivity?:{turn:string;app:string};
  followDefaultProvider?:boolean;
  startingSubagents?:boolean;
  originHandoff?:{id:string;originConversationId:string;mode:'investigate'|'implement'};
  modelChange?:ModelChange;
  permissionChange?:PermissionChange;
  workspaceExpert?:WorkspaceExpertChoice & {title:string};
  expertActivity?:{
    description?:string;
    extensionId:string; version:string;
    skills:{label:string;name:string;version?:string;operations?:string[]}[];
    operations:{id:string;title:string;returned:number;failed:number}[];
  };
  employee?:import('./workforce-types').EmployeeSnapshot;
  collaboration?:{spaceId:string;spaceName:string;requestId:string;mode:'discussion'|'work'};
  projectEvent?:{extensionId:string;id:string};
  taskApps?:TaskApp[];
  conversationId?:string;draftId?:string;
  fileChanges?:TurnFileChanges[];
  queued?:boolean;observing?:boolean;queueReason?:{kind:'storage'|'workspace';tasks:string[]};
  recordSaving?:boolean;
  saveIssue?:{kind:'space'|'permission'|'queue'|'write';outcome:string;code?:string};
  storageBackpressure?:boolean;
  historyGeneration?:string;lastTurnStartedAt?:string;summaryOnly?:boolean;historyBefore?:string|null;turnOffset?:number;totalTurns?:number;
  lastEventAt?:string;plans?:TaskPlan[];artifacts?:DeliveredFile[];
  id: string; remote?:{connectionId:string;path:string;environment?:RemoteEnvironment}; permission?:'default'|'full'; archivedAt?:string|null; providerId?:string; title: string; projectId: string | null; cwd: string; model: string; baseUrl: string;
  createdAt: string; updatedAt?: string; status: 'preparing' | 'running' | 'waiting' | 'stopping' | 'completed' | 'failed' | 'interrupted'; error: string;
  messages: { workspaceActivity?:WorkspaceActivity;taskEvent?:{source:string;appId?:string};historyItemKey?:string;historyPosition?:number;historyHiddenBefore?:number;historyDeferred?:boolean; historyTrace?:{anchorKey?:string;id:string;count:number;generation:string}; composerRequest?:{id:string;digest?:string}; attachments?:{name:string;path:string}[]; textPreview?:boolean;textVersion?:string;textChars?:number; userInputId?:string; inputSource?:'user'; inputDeliveryState?:'queued'|'delivered'|'failed'; agentRole?:'conversation'; inputRecord?:{requestId:string;state:'pending'|'answered';questions:{id:string;label:string;answer?:string}[]};formSubmissionId?:string; model?:string; skills?:SkillSnapshot[]; id: string; role: 'user' | 'assistant'; modelChange?:string|null; text: string; kind?: 'reasoning'; reasoningCleared?:boolean; reasoningFormat?: 'summary'|'text'; status?: string; timing?: TurnTiming; phase?: 'commentary' | 'final_answer'; turnKey?: string; order?: number }[];
  tools: { historyItemKey?:string;historyPosition?:number;historyHiddenBefore?:number;historyDeferred?:boolean; historyToolOrder?:number;historyCleared?:boolean; analysisTitle?:string; nativeLifecycle?:{status:string;at:string}[]; detailPreview?:boolean;detailVersion?:string;nativeActivity?:{type?:string;textPreview?:boolean;textVersion?:string;id:string;title:string;text:string;status:string}[]; nativeThreadId?:string; nativeIdentityError?:string; analysisAgent?:{id:string;name:string;avatar:number}; analysisTask?:string; analysisReads?:string[]; commandActions?: {type:'read'|'listFiles'|'search'|'unknown';name?:string;path?:string;query?:string}[]; id: string; type: string; label: string; status: string; detail: string; progress?:string; turnKey?: string; order?: number }[];
  retrying?:boolean;
  questions?:{id:string;blocking:boolean;questions:{id:string;header:string;question:string;isSecret?:boolean;options?:{label:string;description:string}[]|null}[]}[];
  approvals: { id: string; method: string; detail: string; progress?:string }[];
}
export type WorkspaceExpertChoice=({source:'workforce';expertRevision:number}|{source?:undefined})&{id:string;extensionId:string;projectId:string;revision:string}
export type WorkspaceInput={revision:string;projectId:string;intent?:string;skills:string[];installed?:MethodRef[]};
type TrialField={key:string;from:number;to:number;unit:string};
export type WorkspaceRouting={status:'matching'|'reviewing'|'matched'|'partial'|'none'|'fallback'|'unavailable'|'stopped';reason?:string;
 goal?:{status:'met'|'waiting'|'limit'|'stalled'|'missing'|'manual'|'review'|'paused'|'blocked'|'unclear'|'stale';round?:number;limit?:number;rows:{key:string;title:string;unit:string;op:string;target:number;value:number|null;initial:number|null;lost?:boolean;previous?:number|null;met:boolean;gap:number|null}[]};
 phase?:'peer'|'proposal';reused?:number;
 proposal?:{status:'presented'|'unavailable'|'suggested'|'disputed'|'missing';hypothesis?:string;change?:{baseline:string}&(TrialField|{changes:TrialField[]})};
 reviews?:{vote?:'support'|'object'|'insufficient';reads?:{id:string;title:string;status:'pending'|'returned'|'failed';reused?:boolean}[];feedback?:string;title:string;focus:string;status:'pending'|'done'|'failed';advice?:string}[]};
export type WorkspaceActivity={routing?:WorkspaceRouting;intent?:string;extensionId:string;version:string;skills:{name:string;label:string;origin?:'store'|'custom'|'extension';version?:string;source:'manual'|'auto'|'intent'}[];operations:{id:string;title:string;returned:number;failed:number}[]};
export interface Task {workspaceInput?:WorkspaceInput;workspaceExpert?:WorkspaceExpertChoice;attachments?:{name:string;path:string}[];employeeId?:string;employeeName?:string; conversationId?:string;revision?:number; selectedSkillIds?:string[]; archivedAt?:string|null; id: string; title: string; prompt: string; modelId: string; projectId: string | null; status: 'draft'; createdAt: string }
export type DockerEnvironment={kind:'docker';endpoint:string;daemonId:string;containerId:string;containerName:string;imageId:string;user:string|null;shell:'auto'|'bash'|'sh'};
export type RemoteEnvironment={kind:'host'}|DockerEnvironment;
export interface Project { environment?:RemoteEnvironment; type?:'local'|'ssh'|'extension';provider?:{extensionId:string;scope:string;externalProjectId:string};connectionId?:string; revision?:number; id: string; name: string; path: string; description?: string; createdAt: string }
export interface Workspace { revision?:number;settingsRevision?:number; tasks: Task[]; projects: Project[]; theme: Theme; layoutMode?: 'classic'|'activity'; fontScale?:number; language?: 'system'|'zh-CN'|'en' }
export interface WorkspaceChange {kind:'project'|'draft'|'settings';action:'put'|'delete'|'patch';id?:string;expectedRevision:number|null;value?:Project|Task|Partial<Pick<Workspace,'theme'|'language'|'fontScale'|'layoutMode'>>}
export interface Device { name: string; chip: string; memoryGB: number | null; freeMemoryGB: number | null; platform: string; arch: string; mode: 'desktop' | 'preview' }
export interface Capability { id: string; name: string; category: string; description: string; icon: 'folder' | 'pen' | 'research'; color: string; prompt: string; permissions: string[] }
declare global {
  interface Window {
    desktop?: {
      readonly platform?: string;
      computerUse?:import('./OfficeSession').ComputerUseAPI;
      storage?:{exportMigration?():Promise<void>;traceRetention?(days?:number):Promise<number>;traceReminders?(enabled?:boolean):Promise<boolean>;tracePreview?(projectId?:string|null):Promise<import('./TraceStorage').TracePreview>;traceStatus?(token?:string):Promise<import('./TraceStorage').TraceJob|null>;traceControl?(token:string,action:'pause'|'resume'):Promise<import('./TraceStorage').TraceJob>;cleanTrace?(token:string):Promise<import('./TraceStorage').TraceJob>;reasoningPreview():Promise<import('./ReasoningStorage').ReasoningPreview>;cleanReasoning(tokens:string[]):Promise<{bytes:number;skipped:number}>;snapshot():Promise<import('./StorageSettings').StorageSnapshot>;clean(input:import('./StorageSettings').Cleanup):Promise<{freed:number;skipped:number}>;open():Promise<string>};
      retrySave?(id:string):Promise<void>;
      updates?: {update():Promise<import('./Updates').UpdateState>;schedule(version:string):Promise<import('./Updates').UpdateState>;cancelSchedule():Promise<import('./Updates').UpdateState>;snapshot():Promise<import('./Updates').UpdateState>;check():Promise<import('./Updates').UpdateState>;download():Promise<import('./Updates').UpdateState>;cancel():Promise<import('./Updates').UpdateState>;restart(version:string):Promise<import('./Updates').UpdateState>;preferences(input:{autoCheck?:boolean;autoDownload?:boolean}):Promise<import('./Updates').UpdateState>;onChanged(listener:(state:import('./Updates').UpdateState)=>void):()=>void};
      workforce?:import('./workforce-types').WorkforceAPI;
      growth?:{status():Promise<{policy:{enabled:number;dailyLimit:number};counts:{state:string;count:number}[]}>;jobs():Promise<{id:string;state:string;employeeId:string;domainId:string;error?:string}[]>;policy(input:{enabled:boolean;dailyLimit:number}):Promise<unknown>;dismiss(input:{id:string}):Promise<void>};
      investigation?:import('./Investigation').InvestigationAPI;
      expertChat?:import('./expert-chat-types').ExpertChatAPI;
      spaces?:import('./workforce-types').SpaceAPI;
      store?:StoreAPI;
      creation?:import('./CreationGuide').CreationAPI;
      inputs?: {
        list(input:{runId:string}):Promise<{policy:{paused:boolean;generation:number};deliveries:InputDelivery[];requests:PersistentInputRequest[]}>;
        append(input:{runId:string;clientMutationId:string;text:string;attachments?:{name:string;path:string}[]}):Promise<InputDelivery>;
        action(input:{action:'resume';runId:string;clientMutationId:string;expectedPolicyGeneration:number;deliveryIds:string[]}):Promise<{paused:boolean;generation:number}|import('./input-action-result').InputActionError>;
        action(input:{action:'reconcile';runId:string;deliveryId:string}):Promise<InputDelivery|import('./input-action-result').InputActionError>;
        action(input:{action:'cancel';runId:string;requestId:string;expectedRevision:number;clientMutationId:string}|{action:'acceptProposal'|'rejectProposal';runId:string;requestId:string;expectedRevision:number;clientMutationId:string;proposalId:string;resume?:{expectedPolicyGeneration:number}}|{action:'beginEdit';runId:string;requestId:string;expectedRevision:number;clientMutationId:string}|{action:'saveDraft';runId:string;requestId:string;expectedRevision:number;clientMutationId:string;values:Record<string,string|number|boolean>}|{action:'submit';runId:string;requestId:string;expectedRevision:number;clientMutationId:string;values:Record<string,string|number|boolean>;resume?:{expectedPolicyGeneration:number}}):Promise<PersistentInputRequest|import('./input-action-result').InputActionError>;
        onChanged(listener:(event:{runId:string})=>void):()=>void;
      };
      taskApps?: {
        onContextChanged(listener:(value:{sessionId:string;context:unknown})=>void):()=>void;
        open(input:{runId:string;appId:string}):Promise<{sessionId:string;url:string;mode?:'original'|'snapshot'|'restored';surface?:unknown[]}>;
        close(input:{sessionId:string}):Promise<void>;
        rpc(input:{sessionId:string;message:unknown}):Promise<any>;
        onClosed(listener:(value:{sessionId:string})=>void):()=>void;
      };
      enterprise?: import('./EnterpriseAccount').EnterpriseBridge;
      authentication?: {sessions():Promise<{id:string;extensionName:string;account:{name:string};expiresAt:number}[]>;disconnect(input:{id:string}):Promise<void>;connections(input?:{action?:'list'|'save'|'remove'|'default';expectedRevision?:number;value?:Partial<EnterpriseConnection>;id?:string|null}):Promise<ConnectionCatalog>;onChanged(listener:()=>void):()=>void};
      messages?: {
        execute(input:{messageId:string;actionId:string;expectedRevision:number}):Promise<{ok:boolean;error?:{code:string}}> ;
        list(input?:{source?:string;filter?:'all'|'unread'|'pending'}):Promise<{items:HostMessage[];unread:number}>;
        sources():Promise<MessageSource[]>;
        markRead(input:{id:string}):Promise<HostMessage>;
        dismiss(input:{id:string}):Promise<HostMessage>;
        bulk(input:{source?:string;filter?:'all'|'unread'|'pending';action:'read'|'clearRead'}):Promise<{count:number}>;
        setPreferences(input:{source:string;preferences:{receive:boolean;muted:boolean}}):Promise<{receive:boolean;muted:boolean}>;
        onChanged(listener:()=>void):()=>void;
      };
      newWindow?():Promise<boolean>;
      onOpenConversation?(listener:(ref:{kind:string;recordId:string;projectId:string})=>void):()=>void;
      extensionPage?:{
        workspace?(input:{extensionId:string;revision:string;action:'directory'|'home'|'create'|'open'|'browse'|'connect'|'compatibility';resource?:Partial<import('../packages/extension-sdk/contracts').WorkspaceConnectInput>&{file?:string};scope?:string;name?:string;requestId?:string;id?:string;preset?:string}):Promise<ProviderDirectory>;
        projectContext?(input:ContextRequest):Promise<ContextResult>;
        open(input:{extensionId:string;slotId:string;workspaceViewId?:string;workspaceTarget?:{projectId:string;activityId?:string;originId?:string}}):Promise<{pageInstanceId:string}>;
        layout(input:{slotId:string;bounds:{x:number;y:number;width:number;height:number};visible:boolean}):Promise<void>;
        close(input:{slotId:string}):Promise<void>;
        context(input:{projectId:string|null;locale:string;theme?:string}):Promise<void>;
        overlay(input:{key:string;enabled:boolean}):boolean;
        respond(input:{id:string;cancel?:boolean;remember?:boolean;projectId?:string;value?:string}):Promise<void>;
        onClosed(listener:(data:{slotId:string})=>void):()=>void;
        onInteraction(listener:(data:ExtensionInteractionRequest)=>void):()=>void;
        onInteractionClose(listener:(id:string)=>void):()=>void;
      };
      extensions?: {easyeda?(input:{action:'status'|'connect';generation:number}):Promise<EasyedaStatus>;easyeda?(input:{action:'verify';generation:number;port:number;windowId:string}):Promise<{document:string}>;connector?(input:{id:string;action:"status"|"saveSecret"|"test";generation:number;revision:number;query?:string}):Promise<{saved?:boolean;count?:number}>;automation?(input:{id:string;action?:'get'|'policy'|'retry'|'discard'|'deleteJob'|'retryJob'|'cleanupJobs';policy?:AutomationPolicy;eventId?:string;jobId?:string}):Promise<AutomationState>;details?(id:string):Promise<{readme:string;publisher:string;size:number|null}>;configuration(input:{id:string;action?:'get'|'save'|'reset';generation?:number;expectedRevision?:number;value?:unknown}):Promise<ExtensionConfiguration>;resetConfirmations(input:{id:string}):Promise<ExtensionSnapshot>;development(input:{id:string;url:string}):Promise<boolean>;onChanged?(listener:()=>void):()=>void;activate(id:string):Promise<ExtensionSnapshot>;list():Promise<ExtensionSnapshot>;install(input?:{development?:boolean}):Promise<ExtensionSnapshot>;rollback(input:{id:string;digest:string}):Promise<ExtensionSnapshot>;grants(input:{id:string;revoke?:boolean;projectId?:string;capabilities?:string[]}):Promise<ExtensionSnapshot>;enable(input:{id:string;enabled:boolean}):Promise<ExtensionSnapshot>;remove(id:string):Promise<ExtensionSnapshot>;command(id:string):Promise<{extensionId:string;viewId:string;when?:string;visible?:boolean}>};
      skills?: SkillsAPI;
      ssh?:import('./SshProjectFields').SshAPI;
      terminal?: import('./TerminalPanel').TerminalAPI;
      projectFiles?: ProjectFilesAPI;
      readAttachmentImage?(input:{path:string;thumbnail?:boolean}):Promise<{dataUrl:string}>;
      readAttachmentSpreadsheet?(input:{path:string}):Promise<Extract<OfficePreview,{kind:'spreadsheet'}>>;
      readAttachmentPdf?(input:{path:string}):Promise<{data:Uint8Array}|{error:string}>;
      importAttachments?(files:File[]): Promise<{name:string;path:string}[]>;
      selectAttachments(kind?:'file'|'folder'): Promise<{name:string;path:string}[]>;
      getAppInfo?(): Promise<AppInfo>;
      copyText(text: string): Promise<void>;
      openLink(url: string): Promise<void>;
      getProvider(id?:string): Promise<ProviderConfig>;
      listProviders(): Promise<ProviderCatalog>;
      setDefaultProvider(id:string): Promise<ProviderCatalog>;
      onProvidersChanged?(listener:()=>void):()=>void;
      providerRemovalImpact?(id:string):Promise<{replacementId:string|null;tasks:number;projects:number}>;
      removeProvider(id:string,replacementId?:string|null): Promise<ProviderCatalog>;
      saveProvider(input: ProviderInput): Promise<ProviderConfig>;
      testProvider(id?:string): Promise<{ message: string;capability?:{model:string;protocol:'chat'|'responses';mode:'schema'|'json'|'prompt';streaming:boolean;verifiedAt:number} }>;
      editRun(input: {id: string; title?: string; projectId?: string | null; remove?: boolean; archived?:boolean}): Promise<AgentRun[]>;
      createProjectWorktree?(id:string):Promise<string>;
      openProject(id: string): Promise<void>;
      getRunRequestState?(input:{id:string}):Promise<{id:string;status:string;approval:boolean;input:boolean}>;
      getMessageText?(input:{id:string;messageId:string;offset?:number;limit?:number}):Promise<{text:string;offset:number;total:number;version:string}>;
      copyRunMessages?(input:{id:string;messageIds:string[]}):Promise<void>;
      getToolText?(input:{id:string;toolId:string;activityId?:string;offset?:number;limit?:number}):Promise<{text:string;offset:number;total:number;version:string}>;
      setRunDetails?(ids:string[]):void;
      getRunSnapshot?(input:{id:string}):Promise<unknown>;
      getHistoryTraces?(input:{anchorKey?:string;id:string;turnId:string;generation:string;cursor?:[number,string,number,string]}):Promise<{messages:AgentRun['messages'];tools:AgentRun['tools'];cursor:[number,string,number,string]|null}>;
      getRunPage?(input:{id:string;before?:string;limit?:number}):Promise<AgentRun>;
      exportRunDiagnostics?(input:{id:string;language:string}):Promise<{saved:boolean}|null>;
      touchSearchItem?(input:{kind:string;id:string}):Promise<void>;
      searchWorkspace?(input:{query:string;kind:string;cursor?:string}):Promise<{items:SearchResult[];total:number;next:string|null}>;
      listRuns(): Promise<AgentRun[]>;
      composerSendStatus?(input:{clientMutationId:string;runId?:string;kind:'start'|'append'|'discussion'}):Promise<{state:'pending'|'accepted'|'absent';runId?:string;discussionId?:string;deliveryState?:string}>;
      startRun(input: { workspaceRouting?:'semantic'|'off';workspaceInput?:WorkspaceInput;workspaceExpert?:WorkspaceExpertChoice|null; followDefaultProvider?:boolean;clientMutationId?:string; employeeId?:string; draftId?:string;draftRevision?:number; selectedSkillIds?:string[]; permission?:'default'|'full'; attachments?:{name:string;path:string}[]; confirmedProviderBaseUrl?:string;confirmProviderChange?:boolean; providerId?:string; model?:string; prompt: string; projectId?: string | null; runId?: string }): Promise<AgentRun>;
      downloadArtifact(input:{runId:string;path:string}):Promise<void>;
      accessArtifact(input:{runId:string;id:string;preview?:boolean}):Promise<(DeliveredFile&{text:string})|null>;
      artifactAvailability(input:{runId:string;ids:string[]}):Promise<Record<string,'available'|'missing'|'unavailable'>>;
      switchRunModel?(input:{runId:string;providerId:string;model:string;confirmedProviderBaseUrl?:string;confirmProviderChange?:boolean}):Promise<ModelChange>;
      switchRunPermission?(input:{runId:string;permission:'default'|'full';confirmed?:boolean}):Promise<PermissionChange>;
      stopRun(id: string): Promise<void>;
      answerRun(input:{runId:string;requestId:string;answers:Record<string,string>}):Promise<void>;
      approveRun(input: { runId: string; approvalId: string; decision: 'accept' | 'decline'; remember?:boolean }): Promise<void>;
      onRunEvent?(callback:(event:unknown)=>void):()=>void;
      onRun(callback: (run: AgentRun) => void): () => void;
      openWindowMenu?(): Promise<void>;
      setWindowChrome?(input:{color:string;symbolColor:string}): Promise<void>;
      getDevice(): Promise<Device>;
      readWorkspace(): Promise<Workspace>;
      saveWorkspace(state: Workspace): Promise<void>;
      patchWorkspace?(input:{changes:WorkspaceChange[];projectOrder?:{expected:string[];ids:string[]}}):Promise<Workspace>;
      onWorkspace?(callback:(state:Workspace)=>void):()=>void;
      selectFolder(): Promise<{ name: string; path: string } | null>;
      onCommand(callback: (command: string) => void): () => void;
    };
  }
}

export interface FileContext {projectId?:string;runId?:string;artifactId?:string}
export interface FileEntry {name:string;path:string;directory:boolean}
export interface FileListing {entries:FileEntry[];truncated:boolean}
export interface FilePreview {path:string;name:string;size:number;version:string;kind:'markdown'|'html'|'image'|'pdf'|'code'|'spreadsheet'|'presentation'|'unsupported';text?:string;truncated:boolean;reason?:string;unchanged?:false}
export interface FileApplication {id:string;name:string;icon?:string;isDefault?:boolean;applicationId?:string;recommended?:boolean}
export type OfficePreview = {version:string;asset:string}&({kind:'spreadsheet';sheets:{name:string;rows:string[][];columns:number;truncated:boolean}[];truncated:boolean}|{kind:'presentation';slides:{number:number;notes:string}[];legacy?:boolean});
export type FileActionTarget = FileContext & {path:string;deliveryReference?:boolean};
export interface ProjectFilesAPI {
 office(input:FileContext&{path:string;version?:string}):Promise<OfficePreview>;
 context(input:FileContext):Promise<{root:string;baseUrl:string;artifactPath?:string}>;
 list(input:FileContext&{path:string;hidden:boolean}):Promise<FileListing>;
 search(input:FileContext&{query:string;hidden:boolean}):Promise<FileListing>;
 read(input:FileActionTarget&{version?:string}):Promise<FilePreview|{unchanged:true;version:string}>;
 apps(input:FileActionTarget):Promise<FileApplication[]>;
 open(input:FileActionTarget&{application?:string;action?:'reveal'|'saveAs'}):Promise<FileApplication|null>;
}

export interface ExtensionManifest {icon?:{light:string;dark:string};id:string;name:string;version:string;apiVersion:'1';description?:string;contributes:{views?:{id:string;title:string;body:string}[];commands?:{id:string;title:string;viewId:string;when?:string;visible?:boolean}[]}}
export type ContextRequest={extensionId:string;revision:string;action:'status'|'directory'|'link'|'unlink'|'open';projectId?:string;runId?:string;inspect?:boolean;bindingVersion?:string;targetProject?:string};
export type ProjectResource={id:string;name:string;choice:string};
export type ContextResult={
 hidden?:boolean;resources?:ProjectResource[];links?:{projectId:string;resourceId:string|null}[];
 state?:'ready'|'idle'|'warning'|'error';status?:string;summary?:string;secondary?:string;help?:string;notice?:string;
 current?:string;currentName?:string;history?:boolean;linked?:boolean;bindingVersion?:string;
 details?:[string,string][];activity?:{name:string;status:string;time:number}[];activityNote?:string;
};
export type WorkspaceMatch={id:string;status:'unknown'|'undeclared'|'missing'|'not-ready'|'degraded'|'compatible';denied:string[];missing:string[];optionalMissing:string[];bindings:{id:string;operation:string}[]};
export type ProviderDirectory=Omit<import('../packages/extension-sdk/contracts').WorkspaceDirectory,'projects'>&{
 listing?:import('../packages/extension-sdk/contracts').WorkspaceListing;
 compatibility?:{projectName?:string;declared?:string[];alternatives?:{name:string;ids:string[]}[];projectId:string;revision:string;available?:string[];experts:(WorkspaceMatch&{revision:number;title:string;description:string;skillLabels?:string[];templateId?:string;skillNames?:string[];skillIds?:(string|null)[];modelChoice?:{providerId:string;model:string}})[];bundled:WorkspaceMatch[]};
 projects:{id:string;hostId:string;name:string;accessLabel?:string;availableCapabilities?:string[];description?:string;preset?:string;group?:string;pageTitle?:string;hideResources?:boolean}[];opened?:string;home?:import('../packages/extension-sdk/contracts').WorkspaceProjectHome
};
export interface ExtensionSnapshot {capabilities:Record<string,number>;diagnostics?:string[];installed:{manifest:ExtensionManifest;generation?:number;enabled:boolean;sourceMode?:string;operations?:{id:string;title:string;description?:string}[];capabilityTitles?:Record<string,string>;pageOnlyWorkspace?:boolean;workspace?:import('../packages/extension-sdk/contracts').WorkspaceContribution;projectContext?:{title:string;resource:string;activity:string;page:string};home?:{title:string;when?:string;available?:boolean};hasConfiguration?:boolean;hasBackend?:boolean;runtime?:{state:string;diagnostic?:string|null;activeCalls:number;queuedCalls:number};kind?:"legacy"|"package";trusted?:boolean;active?:string;diagnostic?:string;grants?:{capability:string;resource:string}[];revisions?:{digest:string;version:string}[];permissions?:{capability:string;scope:string}[]}[]}

export interface ExtensionInteractionRequest {id:string;fields?:{label:string;unit:string;value:number|string}[];extensionName:string;extensionId:string;kind:string;capabilities:string[];description?:string;caller?:string;impact?:string[];input?:unknown;allowRemember?:boolean;title?:string;key?:string;project?:string;projects?:{id:string;name:string;description:string}[]}

export interface SearchResult {id:string;kind:'task'|'project'|'extension'|'skill';title:string;snippet:string;date?:string;projectId?:string|null;draft?:boolean}

// Host UI transport only; extension SDK uses a separate restricted projection.
export interface HostMessage {taskTarget?:{runId:string;projectId:string;extensionId:string;eventId:string;appId?:string};id:string;eventKey:string;source?:string;title:string;body:string;category:'notice'|'actionRequired';severity:'info'|'warning'|'error';businessType:string|null;businessState:'pending'|'resolved'|null;validity:'active'|'expired'|'withdrawn';revision:number;receivedAt:number;updatedAt:number;expiresAt:number|null;readAt:number|null;dismissedAt:number|null;executions?:{id:string;actionId:string;effect?:'read'|'write';state:'prepared'|'dispatching'|'accepted'|'completed'|'failed'|'unknown'|'notExecuted'}[];actions:{id:string;label:string;commandId:string;effect?:'read'|'write';arguments?:unknown}[]}
export interface MessageSource {id:string;name:string;installed:boolean;enabled?:boolean;preferences:{receive:boolean;muted:boolean}}

export interface EnterpriseConnection {id:string;name:string;issuer:string;clientId:string;tenant:string}
export interface ConnectionCatalog {revision:number;defaultId:string|null;connections:EnterpriseConnection[]}

export interface ConfigurationSchema {type:string;description?:string;properties?:Record<string,ConfigurationSchema>;required?:string[];enum?:Array<string|number|boolean|null>;minimum?:number;maximum?:number;minLength?:number;maxLength?:number}
export interface ExtensionConfiguration {connectorSettings?:{originField:string;credentialPrefix:string;testOperation:string};schema:ConfigurationSchema;value:Record<string,unknown>;revision:number;generation:number}

export type ManagedRepairStatus = 'queued'|'executing'|'finished'|'conflict'|'failed'|'reviewRequired'|'reviewed';
export interface InputDelivery {repairStatus?:ManagedRepairStatus;id:string;runId:string;text:string;source?:'user'|'inputRequest';flowId?:string;requestId?:string;state:'queued'|'dispatching'|'delivered'|'failed'|'unknown';held?:boolean;error?:string;target?:{threadId?:string;turnId?:string;turnKey?:string;mode?:'start'|'steer'}}
export interface PersistentInputRequest {
 id:string;runId:string;conversationId:string;projectId:string|null;originKey:string;
 state:'pending'|'answered'|'cancelled'|'superseded'|'expired';revision:number;
 reason:string;template:InputRequestTemplate;draft:Record<string,string|number|boolean>;draftTouched:boolean;
 turnKey?:string;order?:number;locale:string;createdAt:string;updatedAt:string;sourceInvalid?:boolean;deliveryId?:string;
 proposal?:{id:string;kind:'replacement';record:Pick<PersistentInputRequest,'template'|'draft'|'reason'|'originKey'>;baseRevision:number}|{id:string;kind:'messageResolution';answer:NonNullable<PersistentInputRequest['answer']>};
 replacesId?:string;replacedById?:string;
 answer?:{sourceMessages?:{id:string;text:string;sequence:number}[];id:string;requestId:string;requestRevision:number;source:'form'|'userMessage';values:Record<string,string|number|boolean>;displayLabels:Record<string,string>;locale:string;createdAt:string};
}

export interface InputRequestTemplate {version:1;id:string;title:string;description?:string;steps:{id:string;title:string;fields:import('./FormFields').FormFieldDefinition[]}[];submit:{kind:'chat';label:string}}
