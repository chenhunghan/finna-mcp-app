/** Times in Finland. */
const FORMAT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Helsinki", hourCycle: "h23", hour: "2-digit", minute: "2-digit" });

/** "15:04" */
export const clock = (at: number): string => FORMAT.format(at);
