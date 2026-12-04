// The stdlib: reads the bridge's globals through ambient declarations.
export function scoreOf(n: number): number {
  pw_note(n);
  game.score = pw_add(game.score, n);
  return game.bump(n) + game.score;
}
export function describe(): string {
  return `${game.name} ${game.score} ${phase} ${pw.tag} ${typeof pw_add}`;
}
export function advance(next: string): void {
  phase = next;
}
export function missing(): string {
  try {
    return String(never_installed);
  } catch (e) {
    return `${(e as Error).name}: ${(e as Error).message}`;
  }
}
