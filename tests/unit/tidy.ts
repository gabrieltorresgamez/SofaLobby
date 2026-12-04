import { at, siteWork, type Island } from '../../shared/island.ts';

/** Does to the 6 by 6 patch at (x, y) what a player would before making a home there: clears it, and builds it up or digs it down to flat grass. */
export function tidy(is: Island, x: number, y: number) {
  const work = siteWork(is, x, y) ?? [];
  const done = new Set(work.map(([tx, ty]) => `${tx},${ty}`));
  let flat: string[] | null = null;
  for (let ty = y; ty < y + 6 && !flat; ty++) for (let tx = x; tx < x + 6 && !flat; tx++) if (!done.has(`${tx},${ty}`)) flat = at(is, tx, ty)!.b;
  for (const [tx, ty] of work) {
    const t = at(is, tx, ty)!;
    delete t.i;
    t.b = [...flat!];
  }
}
