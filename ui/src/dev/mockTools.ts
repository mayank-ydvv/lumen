/** Project scripts and Docker for the mock core. */
import type { Container, ContainerAction, DockerList, ProjectFile } from '../ipc/tools';

const script = (command: string, about: string) => ({
  name: command.split(' ').pop() ?? command,
  about,
  command,
});

const FILES: ProjectFile[] = [
  {
    file: '/Users/you/projects/lumen/package.json',
    tool: 'pnpm',
    leftOut: 1,
    scripts: [
      script('pnpm install', 'Gets the packages this project needs'),
      script('pnpm run dev', 'vite --port 1420 --strictPort'),
      script('pnpm run test', 'vitest run'),
      script('pnpm run clean', 'rm -rf dist node_modules/.cache'),
    ],
  },
  {
    file: '/Users/you/projects/lumen/Cargo.toml',
    tool: 'cargo',
    leftOut: 0,
    scripts: [
      script('cargo build', 'Compiles the project'),
      script('cargo test', 'Runs the tests'),
    ],
  },
];

function container(id: string, name: string, image: string, ports: string): Container {
  const short = id.repeat(12);
  return {
    id: id.repeat(64),
    name,
    image,
    state: 'running',
    status: 'Up 3 hours',
    ports,
    project: 'shop',
    shell: `docker exec -it ${short} sh`,
    follow: `docker logs --tail 100 -f ${short}`,
  };
}

function set(c: Container, on: boolean): void {
  c.state = on ? 'running' : 'exited';
  c.status = on ? 'Up 1 second' : 'Exited (0) 1 second ago';
  c.shell = on ? `docker exec -it ${c.id.slice(0, 12)} sh` : null;
}

const docker: DockerList = {
  containers: [
    container('a', 'shop-web-1', 'shop-web', '0.0.0.0:8080->80/tcp'),
    container('b', 'shop-postgres-1', 'postgres:16', '0.0.0.0:5432->5432/tcp'),
    container('c', 'shop-worker-1', 'shop-worker', ''),
  ],
  images: [
    { id: 'a1', name: 'shop-web', tag: 'latest', size: '92.2MB', age: '2 days ago' },
    { id: 'b1', name: 'postgres', tag: '16', size: '451MB', age: '3 weeks ago' },
  ],
};
docker.containers.slice(2).forEach((c) => {
  set(c, false);
});

const LOG = Array.from(
  { length: 1500 },
  (_, i) => `172.18.0.1 "GET /item/${String(i)} HTTP/1.1" 200`,
).join('\n');

export function mockTools(cmd: string, args: Record<string, unknown>): unknown {
  if (cmd === 'scripts_list') return FILES;
  const kind = localStorage.getItem('lumen-mock:docker');
  if (kind === 'down') {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
    throw {
      code: 'docker_down',
      message: 'Docker isn’t running. Start Docker Desktop, or what you use instead of it.',
    };
  }
  const found = docker.containers.find((c) => c.id === args.id);
  switch (cmd) {
    case 'docker_list':
      return structuredClone(docker);
    case 'docker_log':
      return { text: `${LOG}\n`, cut: false };
    default:
      if (found?.name === 'shop-worker-1') {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- what the core sends
        throw { code: 'docker_refused', message: 'Error: port is already allocated' };
      }
      if (found) set(found, (args.action as ContainerAction) !== 'stop');
      return null;
  }
}
