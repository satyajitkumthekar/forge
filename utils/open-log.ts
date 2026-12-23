/**
 * A one-time ask for the Log screen to open on today. The tabs stay open
 * behind each other, so Log may still be on an earlier day; "Log food" on
 * Program shows today's numbers and must not land the food on another day.
 */

let asked = false;

export const askLogForToday = () => {
  asked = true;
};

/** True once after an ask */
export const takeLogForToday = () => {
  const was = asked;
  asked = false;
  return was;
};
