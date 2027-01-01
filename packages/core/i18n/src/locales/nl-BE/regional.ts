import type { nl } from '../nl';

/** Any part of a tree of texts, as text. */
type Part<T> = T extends string ? string : { [K in keyof T]?: Part<T[K]> };

/** The texts of a namespace that read differently in Belgium; the rest comes from `nl`. */
export type Regional<NS extends keyof typeof nl> = Part<(typeof nl)[NS]>;
