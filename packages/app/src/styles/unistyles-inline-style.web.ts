const INLINE_STYLE_KEY = 'unistyles_inline_style';

export const inlineUnistylesStyle = <T extends object>(style: T): T => {
  if (!Object.isExtensible(style) || INLINE_STYLE_KEY in style) return style;
  Object.defineProperty(style, INLINE_STYLE_KEY, {
    value: {},
    enumerable: true,
    configurable: true,
  });
  return style;
};
