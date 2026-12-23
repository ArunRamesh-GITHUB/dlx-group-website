// Thin helpers over the D1 API. scripts/sqlite-d1.js implements the same surface for local runs and tests.
const bind = (env, sql, args) => env.DB.prepare(sql).bind(...args.map(a => a ?? null));
export const all = async (env, sql, ...args) => (await bind(env, sql, args).all()).results;
export const one = async (env, sql, ...args) => (await bind(env, sql, args).first()) ?? null;
export const run = async (env, sql, ...args) => (await bind(env, sql, args).run()).meta;
export const now = () => new Date().toISOString();
