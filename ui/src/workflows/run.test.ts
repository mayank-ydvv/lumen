import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockState } from '../blocks/blockModel';
import { WorkflowRun, type RunPort } from './run';

/** A pane whose commands end when the test says so. */
function pane() {
  const blocks: { state: BlockState; exit: number | null }[] = [];
  const ran: string[] = [];
  const p = { prompt: 1, idle: true, accepts: true };
  const port: RunPort = {
    prompt: () => p.prompt,
    lastBlock: () => blocks.length,
    since: (id) => blocks.slice(id).map((b) => b.state),
    exit: () => blocks.at(-1)?.exit ?? null,
    idle: () => p.idle,
    run: (command) => {
      if (!p.accepts) return false;
      ran.push(command);
      p.idle = false;
      blocks.push({ state: 'running', exit: null });
      return true;
    },
  };
  /** The running command ends and a new prompt appears. */
  const end = (run: WorkflowRun, exit: number) => {
    blocks[blocks.length - 1] = { state: exit === 0 ? 'ok' : 'failed', exit };
    run.changed();
    p.prompt++;
    p.idle = true;
    run.changed();
    vi.runAllTimers();
  };
  return { p, port, ran, blocks, end };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('WorkflowRun', () => {
  it('sends each step only after the one before it succeeded', () => {
    const { port, ran, end } = pane();
    const run = new WorkflowRun('w', ['a', 'b'], port);
    run.start();
    vi.runAllTimers();
    expect(ran).toEqual(['a']);
    end(run, 0);
    expect(ran).toEqual(['a', 'b']);
    end(run, 0);
    expect(run.snapshot()).toEqual({ step: 1, state: 'done', note: null });
  });

  it('waits when the danger shield’s question was answered with no', () => {
    const { port, ran } = pane();
    let refuse: () => void = () => undefined;
    const asking: RunPort = {
      ...port,
      run: (_, refused) => {
        refuse = refused;
        return true;
      },
    };
    const run = new WorkflowRun('w', ['a', 'b'], asking);
    run.start();
    refuse();
    expect(run.snapshot()).toEqual({ step: 0, state: 'paused', note: 'You stopped this step.' });
    asking.run = (command, refused) => port.run(command, refused);
    run.resume();
    vi.runAllTimers();
    expect(ran).toEqual(['a']);
  });

  it('stops at a failure and can try that step again', () => {
    const { port, ran, end } = pane();
    const run = new WorkflowRun('w', ['a', 'b'], port);
    run.start();
    end(run, 2);
    expect(run.snapshot()).toMatchObject({ step: 0, state: 'failed' });
    expect(run.snapshot().note).toContain('exit 2');
    expect(ran).toEqual(['a']);
    run.resume();
    vi.runAllTimers();
    end(run, 0);
    expect(ran).toEqual(['a', 'a', 'b']);
  });

  it('waits when the user types, even while a step runs, until told to go on', () => {
    const { port, ran, end } = pane();
    const run = new WorkflowRun('w', ['a', 'b'], port);
    run.start();
    run.typed();
    end(run, 0);
    expect(run.snapshot()).toMatchObject({ step: 1, state: 'paused' });
    expect(ran).toEqual(['a']);
    run.resume();
    vi.runAllTimers();
    expect(ran).toEqual(['a', 'b']);
  });

  it('types nothing over text at the prompt', () => {
    const { p, port, ran, end } = pane();
    const run = new WorkflowRun('w', ['a', 'b'], port);
    run.start();
    const text = vi.spyOn(port, 'idle').mockReturnValue(false);
    end(run, 0);
    expect(run.snapshot().state).toBe('paused');
    text.mockRestore();
    p.idle = true;
    expect(ran).toEqual(['a']);
  });

  it('stops when the shell ran nothing, took nothing, or ended', () => {
    const one = pane();
    const run = new WorkflowRun('w', ['a', 'b'], one.port);
    run.start();
    one.blocks.pop(); // a syntax error: a new prompt without a command
    one.p.prompt++;
    run.changed();
    expect(run.snapshot().state).toBe('failed');

    const two = pane();
    two.p.accepts = false;
    const refused = new WorkflowRun('w', ['a\nb'], two.port);
    refused.start();
    expect(refused.snapshot().state).toBe('failed');

    const three = pane();
    const dead = new WorkflowRun('w', ['a', 'b'], three.port);
    dead.start();
    dead.ended();
    three.end(dead, 0);
    expect(dead.snapshot().state).toBe('failed');
    expect(three.ran).toEqual(['a']);
  });

  it('sends nothing after Stop', () => {
    const { port, ran, end } = pane();
    const run = new WorkflowRun('w', ['a', 'b'], port);
    run.start();
    run.stop();
    end(run, 0);
    expect(ran).toEqual(['a']);
  });
});
