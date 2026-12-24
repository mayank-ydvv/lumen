import { commands, type ComputerFacts as RawFacts, type ComputerLoad as RawLoad } from './bindings';

/** Numbers the core knows for certain; specta types every float as maybe `null` (NaN). */
type Certain<T, K extends keyof T> = Omit<Required<T>, K> & Record<K, number>;
export type ComputerFacts = Certain<RawFacts, 'memory'>;
export type ComputerLoad = Certain<RawLoad, 'memory' | 'memoryUsed'>;

/** This computer: names, system, processor. What it doesn't tell is `null`. */
export async function computerFacts(): Promise<ComputerFacts> {
  const facts = await commands.computerFacts();
  return { ...facts, memory: facts.memory ?? 0, upFor: facts.upFor ?? null };
}

/** How busy it is; `null` while an earlier reading is still going on. */
export async function computerLoad(): Promise<ComputerLoad | null> {
  const load = await commands.computerLoad();
  if (load?.memory == null || load.memoryUsed == null) return null;
  const { memory, memoryUsed } = load;
  return { processor: load.processor ?? null, diskFree: load.diskFree ?? null, memory, memoryUsed };
}
