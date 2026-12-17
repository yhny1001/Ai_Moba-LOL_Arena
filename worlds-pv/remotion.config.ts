import {resolve} from 'node:path';
import {Config} from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
Config.setPixelFormat('yuv420p');
Config.setCodec('h264');

// Resolve the protocol and Voxkit ESM imports from source, even before its first build.
Config.overrideWebpackConfig((config) => ({
  ...config,
  module: {
    ...config.module,
    rules: [
      ...(config.module?.rules ?? []),
      {
        test: /[\\/]packages[\\/](?:protocol|voxkit)[\\/]src[\\/].*\.ts$/,
        resolve: {
          extensionAlias: {'.js': ['.js', '.ts']},
          alias: {
            three$: resolve('node_modules/three/build/three.module.js'),
            '@arena/protocol$': resolve('../packages/protocol/src/index.ts'),
          },
        },
      },
    ],
  },
}));
