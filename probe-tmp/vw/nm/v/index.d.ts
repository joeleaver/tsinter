export declare class BaseB { notNull(): this; }
export declare class TsB extends BaseB { readonly kind: string; }
export declare class TsStrB extends BaseB { readonly kind: string; }
export declare function ts(name: string, mode?: string): TsB;
export declare function ts2(name: string): TsB;
export declare function describe(b: BaseB): string;
