/** AI help. The core writes the text, sends it, and refuses both while AI is off. */
import {
  commands,
  type AiAnswer,
  type AiKeyGuess,
  type AiKeySaved,
  type AiKeyStatus,
  type AiPreview,
  type AiProvider,
  type AiQuestion_Deserialize as AiQuestion,
  type ClaudeModel,
} from './bindings';

export type {
  AiAnswer,
  AiKeyGuess,
  AiKeySaved,
  AiKeyStatus,
  AiPreview,
  AiProvider,
  AiQuestion,
  ClaudeModel,
};

/** The exact text that would be sent. Sends nothing. */
export const aiPrepare = (pane: number, shell: string, question: AiQuestion): Promise<AiPreview> =>
  commands.aiPrepare(pane, shell, question);
/** Sends a prepared question; it can be sent once. */
export const aiSend = (id: number): Promise<AiAnswer> => commands.aiSend(id);
/** Stops the request, or forgets the prepared question. */
export const aiCancel = (id: number): Promise<void> => commands.aiCancel(id);
export const aiKeyStatus = (provider: AiProvider): Promise<AiKeyStatus> =>
  commands.aiKeyStatus(provider);
/** Whose key this is, by its look alone. Nothing is sent. */
export const aiKeyRecognise = (text: string): Promise<AiKeyGuess> => commands.aiKeyRecognise(text);
/** Checks a key with its company and saves it in the OS keychain. It can't be read back. */
export const aiKeySave = (text: string, provider: AiProvider | null): Promise<AiKeySaved> =>
  commands.aiKeySave(text, provider);
export const aiKeyRemove = (provider: AiProvider): Promise<null> => commands.aiKeyRemove(provider);
/** Asks the company which models the saved key may use. */
export const aiModels = (provider: AiProvider): Promise<string[]> => commands.aiModels(provider);
export const aiOllamaModels = (): Promise<string[]> => commands.aiOllamaModels();
