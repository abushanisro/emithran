export type Op = 'select' | 'insert' | 'update' | 'upsert' | 'delete';
export interface Call {
  table: string;
  op: Op;
  filters: Array<[string, unknown]>;
  payload?: unknown;
}
export type Result = { data: unknown; error: unknown };
export type Handler = (call: Call) => Result;

export function fakeClient(
  handler: Handler,
  rpc: (fn: string, args: unknown) => Result = () => ({ data: null, error: null }),
) {
  const calls: Call[] = [];
  const rpcCalls: Array<{ fn: string; args: unknown }> = [];
  const client = {
    from(table: string) {
      const call: Call = { table, op: 'select', filters: [] };
      const run = async () => {
        calls.push(call);
        return handler(call);
      };
      const q: any = {
        select: () => q,
        insert: (payload: unknown) => {
          call.op = 'insert';
          call.payload = payload;
          return q;
        },
        update: (payload: unknown) => {
          call.op = 'update';
          call.payload = payload;
          return q;
        },
        upsert: (payload: unknown) => {
          call.op = 'upsert';
          call.payload = payload;
          return q;
        },
        delete: () => {
          call.op = 'delete';
          return q;
        },
        eq: (column: string, value: unknown) => {
          call.filters.push([column, value]);
          return q;
        },
        in: (column: string, value: unknown) => {
          call.filters.push([column, value]);
          return q;
        },
        ilike: (column: string, value: unknown) => {
          call.filters.push([column, value]);
          return q;
        },
        lt: (column: string, value: unknown) => {
          call.filters.push([column, value]);
          return q;
        },
        order: () => q,
        limit: () => q,
        range: () => q,
        single: run,
        maybeSingle: run,
        then: (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
          run().then(resolve, reject),
      };
      return q;
    },
    rpc(fn: string, args: unknown) {
      const run = async () => {
        rpcCalls.push({ fn, args });
        return rpc(fn, args);
      };
      return {
        single: run,
        maybeSingle: run,
        then: (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
          run().then(resolve, reject),
      };
    },
  };
  return { client, calls, rpcCalls };
}
