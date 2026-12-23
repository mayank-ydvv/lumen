/** Project scripts and Docker. The UI names a pane, a container and one of three actions. */
import {
  commands,
  type Container_Serialize as Container,
  type ContainerAction,
  type ContainerLog,
  type DockerList_Serialize as DockerList,
  type Image,
  type ProjectFile,
  type ProjectScript,
} from './bindings';

export type {
  Container,
  ContainerAction,
  ContainerLog,
  DockerList,
  Image,
  ProjectFile,
  ProjectScript,
};

export const scriptsList = (pane: number): Promise<ProjectFile[]> => commands.scriptsList(pane);
export const dockerList = (pane: number): Promise<DockerList> => commands.dockerList(pane);
export const dockerLog = (pane: number, id: string): Promise<ContainerLog> =>
  commands.dockerLog(pane, id);
export const dockerAct = async (
  pane: number,
  id: string,
  action: ContainerAction,
): Promise<void> => {
  await commands.dockerAct(pane, id, action);
};
