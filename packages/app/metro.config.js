const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// expo-sqlite/web imports its WASM build through a worker; Metro needs the asset type.
config.resolver.assetExts.push('wasm');

module.exports = config;
