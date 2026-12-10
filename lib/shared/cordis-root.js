/* The root Cordis context, on both host generations. Pure, no I/O: host-side lib/ modules share it.

   Cordis 4.0.0-rc.12 (DSH 0.2.3) removed the `ctx.root` property - reading it throws
   `cannot get property "root" without inject` - and exposes the root context through the
   `Context.root` symbol instead, readable without imports as `ctx[Symbol.for('cordis.root')]`
   (DSH upgrade guide v0.2.2-rc.2/cordis-root-and-intercept-metadata). DSH 0.2.2 still exposes
   `ctx.root` and has no such symbol entry. Preferring the symbol keeps 0.2.3 hosts away from
   the throwing getter; on 0.2.2 the symbol reads absent, so `ctx.root` keeps its original
   meaning and 0.2.2 behaviour is unchanged. The `ctx.root` read stays inside the try so a
   new host that somehow lacks the symbol falls back to the given context instead of throwing. */
const cordisRoot = Symbol.for('cordis.root');

/** The root context for `ctx`: `ctx[Symbol.for('cordis.root')]` when the host provides it, else `ctx.root`, else `ctx` itself. */
export function rootContext(ctx) {
  if (!ctx) return ctx;
  const viaSymbol = ctx[cordisRoot];
  if (viaSymbol) return viaSymbol;
  try { return ctx.root || ctx; } catch { return ctx; }
}
