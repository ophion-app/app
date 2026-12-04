export type InlineStyle<T extends object> = T;

export const inlineUnistylesStyle = <T extends object>(style: T): InlineStyle<T> =>
  style;
