// @dynamic
// Local time while a fetch lookup is in flight (GH #570). The URL names
// "localhost", so the native runner resolves it on its lookup thread
// (getaddrinfo, which reads the environment); meanwhile the program asks
// for local time, which the runner once answered by pointing `environ` at
// a private array for each call. The calls are few and fixed: a race
// detector run over this program (Helgrind, the PR's proof) sees the
// unordered accesses without any load, and the plain run checks every
// answer against Node's.

function localRow(i: number): string {
  const d = new Date(2020, i % 12, 1 + i, 12, 30);
  const t = new Date(1583650000000 + i * 3_196_800_000);
  return `${d.getTime()} ${d.getTimezoneOffset()} ${t.getHours()}:${t.getMinutes()} ${t.toString()}`;
}

async function main(baseUrl: string): Promise<void> {
  // An assigned TZ: the runner picks the zone from the program's value.
  process.env.TZ = "America/Chicago";
  const url = baseUrl.replace("127.0.0.1", "localhost") + "/text";
  const pending = fetch(url);
  const rows: string[] = [];
  for (let i = 0; i < 16; i++) rows.push(localRow(i));
  for (let round = 0; round < 3; round++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 4; i++) rows.push(localRow(16 + round * 4 + i));
  }
  const r = await pending;
  const body: string = await r.text();
  console.log("status:", `${r.status}`, "body:", body);
  for (const row of rows) console.log(row);
}

const args = process.argv.slice(2);
main(args[0]!).catch((e: unknown) => {
  console.log("failed:", String(e));
});
