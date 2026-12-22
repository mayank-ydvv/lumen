/** AI help. The core writes the text, sends it, and refuses both while AI is off. */
import {
  commands,
  type AiAnswer,
  type AiKeyStatus,
  type AiPreview,
  type AiProvider,
  type AiQuestion_Deserialize as AiQuestion,
  type ClaudeModel,
} from './bindings';

export type { AiAnswer, AiKeyStatus, AiPreview, AiProvider, AiQuestion, ClaudeModel };

/** The exact text that would be sent. Sends nothing. */
export const aiPrepare = (pane: number, shell: string, question: AiQuestion): Promise<AiPreview> =>
  commands.aiPrepare(pane, shell, question);
/** Sends a prepared question; it can be sent once. */
export const aiSend = (id: number): Promise<AiAnswer> => commands.aiSend(id);
/** Stops the request, or forgets the prepared question. */
export const aiCancel = (id: number): Promise<void> => commands.aiCancel(id);
export const aiKeyStatus = (): Promise<AiKeyStatus> => commands.aiKeyStatus();
/** Saves the key in the OS keychain; `null` forgets it. It can't be read back. */
export const aiKeySet = (key: string | null): Promise<null> => commands.aiKeySet(key);
export const aiOllamaModels = (): Promise<string[]> => commands.aiOllamaModels();
