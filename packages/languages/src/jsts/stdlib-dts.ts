export const DEFAULT_JSTS_STDLIB_DTS = `
declare const console: {
  log(...data: any[]): void;
  info(...data: any[]): void;
  warn(...data: any[]): void;
  error(...data: any[]): void;
};
declare function readFileText(path: string): string;
declare function readStdin(): string;

declare module "@datastructures-js/priority-queue" {
  export class PriorityQueue<T = number> {
    constructor(compare: (a: T, b: T) => number, values?: T[]);
    enqueue(element: T): PriorityQueue<T>;
    push(element: T): PriorityQueue<T>;
    dequeue(): T | null;
    pop(): T | null;
    front(): T | null;
    back(): T | null;
    size(): number;
    isEmpty(): boolean;
    toArray(): T[];
    clear(): void;
  }
  export class MinPriorityQueue<T = number> {
    constructor(getPriority?: (value: T) => number, values?: T[]);
    enqueue(element: T, priority?: number): MinPriorityQueue<T>;
    push(element: T): MinPriorityQueue<T>;
    dequeue(): T | null;
    pop(): T | null;
    front(): T | null;
    back(): T | null;
    size(): number;
    isEmpty(): boolean;
    toArray(): T[];
    clear(): void;
  }
  export class MaxPriorityQueue<T = number> {
    constructor(getPriority?: (value: T) => number, values?: T[]);
    enqueue(element: T, priority?: number): MaxPriorityQueue<T>;
    push(element: T): MaxPriorityQueue<T>;
    dequeue(): T | null;
    pop(): T | null;
    front(): T | null;
    back(): T | null;
    size(): number;
    isEmpty(): boolean;
    toArray(): T[];
    clear(): void;
  }
}

declare module "@datastructures-js/queue" {
  export class Queue<T = any> {
    constructor(elements?: T[]);
    enqueue(element: T): Queue<T>;
    push(element: T): Queue<T>;
    dequeue(): T | null;
    pop(): T | null;
    front(): T | null;
    back(): T | null;
    size(): number;
    isEmpty(): boolean;
    toArray(): T[];
    clear(): void;
    clone(): Queue<T>;
  }
}

declare module "@datastructures-js/deque" {
  export class Deque<T = any> {
    constructor(elements?: T[]);
    pushFront(element: T): Deque<T>;
    pushBack(element: T): Deque<T>;
    popFront(): T | null;
    popBack(): T | null;
    front(): T | null;
    back(): T | null;
    size(): number;
    isEmpty(): boolean;
    toArray(): T[];
    clear(): void;
    clone(): Deque<T>;
  }
}

declare module "lodash" {
  export function cloneDeep<T>(value: T): T;
  export function debounce<T extends (...args: any[]) => any>(
    func: T,
    wait?: number,
  ): T & { cancel(): void; flush(): void };
  export function groupBy<T>(
    collection: readonly T[],
    iteratee?: ((value: T) => string | number) | keyof T,
  ): Record<string, T[]>;
  export function isEqual(value: unknown, other: unknown): boolean;
  export function memoize<T extends (...args: any[]) => any>(
    func: T,
    resolver?: (...args: Parameters<T>) => unknown,
  ): T;
  export function orderBy<T>(
    collection: readonly T[],
    iteratees?: Array<((value: T) => unknown) | keyof T>,
    orders?: Array<"asc" | "desc">,
  ): T[];
  export function range(start: number, end?: number, step?: number): number[];
  export function sortBy<T>(
    collection: readonly T[],
    iteratees?: ((value: T) => unknown) | keyof T | Array<((value: T) => unknown) | keyof T>,
  ): T[];
  export function sum(array: readonly number[]): number;
  export function uniq<T>(array: readonly T[]): T[];
  export function zip<T, U>(arrays1: readonly T[], arrays2: readonly U[]): Array<[T | undefined, U | undefined]>;
  const _: {
    cloneDeep: typeof cloneDeep;
    debounce: typeof debounce;
    groupBy: typeof groupBy;
    isEqual: typeof isEqual;
    memoize: typeof memoize;
    orderBy: typeof orderBy;
    range: typeof range;
    sortBy: typeof sortBy;
    sum: typeof sum;
    uniq: typeof uniq;
    zip: typeof zip;
  };
  export default _;
}
`;
