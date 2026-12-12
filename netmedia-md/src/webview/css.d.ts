// Asset module declarations: esbuild loads .css as text and .woff2 as data URLs.
declare module '*.css' {
  const text: string;
  export default text;
}

declare module '*.woff2' {
  const dataUrl: string;
  export default dataUrl;
}
