/**
 * `country-flag-icons` types only its index modules. Each flag on its own
 * (`country-flag-icons/string/3x2/NL`) is a module whose default export is the
 * flag's SVG markup.
 */
declare module 'country-flag-icons/string/3x2/*' {
  const svg: string;
  export default svg;
}
