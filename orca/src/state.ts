import { atom, read, set } from 'orca';
import type { Outcome, Overview } from './protocol';

export const overview = atom<Overview | null>(null);
export const problem = atom<string | null>(null);
export const busy = atom<string | null>(null);

/** Runs one action at a time and shows its failure at the top of the panel. */
export async function perform(key: string, action: () => Promise<Outcome>): Promise<void> {
  if (read(busy)) return;
  set(busy, key);
  set(problem, null);
  try {
    const outcome = await action();
    if (!outcome.ok) set(problem, outcome.text);
  } catch (error) {
    set(problem, error instanceof Error ? error.message : String(error));
  } finally {
    set(busy, null);
  }
}
