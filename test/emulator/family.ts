/** An invented family: two parents' worth of cards on one Finna account, with invented loans. */
export interface FakeLoan {
  item: string;
  record: string;
  title: string;
  author: string;
  due: string;
  renewalsLeft: number;
  /** Why the library refuses to renew it */
  refuses?: "reserved" | "noMore";
  overdue?: boolean;
  /** Finna offers no checkbox */
  fixed?: boolean;
}

export interface FakeHold {
  request: string;
  record: string;
  title: string;
  pickup: string;
  state: "ready" | "moving" | "waiting" | "paused";
  until?: string;
  queue?: number;
  /** The library refuses to cancel or change it */
  stuck?: boolean;
}

export interface FakeCard {
  id: string;
  number: string;
  pin: string;
  name: string;
  /** What Finna has saved: another one after the PIN changed at the library */
  savedPin?: string;
  loans: FakeLoan[];
  holds: FakeHold[];
  fees: { title: string; cents: number }[];
  history: { title: string; out: string; back: string }[];
}

export const PLACES = [
  { id: "h00", name: "Pasila" },
  { id: "h53", name: "Kallio" },
  { id: "h64", name: "Oulunkylä" },
  { id: "e01", name: "Sello" },
  { id: "e02", name: "Itäkeskus" },
  { id: "e03", name: "Itäkeskus lapset" },
];

export const family = (): FakeCard[] => [
  {
    id: "501",
    number: "20015550001234",
    pin: "4321",
    name: "",
    loans: [
      { item: "i-1", record: "helmet.111", title: "Metsän hiljaisuus", author: "Virtanen, Aino", due: "28.12.2026", renewalsLeft: 4 },
      { item: "i-2", record: "helmet.112", title: "Leivän aika & muut", author: "Korhonen, Eero", due: "20.12.2026", renewalsLeft: 2, overdue: true },
    ],
    holds: [{ request: "r-1", record: "helmet.211", title: "Talvikirja", pickup: "h53", state: "ready", until: "30.12.2026" }],
    fees: [{ title: "Leivän aika & muut", cents: 240 }],
    history: [{ title: "Vanha kartta", out: "1.10.2026", back: "20.10.2026" }],
  },
  {
    id: "502",
    number: "20015550005678",
    pin: "8765",
    name: "Aino",
    loans: [
      { item: "i-3", record: "helmet.121", title: "Lohikäärmeen koulu", author: "Niemi, Olli", due: "29.12.2026", renewalsLeft: 5 },
      { item: "i-4", record: "helmet.122", title: "Dinosaurukset", author: "Laine, Sari", due: "5.1.2027", renewalsLeft: 3, refuses: "reserved" },
      { item: "i-5", record: "helmet.123", title: "Lautapeli: Majakka", author: "", due: "2.1.2027", renewalsLeft: 0, fixed: true },
    ],
    holds: [
      { request: "r-2", record: "helmet.221", title: "Avaruuden kissat", pickup: "h64", state: "waiting", queue: 7 },
      { request: "r-3", record: "helmet.222", title: "Kesäleiri", pickup: "h53", state: "moving" },
    ],
    fees: [],
    history: [],
  },
];
