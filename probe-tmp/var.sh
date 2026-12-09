cd "$(dirname "$0")/dc/row"
for v in 'const b = uuid("id"); console.log(typeof b);' 'const b = uuid("id").primaryKey(); console.log(typeof b);' 'const t = pgTable("t", { id: text("id") }); console.log(t.tableName);'; do
  printf 'import { uuid, text, pgTable } from "orm";\n%s\n' "$v" > main.ts
  echo "== $v"; node ../../../packages/cli/dist/main.js build main.ts --backend wasm-native --npm-static orm -o prog 2>&1 | grep -E "error|^ *[0-9]+ \|" | head -4; [ -x prog ] && ./prog 2>&1 | tail -2; rm -f prog
done
