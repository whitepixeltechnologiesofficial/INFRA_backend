const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Workspace packages write ".js" in their imports (Node style); the sources are ".ts".
config.resolver.resolveRequest = (context, name, platform) => {
  if (/^\.{1,2}\/.*\.js$/.test(name) && /[\\/]packages[\\/][^\\/]+[\\/]src[\\/]/.test(context.originModulePath)) {
    return context.resolveRequest(context, name.slice(0, -3), platform);
  }
  return context.resolveRequest(context, name, platform);
};

module.exports = config;
