/** Voice add: turn a spoken sentence into a hub item.
    The phone's speech recognition does the listening (free, built into
    Chrome/Android); these simple rules do the sorting. The user always
    sees a confirm screen before anything is saved. */

export type VoiceDraft =
  | { kind: "event"; title: string; date: string; time: string | null }
  | { kind: "chore"; title: string; date: string }
  | { kind: "bill"; name: string; amountCents: number; dueDay: number; frequency: "once" | "monthly" | "weekly" | "yearly" }
  | { kind: "list"; listName: string | null; items: string[] };

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

function keyOf(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function addDays(base: Date, n: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
}

/** Find a date in the sentence; returns the date key and the sentence
    with the date words removed. Defaults to today. */
function extractDate(text: string): { date: string; rest: string } {
  const now = new Date();
  let m: RegExpMatchArray | null;

  if (/\btomorrow\b/.test(text)) {
    return { date: keyOf(addDays(now, 1)), rest: text.replace(/\btomorrow\b/, " ") };
  }
  if (/\btoday\b/.test(text)) {
    return { date: keyOf(now), rest: text.replace(/\btoday\b/, " ") };
  }
  m = text.match(/\bin (\d+) days?\b/);
  if (m) {
    return { date: keyOf(addDays(now, Number(m[1]))), rest: text.replace(m[0], " ") };
  }
  m = text.match(/\bnext week\b/);
  if (m) {
    return { date: keyOf(addDays(now, 7)), rest: text.replace(m[0], " ") };
  }
  // "on the 15th" / "the 15th"
  m = text.match(/\b(?:on )?the (\d{1,2})(?:st|nd|rd|th)\b/);
  if (m) {
    const day = Math.min(31, Math.max(1, Number(m[1])));
    let d = new Date(now.getFullYear(), now.getMonth(), day);
    if (keyOf(d) < keyOf(now)) d = new Date(now.getFullYear(), now.getMonth() + 1, day);
    return { date: keyOf(d), rest: text.replace(m[0], " ") };
  }
  // "december 20" / "december 20th"
  m = text.match(new RegExp(`\\b(${MONTHS.join("|")}) (\\d{1,2})(?:st|nd|rd|th)?\\b`));
  if (m) {
    const month = MONTHS.indexOf(m[1]);
    const day = Math.min(31, Math.max(1, Number(m[2])));
    let d = new Date(now.getFullYear(), month, day);
    if (keyOf(d) < keyOf(now)) d = new Date(now.getFullYear() + 1, month, day);
    return { date: keyOf(d), rest: text.replace(m[0], " ") };
  }
  // weekday name, optionally "next friday"
  m = text.match(new RegExp(`\\b(next )?(${WEEKDAYS.join("|")})\\b`));
  if (m) {
    const target = WEEKDAYS.indexOf(m[2]);
    let diff = (target - now.getDay() + 7) % 7;
    if (diff === 0) diff = 7;
    if (m[1]) diff += 7;
    return { date: keyOf(addDays(now, diff)), rest: text.replace(m[0], " ") };
  }
  return { date: keyOf(now), rest: text };
}

/** Find a time like "at 2", "at 2:30 pm", "2 pm". */
function extractTime(text: string): { time: string | null; rest: string } {
  const m = text.match(/\b(?:at )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/) ??
    text.match(/\bat (\d{1,2})(?::(\d{2}))?\b/);
  if (!m) return { time: null, rest: text };
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3];
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (!meridiem && hour >= 1 && hour <= 7) hour += 12; // "at 2" usually means 2pm
  if (hour > 23 || minute > 59) return { time: null, rest: text };
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return { time, rest: text.replace(m[0], " ") };
}

function cleanTitle(text: string): string {
  let t = text
    .replace(/\s+/g, " ")
    .replace(/^(add|create|new|please|remind me to|reminder to)\s+/i, "")
    .replace(/\s+(please)$/i, "")
    .trim()
    .replace(/^[.,\s]+|[.,\s]+$/g, "");
  if (t) t = t.charAt(0).toUpperCase() + t.slice(1);
  return t;
}

export function parseVoice(raw: string): VoiceDraft | null {
  const text = ` ${raw.toLowerCase().trim()} `;
  if (!text.trim()) return null;

  // Bill: "electric bill $96 due on the 15th" / "rent bill 1200 dollars due the 1st"
  if (/\bbill\b/.test(text)) {
    const amountMatch = text.match(/\$\s?(\d+(?:\.\d{1,2})?)/) ??
      text.match(/\b(\d+(?:\.\d{1,2})?)\s*(?:dollars?|bucks?)\b/);
    const dueMatch = text.match(/\bdue (?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)?\b/);
    const frequency = /\bevery week\b|\bweekly\b/.test(text)
      ? "weekly" as const
      : /\bevery year\b|\byearly\b|\bannually\b/.test(text)
        ? "yearly" as const
        : /\brecurring\b|\bevery month\b|\bmonthly\b/.test(text)
          ? "monthly" as const
          : "once" as const;
    let name = text
      .replace(/\$\s?\d+(?:\.\d{1,2})?/g, " ")
      .replace(/\b\d+(?:\.\d{1,2})?\s*(?:dollars?|bucks?)\b/g, " ")
      .replace(/\bdue (?:on )?(?:the )?\d{1,2}(?:st|nd|rd|th)?\b/g, " ")
      .replace(/\b(recurring|every month|monthly|every week|weekly|every year|yearly|annually)\b/g, " ")
      .replace(/\bbill\b/g, " ");
    name = cleanTitle(name);
    if (!name) name = "Bill";
    return {
      kind: "bill",
      name: `${name} bill`.replace(/\s+bill bill$/i, " bill"),
      amountCents: amountMatch ? Math.round(Number(amountMatch[1]) * 100) : 0,
      dueDay: dueMatch ? Math.min(31, Math.max(1, Number(dueMatch[1]))) : 1,
      frequency,
    };
  }

  // List: "add milk and eggs to groceries" / "add milk to the list"
  const listMatch = text.match(/\badd (.+?) to (?:the |my )?(.+?)(?: list)?\s*$/);
  if (listMatch) {
    const items = listMatch[1]
      .split(/\band\b|,/)
      .map((s) => cleanTitle(s))
      .filter(Boolean);
    const listName = cleanTitle(listMatch[2].replace(/\blist\b/g, " "));
    if (items.length > 0) {
      return { kind: "list", listName: listName || null, items };
    }
  }

  // Chore: explicit word, or common chore verbs
  const isChore =
    /\bchore\b/.test(text) ||
    /\b(take out|wash|clean|mow|vacuum|sweep|mop|do the dishes|do laundry|feed the|walk the dog|water the)\b/.test(text);
  const { date, rest: afterDate } = extractDate(text);
  if (isChore) {
    const title = cleanTitle(afterDate.replace(/\bchore\b/g, " "));
    if (!title) return null;
    return { kind: "chore", title, date };
  }

  // Default: event
  const { time, rest } = extractTime(afterDate);
  const title = cleanTitle(rest.replace(/\bevent\b/g, " "));
  if (!title) return null;
  return { kind: "event", title, date, time };
}

export function voiceSupported(): boolean {
  return typeof window !== "undefined" &&
    ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);
}
