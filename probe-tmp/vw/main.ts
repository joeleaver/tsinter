import { ts, ts2, describe } from "v";
console.log(describe(ts2("a").notNull()));
console.log(describe(ts("b", "date").notNull()));
