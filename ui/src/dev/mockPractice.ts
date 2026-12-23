/** Practice in the Agent panel for the browser: the events the core's test wrote down. */
import { emit } from '@tauri-apps/api/event';
import type { AgentEvent, AgentPoint, Answer, Ask } from '../ipc/agent';
import type { LessonProgress } from '../ipc/lessons';
import course from './course.json';
import { refuse } from './mockFiles';

type Goal = 'write' | 'mode' | 'accept' | 'refuse' | 'without' | 'answer' | 'undo' | 'stop';

/** How far a run is. `miss`: nothing was done, and this says why. */
export type Advance = (run: string, miss: string | null) => LessonProgress;

interface Practice {
  id: number;
  run: string;
  step: number;
  /** Counts what is played; a new one ends the one before. */
  turn: number;
  ask: { ask: Ask; answer: (answer: Answer) => void } | null;
  points: AgentPoint[];
  advance: Advance;
}

let now: Practice | null = null;
let nextId = 1 << 30;
let asked = 0;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const lessonOf = (run: string) => course.lessons.find((l) => l.id === run.replace(/-\d+$/, ''));
const goalOf = (run: string, step: number) =>
  (lessonOf(run)?.goals[step] ?? undefined) as Goal | undefined;
const PLAYED: readonly (Goal | undefined)[] = ['accept', 'refuse', 'without', 'answer', 'stop'];

/** Where a lesson goes on: at the message that the agent answers. */
export function resumeAt(id: string, done: number): number {
  let at = done;
  while (at > 0 && PLAYED.includes(goalOf(`${id}-0`, at))) at--;
  return at;
}

const right = (goal: Goal | undefined, answer: Answer): boolean => {
  switch (goal) {
    case 'accept':
      return answer.type === 'allow' && answer.parts === null;
    case 'without':
      return answer.type === 'allow' && answer.parts?.length === 2;
    case 'answer':
      return answer.type === 'answers';
    default:
      return answer.type === 'deny';
  }
};

const send = (p: Practice, event: AgentEvent): void =>
  void emit('agent-update', { session: p.id, event });

/** The step is done: shows that. */
function reach(p: Practice): void {
  p.step++;
  void emit('lesson-progress', p.advance(p.run, null));
}

async function play(p: Practice): Promise<void> {
  const turn = ++p.turn;
  const gone = (): boolean => now !== p || p.turn !== turn;
  const lesson = lessonOf(p.run);
  while (PLAYED.includes(goalOf(p.run, p.step))) {
    const goal = goalOf(p.run, p.step);
    const otherwise = lesson?.otherwise[p.step] ?? '';
    let tool: AgentEvent | null = null;
    let over = false;
    for (const event of (lesson?.events[p.step] ?? []) as AgentEvent[]) {
      if (gone()) return;
      // A stop comes from the learner.
      if (event.type === 'turnDone' && goal === 'stop') return;
      if (event.type === 'tool') tool = event;
      if (event.type === 'undo' && event.point !== null) {
        const number = p.points.length + 1;
        p.points.push({ number, title: 'page.html', at: Date.now() });
        send(p, { ...event, point: number });
      } else if (event.type === 'ask') {
        let { ask } = event;
        for (;;) {
          ask = { ...ask, id: `practice-ask-${String(++asked)}` };
          send(p, { type: 'ask', ask });
          const shown = ask;
          const answer = await new Promise<Answer>((resolve) => {
            p.ask = { ask: shown, answer: resolve };
          });
          if (gone()) return;
          const fits = right(goal, answer);
          const id = ask.toolUse;
          send(p, { type: 'toolDone', id, ok: fits && goal !== 'refuse', output: '', cut: false });
          if (fits) break;
          void emit('lesson-progress', p.advance(p.run, otherwise));
          await pause(60);
          if (tool?.type === 'tool') {
            const again = `${ask.toolUse}-again`;
            tool = { ...tool, id: again };
            send(p, tool);
            ask = { ...ask, toolUse: again };
          }
        }
        reach(p);
        over = true;
      } else {
        send(p, event);
        await pause(15);
      }
    }
    if (!over) return;
  }
}

/** Starts a run's practice session, in place of the last one. */
export function startPractice(run: string, step: number, advance: Advance): number {
  now = { id: nextId++, run, step, turn: 0, ask: null, points: [], advance };
  return now.id;
}

/** The lesson went on by itself: a step was read, or a page opened. */
export function practiceAt(run: string, step: number): void {
  if (now?.run === run) now.step = step;
}

export const isPractice = (session: unknown): boolean =>
  typeof session === 'number' && session >= 1 << 30;

/** Answers the `agent_*` commands of a practice session. */
export function mockPractice(cmd: string, a: Record<string, unknown>): unknown {
  const p = now;
  if (!p || p.id !== a.session) return refuse('agent_ended', 'The session has ended.');
  const goal = goalOf(p.run, p.step);
  switch (cmd) {
    case 'agent_send':
      if (goal === 'write') reach(p);
      else if (!PLAYED.includes(goal)) {
        const text = 'This is practice, so I only have prepared answers, and none for that.';
        send(p, { type: 'note', text });
        send(p, { type: 'turnDone', outcome: 'done', message: null, tokens: 0, cost: 0 });
        return null;
      }
      if (p.ask) return null;
      void play(p);
      return null;
    case 'agent_answer': {
      const { ask } = p;
      if (ask?.ask.id !== a.ask) return refuse('agent_question', 'That isn’t open any more.');
      p.ask = null;
      ask?.answer(a.answer as Answer);
      return null;
    }
    case 'agent_stop':
      p.turn++;
      p.ask = null;
      send(p, { type: 'turnDone', outcome: 'stopped', message: null, tokens: 0, cost: 0 });
      if (goal === 'stop') reach(p);
      return null;
    case 'agent_set_mode':
      if (goal === 'mode' && a.mode === 'plan') reach(p);
      return null;
    case 'agent_points':
      return [...p.points];
    case 'agent_compare':
      return [{ path: 'page.html', change: 'reverted' }];
    case 'agent_restore':
      if (goal === 'undo') reach(p);
      return p.points.length;
    case 'agent_close':
      now = null;
      return null;
    default:
      return null;
  }
}
