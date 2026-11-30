import { diffArrays } from "diff";

/** Lines of text, ignoring line-ending style and a trailing newline. */
function toLines(text: string): string[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Walk a diff, returning touched old lines (as in `touchedOldLines`) and old → new numbers for unchanged lines. */
function compareText(oldText: string, newText: string): { touched: Set<number>; same: Map<number, number> } {
  const touched = new Set<number>();
  const same = new Map<number, number>();
  let oldLine = 1;
  let newLine = 1;
  let replacing = false;
  for (const part of diffArrays(toLines(oldText), toLines(newText))) {
    const count = part.value.length;
    if (part.removed) {
      for (let i = 0; i < count; i++) touched.add(oldLine++);
      replacing = true;
    } else if (part.added) {
      if (!replacing) {
        touched.add(Math.max(oldLine - 1, 1));
        touched.add(oldLine);
      }
      newLine += count;
    } else {
      for (let i = 0; i < count; i++) same.set(oldLine++, newLine++);
      replacing = false;
    }
  }
  return { touched, same };
}

/**
 * Lines of `reviewed` that the author changed on the way to `head`. Given the
 * old and new bases of a rebase, lines the base branch changed are left out.
 */
export function changedByAuthor(
  reviewed: string,
  head: string,
  bases?: { before: string; after: string },
): number[] {
  const { touched } = compareText(reviewed, head);
  if (bases) {
    const upstream = compareText(bases.before, bases.after).touched;
    for (const [reviewedLine, baseLine] of compareText(reviewed, bases.before).same) {
      if (upstream.has(baseLine)) touched.delete(reviewedLine);
    }
  }
  return [...touched].sort((a, b) => a - b);
}
