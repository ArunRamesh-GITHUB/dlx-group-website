import { handle } from '../src/app.js';
export const onRequest = ctx => handle(ctx.request, ctx.env, ctx);
