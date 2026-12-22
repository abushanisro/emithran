import { TransformInterceptor } from '../../common/interceptors/transform.interceptor';

describe('TransformInterceptor.transformKeys', () => {
  const t = (value: unknown) =>
    (
      new TransformInterceptor() as unknown as { transformKeys(v: unknown): unknown }
    ).transformKeys(value);

  it('camel-cases keys at every depth', () => {
    expect(t({ a_b: [{ c_d: 1 }] })).toEqual({ aB: [{ cD: 1 }] });
  });

  it('does not throw on a stored key named hasOwnProperty, and keeps it', () => {
    expect(t({ hasOwnProperty: 'x', ok_key: 1 })).toEqual({
      hasOwnProperty: 'x',
      okKey: 1,
    });
  });

  it('does not let a stored __proto__ key change the prototype', () => {
    const out = t(JSON.parse('{"__proto__": {"polluted": true}, "a_b": 1}')) as Record<
      string,
      unknown
    >;
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect((out as { polluted?: boolean }).polluted).toBeUndefined();
    expect(out.aB).toBe(1);
  });
});
