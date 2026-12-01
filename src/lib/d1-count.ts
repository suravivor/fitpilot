// Counts D1 queries made through a database handle. Workers Free allows 50
// D1 queries per invocation (a db.batch() counts as one), so the coach tick
// reports its count and the Preview checks assert it stays under budget.

export interface CountedDb {
  db: D1Database;
  count: () => number;
}

export function countQueries(real: D1Database): CountedDb {
  let n = 0;
  const raw = new WeakMap<object, D1PreparedStatement>();

  const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(stmt, {
      get(target, prop) {
        if (prop === "bind") return (...args: unknown[]) => wrapStmt(target.bind(...args));
        if (prop === "first" || prop === "all" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            n++;
            return (target[prop] as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    raw.set(proxy, stmt);
    return proxy;
  };

  const db = new Proxy(real, {
    get(target, prop) {
      if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql));
      if (prop === "batch") {
        return (stmts: D1PreparedStatement[]) => {
          n++;
          return target.batch(stmts.map((s) => raw.get(s) ?? s));
        };
      }
      const v = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });

  return { db, count: () => n };
}
