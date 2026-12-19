import typescript from '@rollup/plugin-typescript';
import dts from 'rollup-plugin-dts';

const external = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'lucide-react',
];

// One build for the three entries, so what they share (the bridge, the API
// client) is one module in a shared chunk: `useWeldApi()` from
// `@weldsuite/app-sdk/react` returns the same `WeldApi` class the main entry
// exports, at runtime and in the types.
const input = {
  index: 'src/index.ts',
  react: 'src/react/index.tsx',
  ui: 'src/ui/index.ts',
};

const config = [
  {
    input,
    output: [
      {
        dir: 'dist',
        format: 'es',
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        sourcemap: true,
      },
      {
        dir: 'dist',
        format: 'cjs',
        entryFileNames: '[name].cjs',
        chunkFileNames: 'chunks/[name]-[hash].cjs',
        sourcemap: true,
        exports: 'named',
      },
    ],
    plugins: [
      typescript({
        tsconfig: './tsconfig.json',
        declaration: false,
      }),
    ],
    external,
  },
  // Type definitions, split the same way.
  {
    input,
    output: {
      dir: 'dist',
      format: 'es',
      entryFileNames: '[name].d.ts',
      chunkFileNames: 'chunks/[name]-[hash].d.ts',
    },
    plugins: [dts()],
    external,
  },
];

export default config;
