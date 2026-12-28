import { renderHook } from '@testing-library/react';
import { shallowEqual, useSame, useSameList, useStable } from './useStable';

describe('useStable', () => {
  it('is one function that runs the newest one', () => {
    const { result, rerender } = renderHook(({ add }) => useStable((n: number) => n + add), {
      initialProps: { add: 1 },
    });
    const first = result.current;
    expect(first(1)).toBe(2);
    rerender({ add: 10 });
    expect(result.current).toBe(first);
    expect(first(1)).toBe(11);
  });
});

describe('shallowEqual', () => {
  it('compares the fields and not what is in them', () => {
    const list = [1];
    expect(shallowEqual({ a: 1, list }, { a: 1, list })).toBe(true);
    expect(shallowEqual({ a: 1, list }, { a: 1, list: [1] })).toBe(false);
    expect(shallowEqual<{ a?: number; b?: number }>({ a: undefined }, { b: undefined })).toBe(false);
    expect(shallowEqual<{ a: number; b?: number }>({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });
});

describe('useSame', () => {
  it('keeps the object until a field changes', () => {
    const { result, rerender } = renderHook((props: { a: number }) => useSame({ ...props }), {
      initialProps: { a: 1 },
    });
    const first = result.current;
    rerender({ a: 1 });
    expect(result.current).toBe(first);
    rerender({ a: 2 });
    expect(result.current).toEqual({ a: 2 });
  });
});

describe('useSameList', () => {
  it('keeps the list, and the items that stayed when others did not', () => {
    const { result, rerender } = renderHook(
      ({ ids }) =>
        useSameList(
          ids.map((id) => ({ id })),
          shallowEqual,
        ),
      {
        initialProps: { ids: ['a', 'b'] },
      },
    );
    const first = result.current;
    rerender({ ids: ['a', 'b'] });
    expect(result.current).toBe(first);
    rerender({ ids: ['a', 'c'] });
    expect(result.current).toEqual([{ id: 'a' }, { id: 'c' }]);
    expect(result.current[0]).toBe(first[0]);
    rerender({ ids: ['a'] });
    expect(result.current).toEqual([{ id: 'a' }]);
    rerender({ ids: ['a', 'd'] });
    expect(result.current).toEqual([{ id: 'a' }, { id: 'd' }]);
  });

  it('compares by identity when it is not told how', () => {
    const [a, b] = [{}, {}];
    const { result, rerender } = renderHook(({ list }) => useSameList(list), {
      initialProps: { list: [a, b] },
    });
    const first = result.current;
    rerender({ list: [a, b] });
    expect(result.current).toBe(first);
    rerender({ list: [b, a] });
    expect(result.current).toEqual([b, a]);
    expect(result.current[0]).toBe(b);
  });
});
