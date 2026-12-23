/** The Agent panel. The core finds and runs Claude Code; the UI only names a pane. */
import {
  commands,
  events,
  type AgentCheck_Serialize as AgentCheck,
  type AgentEvent_Serialize as AgentEvent,
  type AgentFile_Serialize as AgentFile,
  type AgentFileChange,
  type AgentFileSeen_Deserialize as AgentFileSeen,
  type AgentPoint,
  type AgentResume,
  type AgentTrust,
  type AgentUpdate_Serialize as AgentUpdate,
  type Answer_Deserialize as Answer,
  type Ask_Serialize as Ask,
  type Block_Serialize as Block,
  type Chunk,
  type Edit,
  type FileDiff,
  type Hit,
  type Kind,
  type Mode,
  type Model,
  type NamedServer_Serialize as NamedServer,
  type Pair,
  type Past,
  type PastEntry_Serialize as PastEntry,
  type Question,
  type RuleList,
  type Scope,
  type Server,
  type Span_Serialize as Span,
  type Todo,
  type ToolCard,
  type TrustItem,
} from './bindings';

export type {
  AgentCheck,
  AgentEvent,
  AgentFile,
  AgentFileChange,
  AgentFileSeen,
  AgentPoint,
  AgentResume,
  AgentTrust,
  AgentUpdate,
  Answer,
  Ask,
  Block,
  Chunk,
  Edit,
  FileDiff,
  Hit,
  Kind,
  Mode,
  Model,
  NamedServer,
  Pair,
  Past,
  PastEntry,
  Question,
  RuleList,
  Scope,
  Server,
  Span,
  Todo,
  ToolCard,
  TrustItem,
};
export type { Account } from './bindings';

/** Starts a lesson's practice session: prepared answers, no Claude Code. */
export const agentPractice = (run: string): Promise<number> => commands.agentPractice(run);
/** What a session in the pane's folder would mean. Starts none. */
export const agentCheck = (pane: number): Promise<AgentCheck> => commands.agentCheck(pane);
export const agentStart = (start: {
  pane: number;
  /** The folder the person saw; the core refuses if the pane has moved on. */
  folder: string;
  trust: AgentTrust;
  mode: Mode;
  resume: AgentResume | null;
}): Promise<number> =>
  commands.agentStart(start.pane, start.folder, start.trust, start.mode, null, start.resume);
export const agentSend = (session: number, text: string): Promise<null> =>
  commands.agentSend(session, text);
export const agentAnswer = (session: number, ask: string, answer: Answer): Promise<null> =>
  commands.agentAnswer(session, ask, answer);
export const agentStop = (session: number): Promise<null> => commands.agentStop(session);
export const agentSetMode = (session: number, mode: Mode): Promise<null> =>
  commands.agentSetMode(session, mode);
export const agentSetModel = (session: number, model: string): Promise<null> =>
  commands.agentSetModel(session, model);
export const agentClose = (session: number): Promise<null> => commands.agentClose(session);
/** The whole output of a tool use, while the core still has it. */
export const agentOutput = (session: number, tool: string): Promise<string | null> =>
  commands.agentOutput(session, tool);
export const agentPoints = (session: number): Promise<AgentPoint[]> =>
  commands.agentPoints(session);
/** What going back would change. Changes nothing. */
export const agentCompare = (session: number, point: number): Promise<AgentFileChange[]> =>
  commands.agentCompare(session, point);
/** Goes back; gives the number of the undo point made just before. */
export const agentRestore = (session: number, point: number): Promise<number> =>
  commands.agentRestore(session, point);
/** Earlier conversations in the pane's folder, newest first. */
export const agentPast = (pane: number): Promise<Past[]> => commands.agentPast(pane);
/** A new search ends the one before; an empty one only does that. */
export const agentPastSearch = (pane: number, query: string): Promise<Hit[]> =>
  commands.agentPastSearch(pane, query);
export const agentPastRead = (pane: number, conversation: string): Promise<PastEntry[]> =>
  commands.agentPastRead(pane, conversation);
/** One of Claude Code's own files, for a session in the pane's folder. */
export const agentFile = (pane: number, kind: Kind, scope: Scope): Promise<AgentFile> =>
  commands.agentFile(pane, kind, scope);
/** Refused if the file isn't the one that was seen any more. */
export const agentFileSave = (
  pane: number,
  seen: AgentFileSeen,
  text: string,
): Promise<AgentFile> => commands.agentFileSave(pane, seen, text);
export const agentFileEdit = (pane: number, seen: AgentFileSeen, edit: Edit): Promise<AgentFile> =>
  commands.agentFileEdit(pane, seen, edit);
export const agentMarkdown = (text: string): Promise<Block[]> => commands.agentMarkdown(text);
export const onAgentUpdate = (cb: (update: AgentUpdate) => void): Promise<() => void> =>
  events.agentUpdate.listen((event) => {
    cb(event.payload);
  });
