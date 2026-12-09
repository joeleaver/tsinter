import doc from "./d.json" with { type: "json" };
interface It { z: number; k: string }
interface M { v: number; items: It[] }
const R = doc as M;
export const T1: It[] = R.items.filter((i) => i.k !== "q");
console.log(JSON.stringify(T1), T1[0] === R.items[0]);
function g() { const T2: It[] = R.items.filter((i) => i.k !== "q"); return T2; }
console.log(JSON.stringify(g()));
