/**
 * A one-time ask for the Log screen to open on a given day. The tabs stay open
 * behind each other, so Log may still be on an earlier day; tapping the food on
 * Program must land on the day whose numbers were tapped, or food typed next
 * would go to another day.
 */

let asked: string | null = null;

export const askLogFor = (date: string) => {
  asked = date;
};

/** The day asked for, once; null when nothing was asked */
export const takeLogAsk = (): string | null => {
  const was = asked;
  asked = null;
  return was;
};
