// Constant patterns: literals, new RegExp and the string methods (GH #1188).
import * as pw from "pw";

const pair = /(?<name>\w+)@(\w+)/g;

export function run(n: number): void {
  const s = `ab${n}@host, c${n}@x`;
  pw.log(`${/b1/.test(s)} ${new RegExp("B1", "i").test(s)} ${/z/.test(s)}`);
  pw.log(s.replace(pair, "$2 at $<name>"));
  pw.log(s.replace(/\d+/g, (d) => `[${d.length}]`));
  pw.log(s.split(/,\s*/).join("|"));
  pw.log(`${s.search(/@/)} ${s.match(/\d/g)?.length}`);
  for (const m of s.matchAll(pair)) pw.log(`${m.index} ${m[1]} ${m[2]}`);
  const made = new RegExp("c" + n, "y");
  made.lastIndex = s.indexOf("c");
  pw.log(`${made.test(s)} ${made.lastIndex}`);
  try {
    new RegExp("(");
  } catch (e) {
    pw.log(String(e));
  }
  if (n > 20) throw new Error(s.replace(/@.*/, " is bad"));
}
